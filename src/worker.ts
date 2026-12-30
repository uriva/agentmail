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

const canonicalHost = "theagentmail.net";

const apiHostStaticPaths = new Set([
  "/robots.txt",
  "/openapi.json",
  "/llms.txt",
  "/sitemap.xml",
]);

const apiHostStaticPrefixes: readonly string[] = [
  "/.well-known/",
  "/assets/",
  "/mcp/",
];

const staticAssetExtPattern =
  /\.(js|mjs|css|svg|png|jpe?g|gif|ico|json|txt|xml|webp|woff2?|ttf|otf|map|md|webmanifest)$/i;

const isApiHostNonHtmlPath = (pathname: string): boolean =>
  isApiPath(pathname) ||
  apiHostStaticPaths.has(pathname) ||
  apiHostStaticPrefixes.some((prefix) => pathname.startsWith(prefix)) ||
  staticAssetExtPattern.test(pathname);

export const canonicalHostRedirectUrl = (url: URL): string | null =>
  !isApiPath(url.pathname) &&
    (url.hostname === "www.theagentmail.net" ||
      (url.hostname === "api.theagentmail.net" &&
        !isApiHostNonHtmlPath(url.pathname)))
    ? `https://${canonicalHost}${url.pathname}${url.search}`
    : null;

const buildCanonicalRedirectResponse = (location: string): Response =>
  new Response(null, {
    status: 301,
    headers: {
      ...baseSecurityHeaders,
      Location: location,
      "Cache-Control": "public, max-age=3600",
    },
  });

const handleStaticAsset = async (
  req: Request,
  // deno-lint-ignore no-explicit-any
  env: Record<string, any>,
): Promise<Response | null> => {
  const url = new URL(req.url);
  if (
    isApiPath(url.pathname) ||
    (req.method !== "GET" && req.method !== "HEAD")
  ) {
    return null;
  }
  const redirectUrl = canonicalHostRedirectUrl(url);
  if (redirectUrl) return buildCanonicalRedirectResponse(redirectUrl);
  if (!env.ASSETS) return null;
  const assetRes = await env.ASSETS.fetch(req);
  return attachSecurityHeaders(
    assetRes,
    url.hostname === "api.theagentmail.net" ||
      isNoIndexAssetPath(url.pathname),
  );
};

export default {
  // deno-lint-ignore no-explicit-any
  async fetch(req: Request, env: Record<string, any>, ctx: any) {
    syncEnv(env);
    const response = await handleRequest(req);
    ctx?.waitUntil?.(waitBackgroundTasks());
    return response.status === 404
      ? (await handleStaticAsset(req, env)) ?? response
      : response;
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
