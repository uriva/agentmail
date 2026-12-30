import { db, id } from "../db.ts";
import { isPayingOrg, planDetails } from "../planData.ts";
import { withKeyedLock } from "../security.ts";
import { captureOrgEvent } from "../services/posthog.ts";
import {
  createResendDomain,
  deleteResendDomain,
  emailDomain,
  getResendDomain,
  isDomainVerified,
  verifyResendDomain,
} from "../services/resend.ts";
import type { ApiResponse, CreateDomainInput, DomainDnsRecord } from "../types.ts";

export const maxCustomDomainsPerOrg = 5;
export const customDomainBillingPeriodMs = planDetails.limits.trialDays * 24 *
  60 * 60 * 1000;
export const customDomainGracePeriodMs = planDetails.limits.customDomainGraceDays *
  24 * 60 * 60 * 1000;
const unverifiedReclaimMs = 24 * 60 * 60 * 1000;
const staleUnverifiedPruneMs = 7 * 24 * 60 * 60 * 1000;

const validDomainPattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const blockedPublicEmailDomains = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "aol.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "mail.com",
  "gmx.com",
  "gmx.net",
  "fastmail.com",
  "hey.com",
  "resend.dev",
  "resend.app",
]);

type DomainRecordRow = {
  readonly id: string;
  readonly name: string;
  readonly resendDomainId: string;
  readonly status: string;
  readonly records?: unknown;
  readonly createdAt: number;
  readonly verifiedAt?: number;
  readonly expiresAt?: number;
  readonly isFrozen?: boolean;
  readonly frozenAt?: number;
  readonly warningEmailSentAt?: number;
  // deno-lint-ignore no-explicit-any
  readonly organization?: any;
};

export const isDomainBillingActive = (
  domain: Pick<DomainRecordRow, "isFrozen" | "expiresAt">,
  now = Date.now(),
): boolean => !domain.isFrozen && (!domain.expiresAt || domain.expiresAt > now);

const normalizeDomainName = (raw: string): string =>
  raw.trim().toLowerCase().replace(/\.+$/, "");

const isBlockedPublicDomain = (domain: string): boolean =>
  blockedPublicEmailDomains.has(domain) ||
  Array.from(blockedPublicEmailDomains).some((blocked) =>
    domain.endsWith(`.${blocked}`)
  );

const isIpv4Literal = (domain: string): boolean =>
  /^\d+(?:\.\d+)+$/.test(domain);

export const validateCustomDomainName = (
  raw: string,
): { readonly ok: true; readonly name: string } | {
  readonly ok: false;
  readonly error: string;
  readonly code: string;
} => {
  const name = normalizeDomainName(raw);
  if (!name || name.length > 253 || !validDomainPattern.test(name) || isIpv4Literal(name)) {
    return {
      ok: false,
      error: "Invalid domain name. Use a valid domain or subdomain (e.g. agents.yourdomain.com).",
      code: "INVALID_DOMAIN",
    };
  }
  const core = emailDomain.toLowerCase();
  if (name === core || name.endsWith(`.${core}`)) {
    return {
      ok: false,
      error: `${emailDomain} is already built in and cannot be added as a custom domain.`,
      code: "INVALID_DOMAIN",
    };
  }
  if (isBlockedPublicDomain(name)) {
    return {
      ok: false,
      error: "Public email provider domains cannot be added as custom domains.",
      code: "INVALID_DOMAIN",
    };
  }
  return { ok: true, name };
};

const formatDomainResponse = (domain: DomainRecordRow) => ({
  id: domain.id,
  name: domain.name,
  status: domain.status,
  verified: isDomainVerified(domain.status),
  records: (Array.isArray(domain.records) ? domain.records : []) as readonly DomainDnsRecord[],
  createdAt: domain.createdAt,
  verifiedAt: domain.verifiedAt ?? null,
  expiresAt: domain.expiresAt ?? null,
  isFrozen: Boolean(domain.isFrozen),
});

const extractOrgId = (domain: DomainRecordRow): string | null => {
  const raw = domain.organization;
  const org = Array.isArray(raw) ? raw[0] : raw;
  return typeof org?.id === "string" ? org.id : null;
};

const refreshDomainFromResend = async (
  domain: DomainRecordRow,
): Promise<DomainRecordRow> => {
  const fresh = await getResendDomain(domain.resendDomainId);
  const now = Date.now();
  const verifiedAt = isDomainVerified(fresh.status)
    ? (domain.verifiedAt ?? now)
    : domain.verifiedAt;
  await db.transact([
    db.tx.domains[domain.id]!.update({
      status: fresh.status,
      records: fresh.records,
      ...(verifiedAt !== undefined ? { verifiedAt } : {}),
    }),
  ]);
  return {
    ...domain,
    status: fresh.status,
    records: fresh.records,
    verifiedAt,
  };
};

export const createDomain = async (
  req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const input = (await req.json().catch(() => null)) as CreateDomainInput | null;
  if (!input?.name || typeof input.name !== "string") {
    return Response.json(
      { error: "name is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const validated = validateCustomDomainName(input.name);
  if (!validated.ok) {
    return Response.json(
      { error: validated.error, code: validated.code },
      { status: 400 },
    );
  }
  const { name } = validated;

  return withKeyedLock(`org:${orgId}`, async () => {
    const { organizations } = await db.query({
      organizations: {
        $: { where: { id: orgId } },
        domains: {},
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
    const domainPrice = planDetails.limits.customDomainMonthlyCostDollars;
    const currentBalance = org.balance ?? 0;

    if (!isAdmin && !isPayingOrg(org)) {
      return Response.json(
        {
          error:
            "Custom domains require a paid account ($5 minimum prepaid deposit) and cost $1/month per domain.",
          code: "PAYMENT_REQUIRED",
        },
        { status: 402 },
      );
    }

    const orgDomains = org.domains ?? [];
    if (!isAdmin && orgDomains.length >= maxCustomDomainsPerOrg) {
      return Response.json(
        {
          error:
            `Maximum ${maxCustomDomainsPerOrg} custom domains per organization. Delete an unused domain or contact support@theagentmail.net.`,
          code: "DOMAIN_LIMIT_REACHED",
        },
        { status: 400 },
      );
    }

    if (!isAdmin && currentBalance < domainPrice) {
      return Response.json(
        {
          error:
            `Custom domains cost $${domainPrice}/month. Please top up your balance.`,
          code: "INSUFFICIENT_BALANCE",
        },
        { status: 402 },
      );
    }

    const { domains: existing } = await db.query({
      domains: {
        $: { where: { name } },
        organization: {},
      },
    });
    const conflict = existing[0] as DomainRecordRow | undefined;
    if (conflict) {
      const conflictOrgId = extractOrgId(conflict);
      const isStaleOtherOrg = conflictOrgId !== orgId &&
        !isDomainVerified(conflict.status) &&
        Date.now() - conflict.createdAt >= unverifiedReclaimMs;
      if (!isStaleOtherOrg) {
        return Response.json(
          {
            error: conflictOrgId === orgId
              ? `Domain "${name}" is already added to your organization`
              : `Domain "${name}" is already registered by another organization`,
            code: "DOMAIN_EXISTS",
          },
          { status: 409 },
        );
      }
      await deleteResendDomain(conflict.resendDomainId).catch(() => {});
      await db.transact([db.tx.domains[conflict.id]!.delete()]);
    }

    const resendDomain = await createResendDomain(name);
    const now = Date.now();
    const domainId = id();
    const verifiedAt = isDomainVerified(resendDomain.status) ? now : undefined;
    const expiresAt = isAdmin ? undefined : now + customDomainBillingPeriodMs;

    // deno-lint-ignore no-explicit-any
    const txOps: any[] = [
      db.tx.domains[domainId]!.update({
        name,
        resendDomainId: resendDomain.id,
        status: resendDomain.status,
        records: resendDomain.records,
        createdAt: now,
        isFrozen: false,
        ...(verifiedAt !== undefined ? { verifiedAt } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      }),
      db.tx.domains[domainId]!.link({ organization: orgId }),
    ];

    if (!isAdmin) {
      txOps.push(
        db.tx.organizations[orgId]!.update({
          balance: currentBalance - domainPrice,
        }),
      );
    }

    await db.transact(txOps);

    captureOrgEvent(orgId, "domain_created", {
      domainId,
      name,
      chargedDollars: isAdmin ? 0 : domainPrice,
    });

    return Response.json(
      {
        data: formatDomainResponse({
          id: domainId,
          name,
          resendDomainId: resendDomain.id,
          status: resendDomain.status,
          records: resendDomain.records,
          createdAt: now,
          verifiedAt,
          expiresAt,
          isFrozen: false,
        }),
      } satisfies ApiResponse<unknown>,
      { status: 201 },
    );
  });
};

export const listDomains = async (
  _req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const { domains } = await db.query({
    domains: { $: { where: { "organization.id": orgId } } },
  });
  const sorted = [...(domains as DomainRecordRow[])].toSorted(
    (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
  );
  return Response.json(
    { data: sorted.map(formatDomainResponse) } satisfies ApiResponse<unknown>,
  );
};

export const getDomain = async (
  _req: Request,
  params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const domainId = params.domainId;
  if (!domainId) {
    return Response.json(
      { error: "domainId is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const { domains } = await db.query({
    domains: { $: { where: { id: domainId, "organization.id": orgId } } },
  });
  const domain = domains[0] as DomainRecordRow | undefined;
  if (!domain) {
    return Response.json(
      { error: "Domain not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }
  const current = isDomainVerified(domain.status)
    ? domain
    : await refreshDomainFromResend(domain);
  return Response.json(
    { data: formatDomainResponse(current) } satisfies ApiResponse<unknown>,
  );
};

export const verifyDomain = async (
  _req: Request,
  params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const domainId = params.domainId;
  if (!domainId) {
    return Response.json(
      { error: "domainId is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  const { domains } = await db.query({
    domains: { $: { where: { id: domainId, "organization.id": orgId } } },
  });
  const domain = domains[0] as DomainRecordRow | undefined;
  if (!domain) {
    return Response.json(
      { error: "Domain not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }
  await verifyResendDomain(domain.resendDomainId);
  const updated = await refreshDomainFromResend(domain);
  if (isDomainVerified(updated.status) && !isDomainVerified(domain.status)) {
    captureOrgEvent(orgId, "domain_verified", { domainId, name: domain.name });
  }
  return Response.json(
    { data: formatDomainResponse(updated) } satisfies ApiResponse<unknown>,
  );
};

export const deleteDomain = async (
  _req: Request,
  params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const domainId = params.domainId;
  if (!domainId) {
    return Response.json(
      { error: "domainId is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }

  return withKeyedLock(`org:${orgId}`, async () => {
    const { domains, accounts } = await db.query({
      domains: { $: { where: { id: domainId, "organization.id": orgId } } },
      accounts: {
        $: { where: { "organization.id": orgId }, fields: ["address"] },
      },
    });
    const domain = domains[0] as DomainRecordRow | undefined;
    if (!domain) {
      return Response.json(
        { error: "Domain not found", code: "NOT_FOUND" },
        { status: 404 },
      );
    }
    const suffix = `@${domain.name.toLowerCase()}`;
    const inUse = (accounts ?? []).some((a) =>
      (a.address ?? "").toLowerCase().endsWith(suffix)
    );
    if (inUse) {
      return Response.json(
        {
          error:
            `Delete all mailboxes on @${domain.name} before removing this custom domain.`,
          code: "DOMAIN_IN_USE",
        },
        { status: 409 },
      );
    }

    await deleteResendDomain(domain.resendDomainId);
    await db.transact([db.tx.domains[domain.id]!.delete()]);
    captureOrgEvent(orgId, "domain_deleted", { domainId, name: domain.name });
    return new Response(null, { status: 204 });
  });
};

export const ensureVerifiedOrgDomain = async (
  orgId: string,
  domainName: string,
  isAdmin = false,
): Promise<
  | { readonly ok: true; readonly domain: DomainRecordRow }
  | { readonly ok: false; readonly status: number; readonly error: string; readonly code: string }
> => {
  const { domains } = await db.query({
    domains: {
      $: { where: { name: domainName, "organization.id": orgId } },
    },
  });
  const domain = domains[0] as DomainRecordRow | undefined;
  if (!domain) {
    return {
      ok: false,
      status: 400,
      error:
        `Custom domain "${domainName}" is not registered in your organization. Add and verify it first in the dashboard or via POST /v1/domains.`,
      code: "DOMAIN_NOT_FOUND",
    };
  }
  const current = isDomainVerified(domain.status)
    ? domain
    : await refreshDomainFromResend(domain).catch(() => domain);
  if (!isDomainVerified(current.status)) {
    return {
      ok: false,
      status: 400,
      error:
        `Custom domain "${domainName}" is not verified yet (status: ${current.status}). Add the DNS records and verify it before creating mailboxes.`,
      code: "DOMAIN_NOT_VERIFIED",
    };
  }
  if (!isAdmin && !isDomainBillingActive(current)) {
    return {
      ok: false,
      status: 402,
      error:
        `Custom domain "${domainName}" has expired and is paused. Please top up your balance ($${planDetails.limits.customDomainMonthlyCostDollars}/mo per domain).`,
      code: "DOMAIN_EXPIRED",
    };
  }
  return { ok: true, domain: current };
};

export const ensureActiveCustomDomainForAddress = async (
  orgId: string,
  address: string,
  now = Date.now(),
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly error: string; readonly code: string }
> => {
  const atIdx = address.lastIndexOf("@");
  const domainName = atIdx > 0 ? address.slice(atIdx + 1).toLowerCase() : "";
  if (!domainName || domainName === emailDomain.toLowerCase()) {
    return { ok: true };
  }
  const { domains } = await db.query({
    domains: {
      $: { where: { name: domainName, "organization.id": orgId } },
    },
  });
  const domain = domains[0] as DomainRecordRow | undefined;
  if (!domain) {
    return {
      ok: false,
      status: 402,
      error:
        `Custom domain "${domainName}" is no longer active. Re-add and verify it in your dashboard to resume sending.`,
      code: "DOMAIN_EXPIRED",
    };
  }
  if (!isDomainBillingActive(domain, now)) {
    return {
      ok: false,
      status: 402,
      error:
        `Custom domain "${domainName}" has expired and is paused. Please top up your balance ($${planDetails.limits.customDomainMonthlyCostDollars}/mo per domain).`,
      code: "DOMAIN_EXPIRED",
    };
  }
  return { ok: true };
};

export const pruneStaleUnverifiedDomains = async (
  now = Date.now(),
): Promise<number> => {
  const { domains } = await db.query({ domains: {} });
  const stale = (domains as DomainRecordRow[]).filter(
    (d) =>
      !isDomainVerified(d.status) &&
      (!d.expiresAt || d.expiresAt <= now) &&
      now - (d.createdAt ?? 0) >= staleUnverifiedPruneMs,
  );
  const results = await Promise.allSettled(
    stale.map(async (domain) => {
      await deleteResendDomain(domain.resendDomainId);
      await db.transact([db.tx.domains[domain.id]!.delete()]);
      return domain.id;
    }),
  );
  return results.filter((r) => r.status === "fulfilled").length;
};
