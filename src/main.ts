import { resolve } from "node:path";
import { db, isMockMode } from "./db.ts";
import {
  createAccount,
  deleteAccount,
  getAccount,
  getAccountsUsage,
  listAccounts,
  updateAccountsOutboundScan,
} from "./handlers/accounts.ts";
import {
  type ApiKeyScope,
  createAccountApiKey,
  createApiKey,
  deleteApiKey,
  listApiKeys,
  normalizeApiKeyScope,
} from "./handlers/apiKeys.ts";
import { getAttachmentUrl } from "./handlers/attachments.ts";
import {
  createCheckout,
  createOnboardingCheckout,
  getBillingBalance,
  handleStripeWebhook,
  syncCheckout,
  syncOnboardingCheckout,
} from "./handlers/billing.ts";
import {
  handleAiCatalog,
  handleMcpServerCard,
} from "./handlers/discovery.ts";
import {
  createDomain,
  deleteDomain,
  getDomain,
  listDomains,
  verifyDomain,
} from "./handlers/domains.ts";
import { handleInbound } from "./handlers/inbound.ts";
import { handleMcp, handleMcpDelete, handleMcpInfo } from "./handlers/mcp.ts";
import { inviteMember, listMembers, removeMember } from "./handlers/members.ts";
import { getMessage, listMessages, sendMessage } from "./handlers/messages.ts";
import {
  createOrganization,
  listOrganizations,
  renameOrganization,
} from "./handlers/organizations.ts";
import {
  getPhoneStatus,
  sendPhoneCode,
  verifyPhoneCode,
} from "./handlers/phoneVerification.ts";
import {
  handleLookupMailbox,
  handleLookupUser,
  handleSupportPrompt,
} from "./handlers/supportBot.ts";
import {
  createWebhook,
  deleteWebhook,
  listWebhooks,
} from "./handlers/webhooks.ts";
import { printLocalMockBanner, seedLocalMockState } from "./localMock.ts";
import { sanitizeAttachmentFilename } from "./security.ts";
import {
  captureOrgEvent,
  safeErrorCode,
  trackBackgroundTask,
} from "./services/posthog.ts";
import { readMockAttachment } from "./services/storage.ts";
import type { ApiError } from "./types.ts";

type AuthType =
  | "accountApiKey"
  | "apiKeyOrUserToken"
  | "optionalApiKeyOrUserToken"
  | "orgApiKeyOrUserToken"
  | "userToken"
  | "userTokenOptionalOrg"
  | "none";

type RouteHandler = (
  req: Request,
  params: Record<string, string>,
  orgId: string,
  accountId?: string,
  scope?: ApiKeyScope,
) => Promise<Response>;

type Route = {
  readonly method: string;
  readonly path: string;
  readonly pattern: URLPattern;
  readonly handler: RouteHandler;
  readonly authType: AuthType;
};

const isTrackedApiPath = (pathPattern: string): boolean =>
  pathPattern.startsWith("/v1/") || pathPattern === "/mcp";

const extractNestedErrorCode = (error: unknown): string | undefined =>
  error && typeof error === "object" && "code" in error
    ? safeErrorCode(
      typeof error.code === "number" ? String(error.code) : error.code,
    )
    : safeErrorCode(error);

const extractResponseErrorCode = (parsed: unknown): string | undefined => {
  if (!parsed || typeof parsed !== "object") return undefined;
  const fromCode = "code" in parsed ? safeErrorCode(parsed.code) : undefined;
  return fromCode ??
    ("error" in parsed ? extractNestedErrorCode(parsed.error) : undefined);
};

const captureApiRequestError = (
  orgId: string,
  scope: ApiKeyScope,
  method: string,
  pathPattern: string,
  status: number,
  errorCode?: string,
): void => {
  if (!orgId || !isTrackedApiPath(pathPattern) || status < 400) return;
  captureOrgEvent(orgId, "api_request_error", {
    org_id: orgId,
    scope,
    method,
    path_pattern: pathPattern,
    status,
    ...(errorCode ? { error_code: errorCode } : {}),
  });
};

const trackApiResponseError = (
  orgId: string,
  scope: ApiKeyScope,
  method: string,
  pathPattern: string,
  response: Response,
): void => {
  if (!orgId || !isTrackedApiPath(pathPattern) || response.status < 400) return;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    captureApiRequestError(orgId, scope, method, pathPattern, response.status);
    return;
  }
  const cloned = response.clone();
  trackBackgroundTask(
    cloned.json()
      .then((parsed) =>
        captureApiRequestError(
          orgId,
          scope,
          method,
          pathPattern,
          response.status,
          extractResponseErrorCode(parsed),
        )
      )
      .catch(() =>
        captureApiRequestError(
          orgId,
          scope,
          method,
          pathPattern,
          response.status,
        )
      ),
  );
};

const hashApiKey = async (key: string): Promise<string> => {
  const data = new TextEncoder().encode(key);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const authenticateApiKey = async (
  req: Request,
  pathPattern: string,
): Promise<
  { orgId: string; accountId: string | null; scope: ApiKeyScope } | null
> => {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;

  const apiKey = authHeader.slice(7);
  if (!apiKey.startsWith("am_")) return null;
  const keyHash = await hashApiKey(apiKey);

  const { apiKeys } = await db.query({
    apiKeys: {
      $: { where: { keyHash } },
      organization: {},
      account: {},
    },
  });

  const apiKeyRecord = apiKeys[0];
  if (!apiKeyRecord?.organization) return null;

  const orgId = apiKeyRecord.organization.id;
  const accountId = apiKeyRecord.account?.id ?? null;
  const scope = normalizeApiKeyScope(apiKeyRecord.scope);

  trackBackgroundTask(
    db.transact([
      db.tx.apiKeys[apiKeyRecord.id]!.update({ lastUsedAt: Date.now() }),
    ]),
  );

  if (!apiKeyRecord.lastUsedAt) {
    captureOrgEvent(orgId, "api_key_first_used", {
      org_id: orgId,
      scope,
      key_type: accountId ? "account" : "org",
      method: req.method,
      path_pattern: pathPattern,
    });
  }

  return { orgId, accountId, scope };
};

const authenticateUserToken = async (
  req: Request,
): Promise<string | null> => {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;

  const token = authHeader.slice(7);
  if (token.startsWith("am_")) return null;

  try {
    const user = await db.auth.verifyToken(token);
    if (!user?.id) return null;

    const orgId = req.headers.get("x-org-id");
    if (!orgId) return null;

    const { organizations } = await db.query({
      organizations: {
        $: { where: { id: orgId, "members.id": user.id } },
      },
    });

    return organizations.length > 0 ? orgId : null;
  } catch {
    return null;
  }
};

const route = (
  method: string,
  path: string,
  handler: RouteHandler,
  authType: AuthType = "accountApiKey",
): Route => ({
  method,
  path,
  pattern: new URLPattern({ pathname: path }),
  handler,
  authType,
});

const routes: readonly Route[] = [
  // Organization-level account management (rejects account-scoped API keys)
  route("POST", "/v1/accounts", createAccount, "orgApiKeyOrUserToken"),
  route("GET", "/v1/accounts", listAccounts, "orgApiKeyOrUserToken"),
  route(
    "PATCH",
    "/v1/accounts",
    updateAccountsOutboundScan,
    "orgApiKeyOrUserToken",
  ),
  route(
    "GET",
    "/v1/accounts/usage",
    getAccountsUsage,
    "orgApiKeyOrUserToken",
  ),
  route("GET", "/v1/accounts/:accountId", getAccount, "apiKeyOrUserToken"),
  route(
    "DELETE",
    "/v1/accounts/:accountId",
    deleteAccount,
    "orgApiKeyOrUserToken",
  ),

  // Custom Domains (org-level only)
  route("POST", "/v1/domains", createDomain, "orgApiKeyOrUserToken"),
  route("GET", "/v1/domains", listDomains, "orgApiKeyOrUserToken"),
  route("GET", "/v1/domains/:domainId", getDomain, "orgApiKeyOrUserToken"),
  route(
    "POST",
    "/v1/domains/:domainId/verify",
    verifyDomain,
    "orgApiKeyOrUserToken",
  ),
  route(
    "DELETE",
    "/v1/domains/:domainId",
    deleteDomain,
    "orgApiKeyOrUserToken",
  ),

  // Messages
  route(
    "POST",
    "/v1/accounts/:accountId/messages",
    sendMessage,
    "apiKeyOrUserToken",
  ),
  route(
    "GET",
    "/v1/accounts/:accountId/messages",
    listMessages,
    "apiKeyOrUserToken",
  ),
  route(
    "GET",
    "/v1/accounts/:accountId/messages/:messageId",
    getMessage,
    "apiKeyOrUserToken",
  ),

  // Attachments
  route(
    "GET",
    "/v1/accounts/:accountId/messages/:messageId/attachments/:attachmentId",
    getAttachmentUrl,
    "apiKeyOrUserToken",
  ),

  // Webhooks
  route(
    "POST",
    "/v1/accounts/:accountId/webhooks",
    createWebhook,
    "apiKeyOrUserToken",
  ),
  route(
    "GET",
    "/v1/accounts/:accountId/webhooks",
    listWebhooks,
    "apiKeyOrUserToken",
  ),
  route(
    "DELETE",
    "/v1/accounts/:accountId/webhooks/:webhookId",
    deleteWebhook,
    "apiKeyOrUserToken",
  ),

  // Account-scoped shortcuts (strictly require an account-scoped API key)
  route("GET", "/v1/account", getAccount, "accountApiKey"),
  route("DELETE", "/v1/account", deleteAccount, "accountApiKey"),
  route("POST", "/v1/messages", sendMessage, "accountApiKey"),
  route("GET", "/v1/messages", listMessages, "accountApiKey"),
  route("GET", "/v1/messages/:messageId", getMessage, "accountApiKey"),
  route(
    "GET",
    "/v1/messages/:messageId/attachments/:attachmentId",
    getAttachmentUrl,
    "accountApiKey",
  ),
  route("POST", "/v1/webhooks", createWebhook, "accountApiKey"),
  route("GET", "/v1/webhooks", listWebhooks, "accountApiKey"),
  route("DELETE", "/v1/webhooks/:webhookId", deleteWebhook, "accountApiKey"),

  // Billing (org-level only)
  route(
    "POST",
    "/v1/billing/checkout",
    createCheckout,
    "orgApiKeyOrUserToken",
  ),
  route("POST", "/v1/billing/sync", syncCheckout, "orgApiKeyOrUserToken"),
  route(
    "POST",
    "/v1/billing/onboarding-checkout",
    createOnboardingCheckout,
    "userTokenOptionalOrg",
  ),
  route(
    "POST",
    "/v1/billing/onboarding-sync",
    syncOnboardingCheckout,
    "userTokenOptionalOrg",
  ),
  route(
    "GET",
    "/v1/billing/balance",
    getBillingBalance,
    "orgApiKeyOrUserToken",
  ),

  // API Keys (user-token auth — from dashboard)
  route("POST", "/v1/api-keys", createApiKey, "userToken"),
  route("GET", "/v1/api-keys", listApiKeys, "userToken"),
  route("DELETE", "/v1/api-keys/:apiKeyId", deleteApiKey, "userToken"),

  // Account API Keys (org-level only so account-scoped keys cannot mint new keys)
  route(
    "POST",
    "/v1/accounts/:accountId/api-keys",
    createAccountApiKey,
    "orgApiKeyOrUserToken",
  ),

  // Phone Verification
  route("POST", "/v1/phone/send-code", sendPhoneCode, "userTokenOptionalOrg"),
  route(
    "POST",
    "/v1/phone/verify-code",
    verifyPhoneCode,
    "userTokenOptionalOrg",
  ),
  route("GET", "/v1/phone/status", getPhoneStatus, "userTokenOptionalOrg"),

  // Organizations
  route(
    "POST",
    "/v1/organizations",
    createOrganization,
    "userTokenOptionalOrg",
  ),
  route("GET", "/v1/organizations", listOrganizations, "userTokenOptionalOrg"),
  route("PATCH", "/v1/organizations", renameOrganization, "userToken"),

  // Members
  route("POST", "/v1/members", inviteMember, "userToken"),
  route("GET", "/v1/members", listMembers, "userToken"),
  route("DELETE", "/v1/members/:memberId", removeMember, "userToken"),

  // Inbound (verified via Svix / ForwardEmail webhook signature)
  route("POST", "/inbound", handleInbound, "none"),

  // Stripe Webhook
  route("POST", "/stripe-webhook", handleStripeWebhook, "none"),
  route("POST", "/v1/billing/stripe-webhook", handleStripeWebhook, "none"),

  // Support Bot (verified via HMAC signature with SUPPORT_BOT_SECRET)
  route("GET", "/v1/support/prompt", handleSupportPrompt, "none"),
  route("POST", "/v1/support/prompt", handleSupportPrompt, "none"),
  route("POST", "/v1/support/tools/lookup-user", handleLookupUser, "none"),
  route(
    "POST",
    "/v1/support/tools/lookup-mailbox",
    handleLookupMailbox,
    "none",
  ),

  // MCP (Streamable HTTP JSON-RPC 2.0)
  route("GET", "/mcp", handleMcpInfo, "none"),
  route("POST", "/mcp", handleMcp, "optionalApiKeyOrUserToken"),
  route("DELETE", "/mcp", handleMcpDelete, "none"),

  // AI Catalog & MCP Server Card discovery
  route("GET", "/.well-known/ai-catalog.json", handleAiCatalog, "none"),
  route("HEAD", "/.well-known/ai-catalog.json", handleAiCatalog, "none"),
  route(
    "GET",
    "/.well-known/mcp/server-card.json",
    handleMcpServerCard,
    "none",
  ),
  route(
    "HEAD",
    "/.well-known/mcp/server-card.json",
    handleMcpServerCard,
    "none",
  ),
  route("GET", "/mcp/server-card", handleMcpServerCard, "none"),
  route("HEAD", "/mcp/server-card", handleMcpServerCard, "none"),

  // Local mock attachment download (active only when AGENTMAIL_MOCK=1 or DENO_ENV=test)
  route(
    "GET",
    "/v1/mock/attachments/:storageKey",
    (req, params) => {
      if (!isMockMode() && Deno.env.get("DENO_ENV") !== "test") {
        return Promise.resolve(
          Response.json({ error: "Not found", code: "NOT_FOUND" }, {
            status: 404,
          }),
        );
      }
      const key = decodeURIComponent(params.storageKey ?? "");
      const entry = readMockAttachment(key);
      if (!entry) {
        return Promise.resolve(
          Response.json({ error: "Attachment not found", code: "NOT_FOUND" }, {
            status: 404,
          }),
        );
      }
      const filename = sanitizeAttachmentFilename(
        new URL(req.url).searchParams.get("filename") ?? "attachment",
      );
      return Promise.resolve(
        new Response(new Uint8Array(entry.data), {
          headers: {
            "Content-Type": entry.contentType,
            "Content-Disposition": `attachment; filename="${filename}"`,
          },
        }),
      );
    },
    "none",
  ),

  // Health
  route(
    "GET",
    "/health",
    () => Promise.resolve(Response.json({ status: "ok" })),
    "none",
  ),
];

export const baseSecurityHeaders: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

const defaultInstantConnectSources = [
  "https://api.instantdb.com",
  "wss://api.instantdb.com",
] as const;

const parseOriginSources = (rawUri: string): readonly string[] => {
  const trimmed = rawUri.trim();
  if (!trimmed) return [];
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:") {
      const wsProtocol = url.protocol === "http:" ? "ws:" : "wss:";
      return [url.origin, `${wsProtocol}//${url.host}`];
    }
    if (url.protocol === "ws:" || url.protocol === "wss:") {
      return [`${url.protocol}//${url.host}`];
    }
    return [];
  } catch {
    return [];
  }
};

export const buildHtmlContentSecurityPolicy = (
  instantApiUri?: string,
  instantWsUri?: string,
): string => {
  const connectSources = Array.from(
    new Set([
      "'self'",
      "https://api.theagentmail.net",
      ...defaultInstantConnectSources,
      ...parseOriginSources(
        instantApiUri ?? Deno.env.get("INSTANT_API_URI") ?? "",
      ),
      ...parseOriginSources(
        instantWsUri ?? Deno.env.get("INSTANT_WS_URI") ?? "",
      ),
      "https://us.i.posthog.com",
      "https://us-assets.i.posthog.com",
    ]),
  ).join(" ");

  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://us-assets.i.posthog.com",
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
    // Allow https/http images at the parent level so opting into "Load remote images"
    // inside srcdoc email iframes is not blocked by inherited parent CSP; the iframe
    // itself enforces img-src 'none' by default.
    "img-src 'self' data: https: http:",
    "font-src 'self' data:",
    `connect-src ${connectSources}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
};

const prodDashboardOrigins = new Set([
  "https://theagentmail.net",
  "https://www.theagentmail.net",
]);

const devDashboardOrigins = new Set([
  "http://localhost:3000",
  "http://localhost:8000",
]);

const isAllowedDashboardOrigin = (origin: string): boolean => {
  if (prodDashboardOrigins.has(origin)) return true;
  const env = Deno.env.get("DENO_ENV");
  return (env === "development" || env === "test") &&
    devDashboardOrigins.has(origin);
};

const buildCorsHeaders = (
  req: Request,
  isDashboardRoute: boolean,
): Record<string, string> => {
  const origin = req.headers.get("origin") ?? "";
  const allowOrigin = isDashboardRoute
    ? (isAllowedDashboardOrigin(origin) ? origin : "https://theagentmail.net")
    : "*";
  return {
    ...baseSecurityHeaders,
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Org-Id, Mcp-Session-Id, MCP-Protocol-Version, If-None-Match",
    "Access-Control-Expose-Headers": "Mcp-Session-Id, ETag",
    ...(isDashboardRoute ? { Vary: "Origin" } : {}),
  };
};

const jsonError = (
  req: Request,
  status: number,
  error: string,
  code: string,
  isDashboardRoute = false,
): Response =>
  Response.json({ error, code } satisfies ApiError, {
    status,
    headers: buildCorsHeaders(req, isDashboardRoute),
  });

const matchRoute = (
  req: Request,
): { route: Route; params: Record<string, string> } | null => {
  const method = req.method;
  for (const r of routes) {
    if (r.method !== method) continue;
    const match = r.pattern.exec(req.url);
    if (match) {
      return {
        route: r,
        params: (match.pathname.groups ?? {}) as Record<string, string>,
      };
    }
  }
  return null;
};

const resolveAuth = async (
  req: Request,
  authType: AuthType,
  pathPattern: string,
): Promise<{
  orgId: string | null;
  accountId: string | null;
  scope: ApiKeyScope;
  error: Response | null;
}> => {
  if (authType === "none") {
    return { orgId: "", accountId: null, scope: "read_write", error: null };
  }

  if (authType === "accountApiKey") {
    const result = await authenticateApiKey(req, pathPattern);
    if (!result) {
      return {
        orgId: null,
        accountId: null,
        scope: "read_write",
        error: jsonError(
          req,
          401,
          "Invalid or missing API key",
          "UNAUTHORIZED",
        ),
      };
    }
    if (!result.accountId) {
      captureApiRequestError(
        result.orgId,
        result.scope,
        req.method,
        pathPattern,
        403,
        "FORBIDDEN",
      );
      return {
        orgId: null,
        accountId: null,
        scope: "read_write",
        error: jsonError(
          req,
          403,
          "Shortcut routes require an account-scoped API key; use /v1/accounts/:accountId/... with org-scoped keys",
          "FORBIDDEN",
        ),
      };
    }
    return {
      orgId: result.orgId,
      accountId: result.accountId,
      scope: result.scope,
      error: null,
    };
  }

  if (authType === "orgApiKeyOrUserToken") {
    const apiKeyResult = await authenticateApiKey(req, pathPattern);
    if (apiKeyResult) {
      if (apiKeyResult.accountId !== null) {
        captureApiRequestError(
          apiKeyResult.orgId,
          apiKeyResult.scope,
          req.method,
          pathPattern,
          403,
          "FORBIDDEN",
        );
        return {
          orgId: null,
          accountId: null,
          scope: "read_write",
          error: jsonError(
            req,
            403,
            "Account-scoped API keys cannot perform organization-level operations",
            "FORBIDDEN",
          ),
        };
      }
      return {
        orgId: apiKeyResult.orgId,
        accountId: null,
        scope: apiKeyResult.scope,
        error: null,
      };
    }
    const orgId = await authenticateUserToken(req);
    return orgId
      ? { orgId, accountId: null, scope: "read_write", error: null }
      : {
        orgId: null,
        accountId: null,
        scope: "read_write",
        error: jsonError(
          req,
          401,
          "Invalid or missing credentials",
          "UNAUTHORIZED",
        ),
      };
  }

  if (authType === "optionalApiKeyOrUserToken") {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) {
      return { orgId: "", accountId: null, scope: "read_write", error: null };
    }
    const apiKeyResult = await authenticateApiKey(req, pathPattern);
    if (apiKeyResult) {
      return {
        orgId: apiKeyResult.orgId,
        accountId: apiKeyResult.accountId,
        scope: apiKeyResult.scope,
        error: null,
      };
    }
    const orgId = await authenticateUserToken(req);
    return orgId
      ? { orgId, accountId: null, scope: "read_write", error: null }
      : {
        orgId: null,
        accountId: null,
        scope: "read_write",
        error: jsonError(
          req,
          401,
          "Invalid or missing credentials",
          "UNAUTHORIZED",
        ),
      };
  }

  if (authType === "apiKeyOrUserToken") {
    const apiKeyResult = await authenticateApiKey(req, pathPattern);
    if (apiKeyResult) {
      return {
        orgId: apiKeyResult.orgId,
        accountId: apiKeyResult.accountId,
        scope: apiKeyResult.scope,
        error: null,
      };
    }
    const orgId = await authenticateUserToken(req);
    return orgId
      ? { orgId, accountId: null, scope: "read_write", error: null }
      : {
        orgId: null,
        accountId: null,
        scope: "read_write",
        error: jsonError(
          req,
          401,
          "Invalid or missing credentials",
          "UNAUTHORIZED",
        ),
      };
  }

  if (authType === "userToken") {
    const orgId = await authenticateUserToken(req);
    return orgId
      ? { orgId, accountId: null, scope: "read_write", error: null }
      : {
        orgId: null,
        accountId: null,
        scope: "read_write",
        error: jsonError(
          req,
          401,
          "Invalid or missing user token",
          "UNAUTHORIZED",
          true,
        ),
      };
  }

  // userTokenOptionalOrg
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return {
      orgId: null,
      accountId: null,
      scope: "read_write",
      error: jsonError(req, 401, "Missing authorization", "UNAUTHORIZED", true),
    };
  }
  const token = authHeader.slice(7);
  try {
    const user = await db.auth.verifyToken(token);
    if (!user?.id) throw new Error("No user");
    const { organizations } = await db.query({
      organizations: { $: { where: { "members.id": user.id } } },
    });
    return {
      orgId: organizations[0]?.id ?? "",
      accountId: null,
      scope: "read_write",
      error: null,
    };
  } catch {
    return {
      orgId: null,
      accountId: null,
      scope: "read_write",
      error: jsonError(req, 401, "Invalid user token", "UNAUTHORIZED", true),
    };
  }
};

const handleRequest = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    const origin = req.headers.get("origin") ?? "";
    const isDashOrigin = isAllowedDashboardOrigin(origin);
    return new Response(null, {
      status: 204,
      headers: buildCorsHeaders(req, isDashOrigin),
    });
  }

  const matched = matchRoute(req);
  if (!matched) {
    return jsonError(req, 404, "Not found", "NOT_FOUND");
  }

  const { route: matchedRoute, params } = matched;
  const isDashboardRoute = matchedRoute.authType === "userToken" ||
    matchedRoute.authType === "userTokenOptionalOrg";

  const { orgId, accountId, scope, error: authError } = await resolveAuth(
    req,
    matchedRoute.authType,
    matchedRoute.path,
  );
  if (authError) return authError;

  const pathname = new URL(req.url).pathname;
  if (scope === "read" && req.method !== "GET" && pathname !== "/mcp") {
    captureApiRequestError(
      orgId!,
      scope,
      req.method,
      matchedRoute.path,
      403,
      "FORBIDDEN",
    );
    return jsonError(
      req,
      403,
      "Read-only API key cannot perform write operations",
      "FORBIDDEN",
    );
  }

  if (accountId) {
    const routeAccountId = params.accountId;
    if (routeAccountId && routeAccountId !== accountId) {
      captureApiRequestError(
        orgId!,
        scope,
        req.method,
        matchedRoute.path,
        403,
        "FORBIDDEN",
      );
      return jsonError(
        req,
        403,
        "Account-scoped token cannot access other accounts",
        "FORBIDDEN",
      );
    }
    if (!routeAccountId) {
      params.accountId = accountId;
    }
  }

  try {
    const response = await matchedRoute.handler(
      req,
      params,
      orgId!,
      accountId ?? undefined,
      scope,
    );
    trackApiResponseError(
      orgId!,
      scope,
      req.method,
      matchedRoute.path,
      response,
    );
    for (
      const [key, value] of Object.entries(
        buildCorsHeaders(req, isDashboardRoute),
      )
    ) {
      response.headers.set(key, value);
    }
    return response;
  } catch (err: unknown) {
    if (
      err &&
      typeof err === "object" &&
      "status" in err &&
      "error" in err &&
      "code" in err
    ) {
      const e = err as { status: number; error: string; code: string };
      captureApiRequestError(
        orgId!,
        scope,
        req.method,
        matchedRoute.path,
        e.status,
        safeErrorCode(e.code),
      );
      return jsonError(req, e.status, e.error, e.code, isDashboardRoute);
    }
    console.error("Unhandled error:", err);
    captureApiRequestError(
      orgId!,
      scope,
      req.method,
      matchedRoute.path,
      500,
      "INTERNAL_ERROR",
    );
    return jsonError(
      req,
      500,
      "Internal server error",
      "INTERNAL_ERROR",
      isDashboardRoute,
    );
  }
};

const distDir = import.meta.url
  ? resolve(new URL("../web/dist", import.meta.url).pathname)
  : "/web/dist";

const contentTypeByExt: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

const getContentType = (path: string): string => {
  const ext = path.slice(path.lastIndexOf("."));
  return contentTypeByExt[ext] ?? "application/octet-stream";
};

const resolveSafeDistPath = (relativePath: string): string | null => {
  const candidate = resolve(distDir, `.${relativePath}`);
  return candidate === distDir || candidate.startsWith(`${distDir}/`)
    ? candidate
    : null;
};

const serveStaticFile = async (
  filePath: string,
  status: number,
): Promise<Response | null> => {
  try {
    const data = await Deno.readFile(filePath);
    const isAsset = filePath.includes("/assets/");
    const contentType = getContentType(filePath);
    return new Response(data, {
      status,
      headers: {
        ...baseSecurityHeaders,
        ...(contentType.toLowerCase().startsWith("text/html")
          ? { "Content-Security-Policy": buildHtmlContentSecurityPolicy() }
          : {}),
        "content-type": contentType,
        ...(isAsset
          ? { "cache-control": "public, max-age=31536000, immutable" }
          : { "cache-control": "no-cache" }),
      },
    });
  } catch {
    return null;
  }
};

const handleStatic = async (req: Request): Promise<Response | null> => {
  const url = new URL(req.url);
  const decoded = (() => {
    try {
      return decodeURIComponent(url.pathname);
    } catch {
      return null;
    }
  })();
  if (!decoded || decoded.includes("\0")) return null;

  const normalized = decoded.length > 1 && decoded.endsWith("/")
    ? decoded.slice(0, -1)
    : decoded;

  const exactPath = resolveSafeDistPath(normalized);
  if (exactPath) {
    const fileResponse = await serveStaticFile(exactPath, 200);
    if (fileResponse) return fileResponse;
  }

  const indexCandidate = resolveSafeDistPath(`${normalized}/index.html`);
  if (indexCandidate) {
    const prerenderResponse = await serveStaticFile(indexCandidate, 200);
    if (prerenderResponse) return prerenderResponse;
  }

  return serveStaticFile(`${distDir}/404.html`, 404);
};

export const isApiPath = (pathname: string): boolean =>
  pathname.startsWith("/v1/") ||
  pathname === "/mcp" ||
  pathname === "/inbound" ||
  pathname === "/stripe-webhook" ||
  pathname === "/health";

export const handler = async (req: Request): Promise<Response> => {
  const response = await handleRequest(req);
  if (response.status === 404) {
    const url = new URL(req.url);
    if (
      !isApiPath(url.pathname) &&
      (req.method === "GET" || req.method === "HEAD")
    ) {
      const staticResponse = await handleStatic(req);
      if (staticResponse) return staticResponse;
    }
  }
  return response;
};

export { handleRequest };

if (import.meta.main) {
  const port = Number(Deno.env.get("PORT") ?? 8000);
  if (isMockMode()) {
    const seed = await seedLocalMockState();
    printLocalMockBanner(seed, port);
  }
  Deno.serve({ port }, handler);
}
