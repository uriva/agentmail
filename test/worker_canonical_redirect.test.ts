import { assertEquals } from "@std/assert";
import { baseSecurityHeaders } from "../src/main.ts";
import worker, { canonicalHostRedirectUrl } from "../src/worker.ts";

Deno.env.set("DENO_ENV", "test");

const makeMockEnv = () => {
  const fetchedUrls: string[] = [];
  const env = {
    ASSETS: {
      fetch: (req: Request): Promise<Response> => {
        fetchedUrls.push(req.url);
        return Promise.resolve(
          new Response("ok", {
            status: 200,
            headers: { "content-type": "text/plain; charset=utf-8" },
          }),
        );
      },
    },
  };
  return { env, fetchedUrls };
};

const noopCtx = { waitUntil: (_p: Promise<unknown>) => {} };

Deno.test("canonicalHostRedirectUrl redirects marketing HTML routes on api and www hosts", () => {
  const cases: readonly (readonly [string, string])[] = [
    ["https://api.theagentmail.net/", "https://theagentmail.net/"],
    ["https://api.theagentmail.net/terms", "https://theagentmail.net/terms"],
    [
      "https://api.theagentmail.net/pricing?ref=chatgpt",
      "https://theagentmail.net/pricing?ref=chatgpt",
    ],
    ["https://api.theagentmail.net/docs", "https://theagentmail.net/docs"],
    ["https://www.theagentmail.net/", "https://theagentmail.net/"],
    ["https://www.theagentmail.net/docs", "https://theagentmail.net/docs"],
    [
      "https://www.theagentmail.net/pricing?utm_source=test",
      "https://theagentmail.net/pricing?utm_source=test",
    ],
  ];

  cases.forEach(([input, expected]) =>
    assertEquals(
      canonicalHostRedirectUrl(new URL(input)),
      expected,
      `Expected ${input} to redirect to ${expected}`,
    )
  );
});

Deno.test("canonicalHostRedirectUrl never redirects API, machine-discovery, static asset, or canonical host URLs", () => {
  const nonRedirectUrls: readonly string[] = [
    "https://api.theagentmail.net/v1/messages",
    "https://api.theagentmail.net/v1/accounts",
    "https://api.theagentmail.net/mcp",
    "https://api.theagentmail.net/mcp/server-card",
    "https://api.theagentmail.net/health",
    "https://api.theagentmail.net/inbound",
    "https://api.theagentmail.net/stripe-webhook",
    "https://api.theagentmail.net/.well-known/ai-catalog.json",
    "https://api.theagentmail.net/.well-known/mcp/server-card.json",
    "https://api.theagentmail.net/.well-known/mcp-registry-auth",
    "https://api.theagentmail.net/.well-known/skills/theagentmail/SKILL.md",
    "https://api.theagentmail.net/openapi.json",
    "https://api.theagentmail.net/robots.txt",
    "https://api.theagentmail.net/llms.txt",
    "https://api.theagentmail.net/sitemap.xml",
    "https://api.theagentmail.net/assets/index.js",
    "https://api.theagentmail.net/assets/app.css",
    "https://api.theagentmail.net/icon.png",
    "https://api.theagentmail.net/favicon.ico",
    "https://www.theagentmail.net/v1/messages",
    "https://www.theagentmail.net/mcp",
    "https://theagentmail.net/",
    "https://theagentmail.net/terms",
    "https://theagentmail.net/pricing?ref=chatgpt",
  ];

  nonRedirectUrls.forEach((input) =>
    assertEquals(
      canonicalHostRedirectUrl(new URL(input)),
      null,
      `Expected ${input} not to redirect`,
    )
  );
});

Deno.test("worker.fetch returns 301 with headers for api/www marketing GET and HEAD without calling ASSETS", async () => {
  const { env, fetchedUrls } = makeMockEnv();
  const redirectCases: readonly (readonly [string, string, string])[] = [
    ["GET", "https://api.theagentmail.net/", "https://theagentmail.net/"],
    [
      "HEAD",
      "https://api.theagentmail.net/terms",
      "https://theagentmail.net/terms",
    ],
    [
      "GET",
      "https://api.theagentmail.net/pricing?ref=chatgpt",
      "https://theagentmail.net/pricing?ref=chatgpt",
    ],
    [
      "GET",
      "https://www.theagentmail.net/docs",
      "https://theagentmail.net/docs",
    ],
  ];

  await Promise.all(
    redirectCases.map(async ([method, input, expectedLocation]) => {
      const res = await worker.fetch(
        new Request(input, { method }),
        env,
        noopCtx,
      );
      assertEquals(res.status, 301, `${method} ${input} should return 301`);
      assertEquals(res.headers.get("location"), expectedLocation);
      assertEquals(res.headers.get("cache-control"), "public, max-age=3600");
      Object.entries(baseSecurityHeaders).forEach(([header, value]) =>
        assertEquals(res.headers.get(header), value)
      );
    }),
  );

  assertEquals(fetchedUrls, []);
});

Deno.test("worker.fetch keeps API, MCP, webhooks, health, and non-GET requests unaffected on api host", async () => {
  const { env, fetchedUrls } = makeMockEnv();

  const healthRes = await worker.fetch(
    new Request("https://api.theagentmail.net/health"),
    env,
    noopCtx,
  );
  assertEquals(healthRes.status, 200);

  const mcpRes = await worker.fetch(
    new Request("https://api.theagentmail.net/mcp"),
    env,
    noopCtx,
  );
  assertEquals(mcpRes.status, 200);

  const messagesRes = await worker.fetch(
    new Request("https://api.theagentmail.net/v1/messages"),
    env,
    noopCtx,
  );
  assertEquals(messagesRes.status, 401);

  const unknownApiRes = await worker.fetch(
    new Request("https://api.theagentmail.net/v1/nonexistent"),
    env,
    noopCtx,
  );
  assertEquals(unknownApiRes.status, 404);

  const getInboundRes = await worker.fetch(
    new Request("https://api.theagentmail.net/inbound"),
    env,
    noopCtx,
  );
  assertEquals(getInboundRes.status, 404);

  const getStripeRes = await worker.fetch(
    new Request("https://api.theagentmail.net/stripe-webhook"),
    env,
    noopCtx,
  );
  assertEquals(getStripeRes.status, 404);

  const postRootRes = await worker.fetch(
    new Request("https://api.theagentmail.net/", { method: "POST" }),
    env,
    noopCtx,
  );
  assertEquals(postRootRes.status, 404);

  assertEquals(fetchedUrls, []);
});

Deno.test("worker.fetch serves dynamic discovery endpoints on api host without redirect or ASSETS", async () => {
  const { env, fetchedUrls } = makeMockEnv();

  const discoveryUrls: readonly string[] = [
    "https://api.theagentmail.net/.well-known/ai-catalog.json",
    "https://api.theagentmail.net/.well-known/mcp/server-card.json",
    "https://api.theagentmail.net/mcp/server-card",
  ];

  await Promise.all(
    discoveryUrls.map(async (input) => {
      const res = await worker.fetch(new Request(input), env, noopCtx);
      assertEquals(res.status, 200, `${input} should return 200 from handler`);
      assertEquals(res.headers.get("location"), null);
    }),
  );

  assertEquals(fetchedUrls, []);
});

Deno.test("worker.fetch serves static machine-discovery files on api host with X-Robots-Tag and serves canonical host normally", async () => {
  const { env, fetchedUrls } = makeMockEnv();

  const apiStaticUrls: readonly string[] = [
    "https://api.theagentmail.net/.well-known/mcp-registry-auth",
    "https://api.theagentmail.net/.well-known/skills/theagentmail/SKILL.md",
    "https://api.theagentmail.net/openapi.json",
    "https://api.theagentmail.net/robots.txt",
    "https://api.theagentmail.net/llms.txt",
    "https://api.theagentmail.net/assets/index.js",
  ];

  await Promise.all(
    apiStaticUrls.map(async (input) => {
      const res = await worker.fetch(new Request(input), env, noopCtx);
      assertEquals(res.status, 200, `${input} should be served from ASSETS`);
      assertEquals(res.headers.get("location"), null);
      assertEquals(res.headers.get("x-robots-tag"), "noindex, follow");
    }),
  );

  const canonicalRes = await worker.fetch(
    new Request("https://theagentmail.net/"),
    env,
    noopCtx,
  );
  assertEquals(canonicalRes.status, 200);
  assertEquals(canonicalRes.headers.get("location"), null);
  assertEquals(canonicalRes.headers.get("x-robots-tag"), null);

  assertEquals(fetchedUrls.length, apiStaticUrls.length + 1);
});
