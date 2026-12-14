import { coerce } from "gamla";
import { isMockMode } from "../db.ts";
import type { DomainDnsRecord } from "../types.ts";

const resendApiKey = () => coerce(Deno.env.get("RESEND_API_KEY"));
const baseUrl = "https://api.resend.com";
const emailDomain = Deno.env.get("EMAIL_DOMAIN") ??
  Deno.env.get("FORWARD_EMAIL_DOMAIN") ??
  "theagentmail.net";

const authHeader = () => `Bearer ${resendApiKey()}`;

type SendEmailParams = {
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly bcc?: readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
  readonly inReplyTo?: string;
  readonly references?: string;
  readonly replyTo?: string | readonly string[];
  readonly attachments?: readonly {
    readonly filename: string;
    readonly contentType?: string;
    readonly content: string;
  }[];
};

type ResendDomainResult = {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly records: readonly DomainDnsRecord[];
};

type ResendDomainTransport = {
  readonly create: (name: string) => Promise<ResendDomainResult>;
  readonly get: (domainId: string) => Promise<ResendDomainResult>;
  readonly verify: (domainId: string) => Promise<void>;
  readonly remove: (domainId: string) => Promise<void>;
};

const isDomainVerified = (status: string | undefined): boolean =>
  status === "verified";

const useMockResend = (): boolean =>
  (Deno.env.get("DENO_ENV") === "test" || isMockMode()) &&
  !Deno.env.get("RESEND_API_KEY");

const mockDomains = new Map<string, ResendDomainResult>();

const buildMockRecords = (
  name: string,
  status: string,
): readonly DomainDnsRecord[] => [
  {
    record: "DKIM",
    name: `resend._domainkey`,
    type: "TXT",
    value: `p=MOCK_DKIM_KEY_FOR_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`,
    ttl: "Auto",
    status,
  },
  {
    record: "SPF",
    name: "send",
    type: "MX",
    value: "feedback-smtp.us-east-1.amazonses.com",
    priority: 10,
    ttl: "Auto",
    status,
  },
  {
    record: "SPF",
    name: "send",
    type: "TXT",
    value: "v=spf1 include:amazonses.com ~all",
    ttl: "Auto",
    status,
  },
  {
    record: "Receiving",
    name,
    type: "MX",
    value: "inbound-smtp.us-east-1.amazonaws.com",
    priority: 10,
    ttl: "Auto",
    status,
  },
];

const parseResendErrorMessage = (body: string): string => {
  try {
    const parsed = JSON.parse(body) as { readonly message?: unknown };
    return typeof parsed?.message === "string" ? parsed.message : body;
  } catch {
    return body;
  }
};

const mapResendDomainError = (status: number, body: string): never => {
  const message = parseResendErrorMessage(body);
  const lower = message.toLowerCase();
  if (lower.includes("domain limit") || lower.includes("upgrade to add more")) {
    throw {
      status: 503,
      error:
        "Custom domain capacity is temporarily full. Contact support@theagentmail.net.",
      code: "DOMAIN_CAPACITY_REACHED",
    };
  }
  if (
    status === 409 ||
    lower.includes("already exists") ||
    lower.includes("already been") ||
    lower.includes("already registered")
  ) {
    throw {
      status: 409,
      error:
        "This domain is already registered with our email provider. Remove it from any existing Resend account first or contact support@theagentmail.net.",
      code: "DOMAIN_EXISTS",
    };
  }
  if (status === 400 || status === 422) {
    throw {
      status: 400,
      error: message || "Invalid domain configuration",
      code: "INVALID_DOMAIN",
    };
  }
  throw {
    status: 502,
    error: "Email delivery provider error",
    code: "EMAIL_PROVIDER_ERROR",
  };
};

const normalizeDomainRecords = (raw: unknown): readonly DomainDnsRecord[] =>
  Array.isArray(raw)
    ? raw.map((item: Record<string, unknown>) => ({
      record: String(item.record ?? ""),
      name: String(item.name ?? ""),
      type: String(item.type ?? ""),
      value: String(item.value ?? ""),
      ...(typeof item.ttl === "string" ? { ttl: item.ttl } : {}),
      ...(typeof item.status === "string" ? { status: item.status } : {}),
      ...(typeof item.priority === "number" ? { priority: item.priority } : {}),
    }))
    : [];

const parseDomainResponse = (
  data: Record<string, unknown>,
  fallbackName: string,
): ResendDomainResult => ({
  id: String(data.id ?? ""),
  name: String(data.name ?? fallbackName),
  status: String(data.status ?? "not_started"),
  records: normalizeDomainRecords(data.records),
});

const defaultDomainTransport: ResendDomainTransport = {
  create: async (name) => {
    if (useMockResend()) {
      const domainId = `mock-dom-${crypto.randomUUID()}`;
      const result: ResendDomainResult = {
        id: domainId,
        name,
        status: "not_started",
        records: buildMockRecords(name, "not_started"),
      };
      mockDomains.set(domainId, result);
      return result;
    }
    const res = await fetch(`${baseUrl}/domains`, {
      method: "POST",
      headers: {
        Authorization: authHeader(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name,
        capabilities: { sending: "enabled", receiving: "enabled" },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error("[resend] Domain create failed:", res.status, body);
      mapResendDomainError(res.status, body);
    }
    const json = (await res.json()) as Record<string, unknown>;
    return parseDomainResponse(json, name);
  },
  get: async (domainId) => {
    if (useMockResend()) {
      const existing = mockDomains.get(domainId);
      if (existing) return existing;
      return {
        id: domainId,
        name: "mock.example",
        status: "verified",
        records: buildMockRecords("mock.example", "verified"),
      };
    }
    const res = await fetch(
      `${baseUrl}/domains/${encodeURIComponent(domainId)}`,
      { headers: { Authorization: authHeader() } },
    );
    if (!res.ok) {
      const body = await res.text();
      console.error("[resend] Domain get failed:", res.status, body);
      mapResendDomainError(res.status, body);
    }
    const json = (await res.json()) as Record<string, unknown>;
    return parseDomainResponse(json, "");
  },
  verify: async (domainId) => {
    if (useMockResend()) {
      const existing = mockDomains.get(domainId);
      if (existing) {
        mockDomains.set(domainId, {
          ...existing,
          status: "verified",
          records: buildMockRecords(existing.name, "verified"),
        });
      }
      return;
    }
    const res = await fetch(
      `${baseUrl}/domains/${encodeURIComponent(domainId)}/verify`,
      {
        method: "POST",
        headers: {
          Authorization: authHeader(),
          "Content-Type": "application/json",
        },
        body: "{}",
      },
    );
    if (!res.ok) {
      const body = await res.text();
      console.error("[resend] Domain verify failed:", res.status, body);
      mapResendDomainError(res.status, body);
    }
  },
  remove: async (domainId) => {
    if (useMockResend()) {
      mockDomains.delete(domainId);
      return;
    }
    const res = await fetch(
      `${baseUrl}/domains/${encodeURIComponent(domainId)}`,
      {
        method: "DELETE",
        headers: { Authorization: authHeader() },
      },
    );
    if (res.status === 404) return;
    if (!res.ok) {
      const body = await res.text();
      console.error("[resend] Domain delete failed:", res.status, body);
      mapResendDomainError(res.status, body);
    }
  },
};

const activeDomainTransportRef: { current: ResendDomainTransport } = {
  current: defaultDomainTransport,
};

const setResendDomainTransportForTests = (
  transport: ResendDomainTransport | null,
): void => {
  activeDomainTransportRef.current = transport ?? defaultDomainTransport;
};

const createResendDomain = (name: string): Promise<ResendDomainResult> =>
  activeDomainTransportRef.current.create(name);

const getResendDomain = (domainId: string): Promise<ResendDomainResult> =>
  activeDomainTransportRef.current.get(domainId);

const verifyResendDomain = (domainId: string): Promise<void> =>
  activeDomainTransportRef.current.verify(domainId);

const deleteResendDomain = (domainId: string): Promise<void> =>
  activeDomainTransportRef.current.remove(domainId);

const sendEmailViaResend = async (
  params: SendEmailParams,
): Promise<unknown> => {
  if (useMockResend()) {
    if (isMockMode()) {
      console.log(
        `[mock-resend] Outbound email from=${params.from} to=${
          params.to.join(",")
        } subject=${JSON.stringify(params.subject)}`,
      );
    }
    return { id: `mock-${crypto.randomUUID()}` };
  }
  const res = await fetch(`${baseUrl}/emails`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: params.from,
      to: params.to,
      ...(params.replyTo && { reply_to: params.replyTo }),
      ...(params.cc && { cc: params.cc }),
      ...(params.bcc && { bcc: params.bcc }),
      subject: params.subject,
      text: params.text || params.html || params.subject || " ",
      ...(params.html && { html: params.html }),
      ...((params.inReplyTo || params.references) && {
        headers: {
          ...(params.inReplyTo && { "In-Reply-To": params.inReplyTo }),
          ...(params.references && { "References": params.references }),
        },
      }),
      ...(params.attachments && {
        attachments: params.attachments.map((a) => ({
          filename: a.filename,
          content: a.content,
          ...(a.contentType && { content_type: a.contentType }),
        })),
      }),
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    console.error("[resend] Email send failed:", res.status, body);
    throw {
      status: res.status >= 400 && res.status < 500 ? res.status : 502,
      error: "Email delivery provider error",
      code: "EMAIL_PROVIDER_ERROR",
    };
  }
  return res.json();
};

type EmailTransport = (params: SendEmailParams) => Promise<unknown>;

const activeEmailTransportRef: { current: EmailTransport } = {
  current: sendEmailViaResend,
};

const setResendEmailTransportForTests = (
  transport: EmailTransport | null,
): void => {
  activeEmailTransportRef.current = transport ?? sendEmailViaResend;
};

const sendEmail = (params: SendEmailParams): Promise<unknown> =>
  activeEmailTransportRef.current(params);

export {
  createResendDomain,
  deleteResendDomain,
  emailDomain,
  getResendDomain,
  isDomainVerified,
  sendEmail,
  setResendDomainTransportForTests,
  setResendEmailTransportForTests,
  verifyResendDomain,
};
export type { ResendDomainResult, ResendDomainTransport, SendEmailParams };
