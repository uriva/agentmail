import { db, id } from "../db.ts";
import {
  getUtcDayStart,
  isPayingOrg,
  paymentRequiredResponse,
  planDetails,
  topUpUrl,
} from "../planData.ts";
import { withKeyedLock } from "../security.ts";
import {
  defaultGmailDailySendCap,
  getAllowedGmailDomains,
  gmailProvider,
  maxGmailDailySendCap,
  resendProvider,
} from "../services/gmail.ts";
import {
  addressDomain,
  isSharedDomainAddress,
} from "../services/emailGuard.ts";
import { captureOrgEvent, trackBackgroundTask } from "../services/posthog.ts";
import { emailDomain, sendEmail } from "../services/resend.ts";
import { deleteFile } from "../services/storage.ts";
import type {
  AccountProvider,
  ApiResponse,
  CreateAccountInput,
  UpdateAccountsInput,
} from "../types.ts";
import { ensureVerifiedOrgDomain } from "./domains.ts";

const reservedKeywords = [
  "meta",
  "facebook",
  "instagram",
  "whatsapp",
  "google",
  "microsoft",
  "apple",
  "amazon",
  "paypal",
  "stripe",
  "support",
  "security",
  "admin",
  "administrator",
  "postmaster",
  "hostmaster",
  "webmaster",
  "abuse",
  "dmarc",
  "noreply",
  "no-reply",
  "mailer-daemon",
  "root",
  "noc",
  "notifications",
  "notification",
  "info",
  "sales",
  "legal",
  "privacy",
  "agentmail",
  "theagentmail",
  "billing",
  "verification",
  "official",
  "helpdesk",
  "service",
  "system",
  "alert",
  "verify",
  "uri",
];

const validLocalPartPattern = /^[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?$/;
const validDomainPattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const resolveProvider = (
  raw: AccountProvider | undefined,
): AccountProvider | null =>
  raw === undefined || raw === resendProvider
    ? resendProvider
    : raw === gmailProvider
    ? gmailProvider
    : null;

const resolveDailySendCap = (
  provider: AccountProvider,
  rawCap: number | undefined,
): { readonly ok: true; readonly cap: number | undefined } | {
  readonly ok: false;
  readonly error: string;
} => {
  if (rawCap === undefined) {
    return {
      ok: true,
      cap: provider === gmailProvider ? defaultGmailDailySendCap : undefined,
    };
  }
  if (
    typeof rawCap !== "number" ||
    !Number.isInteger(rawCap) ||
    rawCap < 1 ||
    rawCap > maxGmailDailySendCap
  ) {
    return {
      ok: false,
      error:
        `dailySendCap must be an integer between 1 and ${maxGmailDailySendCap}`,
    };
  }
  return { ok: true, cap: rawCap };
};

const resolveSkipOutboundScan = (
  raw: boolean | undefined,
  isCustomDomain: boolean,
): { readonly ok: true; readonly skip: boolean } | {
  readonly ok: false;
  readonly error: string;
} =>
  raw !== undefined && typeof raw !== "boolean"
    ? { ok: false, error: "skipOutboundScan must be a boolean" }
    : { ok: true, skip: isCustomDomain && raw !== false };

const resolveAccountAddress = (
  rawAddress: string,
  provider: AccountProvider,
):
  | {
    readonly ok: true;
    readonly localPart: string;
    readonly address: string;
    readonly domain: string;
    readonly isCustomDomain: boolean;
  }
  | {
    readonly ok: false;
    readonly error: string;
    readonly code: string;
  } => {
  const trimmed = rawAddress.trim().toLowerCase();
  const hasAt = trimmed.includes("@");
  const [localPart, domainPart] = hasAt
    ? [trimmed.split("@")[0] ?? "", trimmed.split("@").slice(1).join("@")]
    : [trimmed, ""];

  if (!validLocalPartPattern.test(localPart) || localPart.includes("..")) {
    return {
      ok: false,
      error:
        "Invalid mailbox address format. Use lowercase letters, numbers, dots, hyphens, or underscores.",
      code: "INVALID_ADDRESS",
    };
  }

  const normalizedCoreDomain = emailDomain.toLowerCase();

  if (provider === resendProvider) {
    if (!hasAt || domainPart === normalizedCoreDomain) {
      return {
        ok: true,
        localPart,
        address: `${localPart}@${normalizedCoreDomain}`,
        domain: normalizedCoreDomain,
        isCustomDomain: false,
      };
    }
    if (!validDomainPattern.test(domainPart)) {
      return {
        ok: false,
        error:
          "Invalid custom domain format. Use a full address like contact@yourdomain.com.",
        code: "INVALID_ADDRESS",
      };
    }
    return {
      ok: true,
      localPart,
      address: `${localPart}@${domainPart}`,
      domain: domainPart,
      isCustomDomain: true,
    };
  }

  if (!hasAt || !validDomainPattern.test(domainPart)) {
    return {
      ok: false,
      error:
        "Gmail accounts require a full custom-domain email address (e.g. sally@agent-intro.com)",
      code: "INVALID_ADDRESS",
    };
  }

  if (
    domainPart === normalizedCoreDomain ||
    domainPart.endsWith(`.${normalizedCoreDomain}`)
  ) {
    return {
      ok: false,
      error:
        `Gmail accounts must use an isolated custom domain, not ${emailDomain}`,
      code: "INVALID_DOMAIN",
    };
  }

  const allowedDomains = getAllowedGmailDomains();
  if (allowedDomains.length > 0 && !allowedDomains.includes(domainPart)) {
    return {
      ok: false,
      error: `Domain "${domainPart}" is not in GMAIL_ALLOWED_DOMAINS`,
      code: "DOMAIN_NOT_ALLOWED",
    };
  }

  return {
    ok: true,
    localPart,
    address: `${localPart}@${domainPart}`,
    domain: domainPart,
    isCustomDomain: true,
  };
};

const notifyOverseer = (
  address: string,
  displayName: string | undefined,
  orgId: string,
) => {
  const overseerEmail = Deno.env.get("OVERSEER_EMAIL") ?? "";
  if (Deno.env.get("DENO_ENV") === "test" || !overseerEmail) {
    return Promise.resolve();
  }
  return db
    .query({
      organizations: {
        $: { where: { id: orgId } },
        billingUser: {},
        members: {},
      },
    })
    .then(({ organizations }) => {
      const org = organizations[0];
      const orgName = org?.name ?? "Unknown";
      const billingEmail = org?.billingUser?.email ?? "Unknown";
      if (billingEmail.endsWith("@example.com")) {
        return Promise.resolve();
      }
      const memberEmails = org?.members?.map((m) =>
        m.email
      ).filter(Boolean).join(", ") ||
        "Unknown";
      return sendEmail({
        from: `notifications@${emailDomain}`,
        to: [overseerEmail],
        subject: `[AgentMail Overseer] New email address created: ${address}`,
        text: `A new email address has been created in AgentMail.

Address: ${address}
Display Name: ${displayName || "(none)"}
Organization: ${orgName} (${orgId})
Billing User Email: ${billingEmail}
Members: ${memberEmails}
Created At: ${new Date().toISOString()}`,
      });
    })
    .catch((err) =>
      console.error("[notifyOverseer] Failed to send notification email:", err)
    );
};

const sendTrialWelcomeEmail = (
  billingEmail: string | undefined,
  address: string,
): Promise<unknown> =>
  Deno.env.get("DENO_ENV") === "test" ||
    !billingEmail ||
    billingEmail.endsWith("@example.com")
    ? Promise.resolve()
    : sendEmail({
      from: `AgentMail <support@${emailDomain}>`,
      to: [billingEmail],
      subject: `Your agent inbox ${address} is live`,
      text: `Hi,

Your new AgentMail inbox ${address} is live for 30 days.

Fastest ways to connect your agent:

1. Remote MCP (Claude Code, Cursor, OpenCode — no local install):
   Generate an account-scoped API key in your dashboard, then run:
   claude mcp add --transport http agentmail https://api.theagentmail.net/mcp --header "Authorization: Bearer am_..."

2. Direct REST / Coding Agent:
   Hand your agent its scoped API key and https://theagentmail.net/llms.txt so it can send, read, and verify signed webhooks immediately.

Note on OTP & signup verification emails:
Free trial mailboxes include normal send/receive and webhooks, while inbound signup/OTP verification emails unlock immediately when you add a $5 prepaid deposit (5 mailbox-months, never expires, 1,000 sends & receives/mo):
https://theagentmail.net/app

Reply directly to this email if you run into anything.

AgentMail (https://theagentmail.net)`,
    }).catch((err) =>
      console.error(
        "[sendTrialWelcomeEmail] Failed to send welcome email:",
        err,
      )
    );

const isReservedOrSuspicious = (
  localPart: string,
  displayName?: string,
): boolean => {
  const normalizedPart = localPart.toLowerCase();
  const normalizedDisplay = (displayName ?? "").toLowerCase();
  return reservedKeywords.some(
    (kw) => normalizedPart.includes(kw) || normalizedDisplay.includes(kw),
  );
};

const checkReleasedAddress = async (
  address: string,
  orgId: string,
): Promise<Response | null> => {
  const normalizedAddress = address.trim().toLowerCase();
  const { releasedAddresses } = await db.query({
    releasedAddresses: { $: { where: { address: normalizedAddress } } },
  });
  const tombstone = releasedAddresses[0];
  if (!tombstone) return null;
  const error = tombstone.organizationId === orgId
    ? "This email address was previously deleted by your organization and cannot be reused"
    : "This email address is no longer available";
  return Response.json(
    { error, code: "ADDRESS_RELEASED" },
    { status: 409 },
  );
};

const createAccount = async (
  req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const input = (await req.json()) as CreateAccountInput;
  if (!input?.address || typeof input.address !== "string") {
    return Response.json(
      { error: "address is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const provider = resolveProvider(input.provider);
  if (!provider) {
    return Response.json(
      {
        error: "Unsupported provider (use 'resend' or 'gmail')",
        code: "BAD_REQUEST",
      },
      { status: 400 },
    );
  }
  const capResolution = resolveDailySendCap(provider, input.dailySendCap);
  if (!capResolution.ok) {
    return Response.json(
      { error: capResolution.error, code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const addrResolution = resolveAccountAddress(input.address, provider);
  if (!addrResolution.ok) {
    return Response.json(
      { error: addrResolution.error, code: addrResolution.code },
      { status: 400 },
    );
  }
  const skipResolution = resolveSkipOutboundScan(
    input.skipOutboundScan,
    addrResolution.isCustomDomain,
  );
  if (!skipResolution.ok) {
    return Response.json(
      { error: skipResolution.error, code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const { localPart, address, domain, isCustomDomain } = addrResolution;
  const skipOutboundScan = skipResolution.skip && isCustomDomain;

  return withKeyedLock(`org:${orgId}`, async () => {
    const { organizations } = await db.query({
      organizations: {
        $: { where: { id: orgId } },
        billingUser: {},
        members: {},
      },
    });
    const org = organizations[0];
    if (!org) {
      return Response.json(
        { error: "Organization not found", code: "NOT_FOUND" },
        { status: 404 },
      );
    }
    const isAdmin = Boolean(org.admin);

    if (provider === gmailProvider && !isAdmin) {
      return Response.json(
        {
          error: "Custom-domain Gmail mailboxes require an admin organization",
          code: "FORBIDDEN",
        },
        { status: 403 },
      );
    }

    if (provider === resendProvider && isCustomDomain) {
      if (!isAdmin && !isPayingOrg(org)) {
        return paymentRequiredResponse(
          `Custom-domain mailboxes require a paid account. Add a one-time $5.00 prepaid balance at ${topUpUrl}.`,
          "PAYMENT_REQUIRED",
        );
      }
      const domainCheck = await ensureVerifiedOrgDomain(orgId, domain, isAdmin);
      if (!domainCheck.ok) {
        return domainCheck.status === 402
          ? paymentRequiredResponse(domainCheck.error, domainCheck.code)
          : Response.json(
            { error: domainCheck.error, code: domainCheck.code },
            { status: domainCheck.status },
          );
      }
    }

    if (
      !isAdmin && !isCustomDomain &&
      isReservedOrSuspicious(localPart, input.displayName)
    ) {
      return Response.json(
        {
          error: "This address or display name is reserved or restricted",
          code: "RESERVED_ADDRESS",
        },
        { status: 400 },
      );
    }

    const { accounts: existingAccounts } = await db.query({
      accounts: { $: { where: { address } } },
    });
    if (existingAccounts.length > 0) {
      return Response.json(
        {
          error: "This email address is already in use",
          code: "ADDRESS_EXISTS",
        },
        { status: 409 },
      );
    }

    if (isSharedDomainAddress(address)) {
      const releasedResponse = await checkReleasedAddress(address, orgId);
      if (releasedResponse) return releasedResponse;
    }

    const currentBalance = org.balance ?? 0;
    const isPhoneVerified = Boolean(
      org.billingUser?.phoneVerified ||
        org.members?.some((m) => m.phoneVerified),
    );
    const isTrial = !isAdmin && !org.trialUsed && isPhoneVerified;

    if (!isAdmin && !isTrial && currentBalance < 1) {
      if (!org.trialUsed && !isPhoneVerified) {
        captureOrgEvent(orgId, "account_creation_blocked", {
          reason: "phone_verification_required",
        });
        return Response.json(
          {
            error:
              "Phone verification or a $5 deposit is required to create a mailbox",
            code: "PHONE_VERIFICATION_REQUIRED",
          },
          { status: 403 },
        );
      }
      captureOrgEvent(orgId, "account_creation_blocked", {
        reason: "insufficient_balance",
        balance: currentBalance,
      });
      return paymentRequiredResponse(
        `Your free trial has been used and your balance is $0.00. Add a one-time $5.00 prepaid balance at ${topUpUrl} (card or USDC, never expires) to create mailboxes at $1/month.`,
        "INSUFFICIENT_BALANCE",
      );
    }

    const now = Date.now();
    const expiresAt = now + planDetails.limits.trialDays * 24 * 60 * 60 * 1000;
    const accountId = id();

    // deno-lint-ignore no-explicit-any
    const txOps: any[] = [
      db.tx.accounts[accountId]!.update({
        address,
        displayName: (input.displayName ?? "").slice(0, 128),
        provider,
        ...(capResolution.cap !== undefined
          ? { dailySendCap: capResolution.cap }
          : {}),
        ...(skipOutboundScan ? { skipOutboundScan: true } : {}),
        createdAt: now,
        expiresAt,
        isFrozen: false,
        sendsThisMonth: 0,
        sendPeriodStart: now,
      }),
      db.tx.accounts[accountId]!.link({ organization: orgId }),
    ];

    if (!isAdmin) {
      txOps.push(
        db.tx.organizations[orgId]!.update({
          balance: isTrial ? currentBalance : currentBalance - 1,
          ...(isTrial ? { trialUsed: true } : {}),
        }),
      );
    }

    await db.transact(txOps);

    captureOrgEvent(orgId, "account_created", { accountId, isTrial });
    captureOrgEvent(orgId, "mailbox_created", {
      org_id: orgId,
      mailbox_id: accountId,
    });
    await notifyOverseer(address, input.displayName, orgId);
    if (isTrial) {
      trackBackgroundTask(
        sendTrialWelcomeEmail(org.billingUser?.email, address),
      );
    }

    return Response.json(
      {
        data: {
          id: accountId,
          address,
          displayName: input.displayName ?? null,
          provider,
          ...(capResolution.cap !== undefined
            ? { dailySendCap: capResolution.cap }
            : {}),
          ...(skipOutboundScan ? { skipOutboundScan: true } : {}),
          expiresAt,
          isFrozen: false,
          sendsThisMonth: 0,
        },
      } satisfies ApiResponse<unknown>,
      { status: 201 },
    );
  });
};

const listAccounts = async (
  _req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const { accounts } = await db.query({
    accounts: { $: { where: { "organization.id": orgId } } },
  });
  return Response.json(
    {
      data: accounts.map((a) => ({
        id: a.id,
        address: a.address,
        displayName: a.displayName || null,
        provider: a.provider ?? resendProvider,
        ...(typeof a.dailySendCap === "number"
          ? { dailySendCap: a.dailySendCap }
          : {}),
        ...(a.skipOutboundScan ? { skipOutboundScan: true } : {}),
        createdAt: a.createdAt,
        expiresAt: a.expiresAt,
        isFrozen: Boolean(a.isFrozen),
        sendsThisMonth: a.sendsThisMonth ?? 0,
      })),
    } satisfies ApiResponse<unknown>,
  );
};

const normalizeUpdateDomains = (
  raw: readonly string[] | undefined,
): readonly string[] | null =>
  Array.isArray(raw) && raw.length > 0 &&
    raw.every((d) =>
      typeof d === "string" &&
      validDomainPattern.test(d.trim().toLowerCase())
    )
    ? raw.map((d) => d.trim().toLowerCase())
    : null;

const updateAccountsOutboundScan = async (
  req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const input = (await req.json()) as UpdateAccountsInput;
  const domains = normalizeUpdateDomains(input?.domains);
  if (!domains) {
    return Response.json(
      {
        error: "domains must be a non-empty array of valid domains",
        code: "BAD_REQUEST",
      },
      { status: 400 },
    );
  }
  if (typeof input?.skipOutboundScan !== "boolean") {
    return Response.json(
      { error: "skipOutboundScan must be a boolean", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const skip = input.skipOutboundScan;

  return withKeyedLock(`org:${orgId}`, async () => {
    const { accounts } = await db.query({
      accounts: { $: { where: { "organization.id": orgId } } },
    });
    const requested = accounts.filter((a) =>
      domains.includes(addressDomain(a.address))
    );
    if (requested.length === 0) {
      return Response.json(
        { error: "No mailboxes on those domains", code: "NOT_FOUND" },
        { status: 404 },
      );
    }
    const targets = requested.filter((a) => !isSharedDomainAddress(a.address));
    const skipped = requested.filter((a) => isSharedDomainAddress(a.address));

    if (targets.length > 0) {
      await db.transact(
        targets.map((a) =>
          db.tx.accounts[a.id]!.update({ skipOutboundScan: skip })
        ),
      );
    }

    captureOrgEvent(orgId, "accounts_outbound_scan_updated", {
      domains,
      skipOutboundScan: skip,
      updatedCount: targets.length,
    });

    return Response.json(
      {
        data: {
          updated: targets.map((a) => ({
            id: a.id,
            address: a.address,
            skipOutboundScan: skip,
          })),
          skipped: skipped.map((a) => ({
            id: a.id,
            address: a.address,
            reason: `Mailboxes on ${emailDomain} always keep the content judge`,
          })),
        },
      } satisfies ApiResponse<unknown>,
    );
  });
};

const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

const messageRecipientCount = (m: {
  to?: unknown;
  cc?: unknown;
  bcc?: unknown;
}): number =>
  Math.max(
    1,
    (Array.isArray(m.to) ? m.to.length : 1) +
      (Array.isArray(m.cc) ? m.cc.length : 0) +
      (Array.isArray(m.bcc) ? m.bcc.length : 0),
  );

const summarizeAccountUsage = (
  now: number,
  todayUtc: number,
  account: {
    sendsThisMonth?: number;
    sendPeriodStart?: number;
    messages?: {
      direction?: string;
      timestamp?: number;
      to?: unknown;
      cc?: unknown;
      bcc?: unknown;
    }[];
  },
) => {
  const msgs = account.messages ?? [];
  const sendsToday = msgs
    .filter((m) => m.direction === "outbound" && (m.timestamp ?? 0) >= todayUtc)
    .reduce((sum, m) => sum + messageRecipientCount(m), 0);
  const receivesToday = msgs.filter(
    (m) => m.direction === "inbound" && (m.timestamp ?? 0) >= todayUtc,
  ).length;
  const receivesThisMonth = msgs.filter(
    (m) => m.direction === "inbound",
  ).length;
  const isStalePeriod = !account.sendPeriodStart ||
    now - account.sendPeriodStart > thirtyDaysMs;
  const sendsThisMonth = isStalePeriod ? 0 : (account.sendsThisMonth ?? 0);
  return { sendsToday, sendsThisMonth, receivesToday, receivesThisMonth };
};

const getAccountsUsage = async (
  _req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const now = Date.now();
  const todayUtc = getUtcDayStart(new Date(now));
  const thirtyDaysAgo = now - thirtyDaysMs;
  const { accounts } = await db.query({
    accounts: {
      $: {
        where: { "organization.id": orgId },
        fields: ["sendsThisMonth", "sendPeriodStart"],
      },
      messages: {
        $: {
          where: { timestamp: { $gte: thirtyDaysAgo } },
          fields: ["direction", "timestamp", "to", "cc", "bcc"],
        },
      },
    },
  });
  const usageByAccount = Object.fromEntries(
    accounts.map((acc) => [
      acc.id,
      summarizeAccountUsage(now, todayUtc, acc),
    ]),
  );
  return Response.json(
    { data: usageByAccount } satisfies ApiResponse<unknown>,
  );
};

const getAccount = async (
  _req: Request,
  params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  if (!params.accountId) {
    return Response.json(
      { error: "accountId is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const { accounts } = await db.query({
    accounts: {
      $: { where: { id: params.accountId, "organization.id": orgId } },
    },
  });
  const account = accounts[0];
  if (!account) {
    return Response.json(
      { error: "Account not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }
  return Response.json(
    {
      data: {
        id: account.id,
        address: account.address,
        displayName: account.displayName || null,
        provider: account.provider ?? resendProvider,
        ...(typeof account.dailySendCap === "number"
          ? { dailySendCap: account.dailySendCap }
          : {}),
        ...(account.skipOutboundScan ? { skipOutboundScan: true } : {}),
        createdAt: account.createdAt,
        expiresAt: account.expiresAt,
        isFrozen: Boolean(account.isFrozen),
        sendsThisMonth: account.sendsThisMonth ?? 0,
      },
    } satisfies ApiResponse<unknown>,
  );
};

const deleteAccount = async (
  _req: Request,
  params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  if (!params.accountId) {
    return Response.json(
      { error: "accountId is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const accountId = params.accountId;

  const result = await withKeyedLock(`org:${orgId}`, async () => {
    const { accounts } = await db.query({
      accounts: {
        $: {
          where: { id: accountId, "organization.id": orgId },
          fields: ["address"],
        },
        messages: {
          $: { fields: ["id"] },
          attachments: { $: { fields: ["storageKey"] } },
        },
      },
    });
    const account = accounts[0];
    if (!account) return null;

    const storageKeys = (account.messages ?? []).flatMap((m) =>
      (m.attachments ?? []).map((a) => a.storageKey).filter(Boolean)
    );
    const normalizedAddress = account.address.trim().toLowerCase();
    const shouldTombstone = isSharedDomainAddress(normalizedAddress);
    const existingTombstones = shouldTombstone
      ? (await db.query({
        releasedAddresses: { $: { where: { address: normalizedAddress } } },
      })).releasedAddresses
      : [];

    await db.transact([
      db.tx.accounts[account.id]!.delete(),
      ...(shouldTombstone && existingTombstones.length === 0
        ? [
          db.tx.releasedAddresses[id()]!.update({
            address: normalizedAddress,
            organizationId: orgId,
            releasedAt: Date.now(),
          }),
        ]
        : []),
    ]);

    return { accountId: account.id, storageKeys };
  });

  if (!result) {
    return Response.json(
      { error: "Account not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }

  if (result.storageKeys.length > 0 && Deno.env.get("DENO_ENV") !== "test") {
    await Promise.allSettled(result.storageKeys.map((key) => deleteFile(key)));
  }

  captureOrgEvent(orgId, "account_deleted", { accountId: result.accountId });

  return new Response(null, { status: 204 });
};

export {
  createAccount,
  deleteAccount,
  getAccount,
  getAccountsUsage,
  listAccounts,
  updateAccountsOutboundScan,
};
