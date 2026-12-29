import { db } from "../db.ts";
import { generateSupportPrompt, isPayingOrg } from "../planData.ts";
import {
  hmacSha256Hex,
  markWebhookEventSeen,
  timingSafeEqualStrings,
} from "../security.ts";

const maxSkewMs = 5 * 60 * 1000;

const parseBody = async (req: Request): Promise<Record<string, unknown>> => {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null &&
        !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

const extractParams = (
  body: Record<string, unknown>,
): Record<string, unknown> => {
  const payload = body.payload as Record<string, unknown> | undefined;
  if (payload && typeof payload === "object" && payload.params) {
    return payload.params as Record<string, unknown>;
  }
  if (body.params && typeof body.params === "object") {
    return body.params as Record<string, unknown>;
  }
  return body;
};

export const verifySupportBotSignature = async (
  body: Record<string, unknown>,
): Promise<boolean> => {
  const secret = Deno.env.get("SUPPORT_BOT_SECRET") ?? "";
  if (!secret) return false;
  const signature = body.signature;
  const payload = body.payload;
  if (
    typeof signature !== "string" || !signature ||
    typeof payload !== "object" || payload === null || Array.isArray(payload)
  ) {
    return false;
  }

  // Verify HMAC signature BEFORE checking/recording replay nonces so
  // unauthenticated callers cannot evict or pre-poison the replay cache.
  const expected = await hmacSha256Hex(secret, JSON.stringify(payload));
  if (!await timingSafeEqualStrings(signature.toLowerCase(), expected)) {
    return false;
  }

  const meta = (payload as Record<string, unknown>).meta as
    | Record<string, unknown>
    | undefined;
  if (meta?.timestamp === undefined) return false;
  const ts = Number(meta.timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > maxSkewMs) {
    return false;
  }
  if (typeof meta?.nonce !== "string" || meta.nonce.length === 0) {
    return false;
  }
  return await markWebhookEventSeen(`support:${meta.nonce}`, maxSkewMs);
};

const extractSupportEmailCaller = (
  body: Record<string, unknown>,
): string | null => {
  const payload = body.payload as Record<string, unknown> | undefined;
  const meta = payload?.meta as Record<string, unknown> | undefined;
  if (!meta) return null;
  const network = typeof meta.network === "string"
    ? meta.network.toLowerCase()
    : "";
  if (network !== "email" && network !== "agentmail") return null;
  const rawUserId = typeof meta.userId === "string"
    ? meta.userId
    : typeof meta.conversationId === "string"
    ? meta.conversationId
    : "";
  const cleaned = rawUserId.includes("<")
    ? rawUserId.match(/<(.+)>/)?.[1] ?? rawUserId
    : rawUserId;
  const email = cleaned.toLowerCase().trim();
  return email.includes("@") ? email : null;
};

const isSupportAdminCaller = async (callerEmail: string): Promise<boolean> => {
  const { organizations } = await db.query({
    organizations: {
      $: { where: { "members.email": callerEmail } },
    },
  });
  return organizations.some((org) => Boolean(org.admin));
};

const normalizeAddress = (raw: string): string => {
  const cleaned = raw.includes("<") ? raw.match(/<(.+)>/)?.[1] ?? raw : raw;
  const lower = cleaned.toLowerCase().trim();
  return lower.includes("@") ? lower : `${lower}@theagentmail.net`;
};

const redactWebhookHost = (rawUrl: string): string => {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return "invalid-url";
  }
};

export const handleSupportPrompt = async (req: Request): Promise<Response> => {
  if (req.method !== "POST") {
    return new Response("Unauthorized", { status: 401 });
  }
  const body = await parseBody(req);
  if (!await verifySupportBotSignature(body)) {
    return new Response("Unauthorized", { status: 401 });
  }

  return new Response(generateSupportPrompt(), {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};

type LookupOrg = {
  readonly id: string;
  readonly name: string;
  readonly balance?: number;
  readonly trialUsed?: boolean;
  readonly admin?: boolean;
  readonly processedCheckoutSessions?: unknown;
  readonly domains?: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: string;
    readonly isFrozen?: boolean;
    readonly expiresAt?: number;
  }[];
  readonly accounts?: readonly {
    readonly id: string;
    readonly address: string;
    readonly displayName?: string;
    readonly isFrozen?: boolean;
    readonly sendsThisMonth?: number;
    readonly expiresAt?: number;
    readonly webhooks?: readonly { readonly active: boolean }[];
    readonly messages?: readonly { readonly status: string }[];
  }[];
};

const formatCustomDomains = (domains: LookupOrg["domains"]) =>
  (domains ?? []).map((domain) => ({
    id: domain.id,
    name: domain.name,
    status: domain.status,
    isFrozen: Boolean(domain.isFrozen),
    expiresAt: domain.expiresAt
      ? new Date(domain.expiresAt).toISOString()
      : null,
  }));

const formatLookupUserResponse = ({
  email,
  phoneVerified,
  org,
}: {
  readonly email: string;
  readonly phoneVerified?: boolean;
  readonly org?: LookupOrg;
}) => {
  const mailboxes = (org?.accounts ?? []).map((acc) => ({
    id: acc.id,
    address: acc.address,
    displayName: acc.displayName ?? "",
    isFrozen: Boolean(acc.isFrozen),
    sendsThisMonth: acc.sendsThisMonth ?? 0,
    expiresAt: acc.expiresAt ? new Date(acc.expiresAt).toISOString() : null,
    activeWebhooksCount: (acc.webhooks ?? []).filter((w) => w.active).length,
    blockedOtpCount: (acc.messages ?? []).filter((m) => m.status === "blocked")
      .length,
  }));
  const customDomains = formatCustomDomains(org?.domains);
  const blockedOtpCount = mailboxes.reduce(
    (sum, box) => sum + box.blockedOtpCount,
    0,
  );
  const isPaying = org ? isPayingOrg(org) : false;

  return {
    found: true,
    email,
    ...(phoneVerified === undefined ? {} : { phoneVerified }),
    isPaying,
    blockedOtpCount,
    customDomains,
    organization: org
      ? {
        id: org.id,
        name: org.name,
        balanceDollars: org.balance ?? 0,
        trialUsed: Boolean(org.trialUsed),
        isAdmin: Boolean(org.admin),
        isPaying,
      }
      : null,
    mailboxes,
  };
};

export const handleLookupUser = async (req: Request): Promise<Response> => {
  const body = await parseBody(req);
  if (!await verifySupportBotSignature(body)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = extractParams(body);
  const email = (params.email as string | undefined)?.toLowerCase().trim();
  if (!email) {
    return Response.json({ error: "Email parameter required" }, {
      status: 400,
    });
  }

  const callerEmail = extractSupportEmailCaller(body);
  if (
    callerEmail && callerEmail !== email &&
    !await isSupportAdminCaller(callerEmail)
  ) {
    return Response.json({
      found: false,
      message:
        "For privacy, support can only inspect account details for your own email address.",
    });
  }

  const { $users } = await db.query({
    $users: {
      $: { where: { email } },
      organizations: {
        accounts: {
          webhooks: {},
          messages: {
            $: {
              where: { status: "blocked" },
              fields: ["status"],
            },
          },
        },
        domains: {},
        billingUser: {},
        members: {},
      },
    },
  });

  const user = $users[0];
  if (!user) {
    const { organizations } = await db.query({
      organizations: {
        $: { where: { "members.email": email } },
        billingUser: {},
        members: {},
        domains: {},
        accounts: {
          webhooks: {},
          messages: {
            $: {
              where: { status: "blocked" },
              fields: ["status"],
            },
          },
        },
      },
    });
    const org = organizations[0];
    if (!org) {
      return Response.json({
        found: false,
        message: `No user or organization found for ${email}`,
      });
    }
    return Response.json(formatLookupUserResponse({ email, org }));
  }

  return Response.json(
    formatLookupUserResponse({
      email,
      phoneVerified: Boolean(user.phoneVerified),
      org: user.organizations?.[0],
    }),
  );
};

export const handleLookupMailbox = async (req: Request): Promise<Response> => {
  const body = await parseBody(req);
  if (!await verifySupportBotSignature(body)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = extractParams(body);
  const rawAddress = params.address as string | undefined;
  if (!rawAddress) {
    return Response.json({ error: "Address parameter required" }, {
      status: 400,
    });
  }

  const address = normalizeAddress(rawAddress);
  const { accounts } = await db.query({
    accounts: {
      $: { where: { address } },
      organization: {
        billingUser: {},
        members: {},
      },
      webhooks: {},
    },
  });

  const account = accounts[0];
  if (!account) {
    return Response.json({
      found: false,
      message: `Mailbox ${address} not found`,
    });
  }

  const orgRaw = account.organization;
  const org = Array.isArray(orgRaw) ? orgRaw[0] : orgRaw;

  const callerEmail = extractSupportEmailCaller(body);
  if (callerEmail && !await isSupportAdminCaller(callerEmail)) {
    const memberEmails = [
      org?.billingUser?.email,
      ...(org?.members ?? []).map((m: { email?: string }) => m.email),
    ]
      .filter((e): e is string => typeof e === "string")
      .map((e) => e.toLowerCase().trim());
    if (!memberEmails.includes(callerEmail)) {
      return Response.json({
        found: false,
        message:
          "For privacy, support can only inspect mailboxes belonging to your organization.",
      });
    }
  }

  return Response.json({
    found: true,
    address: account.address,
    displayName: account.displayName ?? "",
    isFrozen: Boolean(account.isFrozen),
    sendsThisMonth: account.sendsThisMonth ?? 0,
    expiresAt: account.expiresAt
      ? new Date(account.expiresAt).toISOString()
      : null,
    createdAt: account.createdAt
      ? new Date(account.createdAt).toISOString()
      : null,
    organization: org
      ? {
        id: org.id,
        name: org.name,
        balanceDollars: org.balance ?? 0,
        trialUsed: Boolean(org.trialUsed),
        isPaying: isPayingOrg(org),
      }
      : null,
    webhooks: (account.webhooks ?? []).map((w) => ({
      id: w.id,
      host: redactWebhookHost(w.url),
      active: w.active,
    })),
  });
};
