import {
  baseSecurityHeaders,
  buildHtmlContentSecurityPolicy,
  handleRequest,
  isApiPath,
} from "./main.ts";
import { setSecurityGuardNamespace } from "./security.ts";
import { SecurityGuardDO } from "./securityDO.ts";
import { runBillingRenewalCheck } from "./services/billingCron.ts";
import { syncGmailInboxes } from "./services/gmailSync.ts";
import { waitBackgroundTasks } from "./services/posthog.ts";

export { SecurityGuardDO };

// deno-lint-ignore no-explicit-any
const syncEnv = (env: Record<string, any>) => {
  // deno-lint-ignore no-explicit-any
  const g = globalThis as any;
  g.__cf_in_handler = true;
  g.process ??= { env: {} };
  g.process.env ??= {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string") {
      g.process.env[k] = v;
    }
  }
  setSecurityGuardNamespace(env.SECURITY_GUARD_DO);
};

export const attachSecurityHeaders = (
  res: Response,
  noIndex: boolean,
): Response => {
  const headers = new Headers(res.headers);
  Object.entries(baseSecurityHeaders).forEach(([k, v]) => headers.set(k, v));
  if (headers.get("content-type")?.toLowerCase().startsWith("text/html")) {
    headers.set("Content-Security-Policy", buildHtmlContentSecurityPolicy());
  }
  if (noIndex) {
    headers.set("X-Robots-Tag", "noindex, follow");
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
};

const noIndexAssetPaths = new Set([
  "/login",
  "/signup",
  "/sign-up",
  "/register",
  "/auth/signup",
  "/app",
]);

export const isNoIndexAssetPath = (pathname: string): boolean => {
  const normalized = pathname.length > 1
    ? pathname.replace(/\/+$/, "")
    : pathname;
  return noIndexAssetPaths.has(normalized);
};

export default {
  // deno-lint-ignore no-explicit-any
  async fetch(req: Request, env: Record<string, any>, ctx: any) {
    syncEnv(env);
    const response = await handleRequest(req);
    ctx?.waitUntil?.(waitBackgroundTasks());
    if (response.status === 404) {
      const url = new URL(req.url);
      if (
        !isApiPath(url.pathname) &&
        (req.method === "GET" || req.method === "HEAD") &&
        env.ASSETS
      ) {
        const assetRes = await env.ASSETS.fetch(req);
        return attachSecurityHeaders(
          assetRes,
          url.hostname === "api.theagentmail.net" ||
            isNoIndexAssetPath(url.pathname),
        );
      }
    }
    return response;
  },
  // deno-lint-ignore no-explicit-any
  async scheduled(controller: any, env: Record<string, any>, ctx: any) {
    syncEnv(env);
    const run = controller?.cron === "*/2 * * * *"
      ? syncGmailInboxes()
      : Promise.all([runBillingRenewalCheck(), syncGmailInboxes()]);
    const p = run.finally(() => waitBackgroundTasks());
    ctx?.waitUntil?.(p);
    await p;
  },
};
