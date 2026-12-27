import { assert, assertEquals } from "@std/assert";
import { handler } from "../src/main.ts";
import { attachSecurityHeaders } from "../src/worker.ts";

Deno.env.set("DENO_ENV", "test");

const readText = (relPath: string): Promise<string> =>
  Deno.readTextFile(new URL(`../${relPath}`, import.meta.url));

const exists = async (relPath: string): Promise<boolean> => {
  try {
    await Deno.stat(new URL(`../${relPath}`, import.meta.url));
    return true;
  } catch {
    return false;
  }
};

Deno.test("SEO & routing: wrangler uses 404-page and every SPA route is prerendered", async () => {
  const [wranglerRaw, viteConfig, webMain, prerenderTsx] = await Promise.all([
    readText("wrangler.jsonc"),
    readText("vite.config.ts"),
    readText("web/src/main.tsx"),
    readText("web/src/prerender.tsx"),
  ]);

  assert(
    wranglerRaw.includes('"not_found_handling": "404-page"'),
    "wrangler.jsonc must use not_found_handling: 404-page to avoid soft 404s",
  );

  const routePaths = Array.from(
    webMain.matchAll(/<Route\s+path="([^"]+)"/g),
    (m) => m[1]!,
  ).filter((p) => p !== "/");

  assert(routePaths.length > 0, "Expected frontend routes in web/src/main.tsx");

  routePaths.forEach((routePath) =>
    assert(
      viteConfig.includes(`"${routePath}"`),
      `vite.config.ts additionalPrerenderRoutes must include ${routePath}`,
    )
  );
  assert(
    viteConfig.includes('"/404"'),
    'vite.config.ts additionalPrerenderRoutes must include "/404"',
  );

  assert(
    webMain.includes('href="/"'),
    "NotFound page must link back to /",
  );

  const titles = Array.from(
    prerenderTsx.matchAll(/title:\s*\n?\s*"([^"]+)"/g),
    (m) => m[1]!,
  );
  assert(titles.length > 0, "Expected meta titles in prerender.tsx");
  titles.forEach((title) =>
    assert(
      title.length <= 70,
      `Meta title exceeds 70 chars (${title.length}): ${title}`,
    )
  );

  const descriptions = Array.from(
    prerenderTsx.matchAll(/description:\s*\n?\s*"([^"]+)"/g),
    (m) => m[1]!,
  );
  assert(descriptions.length > 0, "Expected meta descriptions in prerender.tsx");
  const homeDesc = descriptions[0]!;
  assert(
    homeDesc.length >= 140 && homeDesc.length <= 160,
    `Home meta description should be 140-160 chars, got ${homeDesc.length}`,
  );
  descriptions.forEach((desc) =>
    assert(
      desc.length <= 160,
      `Meta description exceeds 160 chars (${desc.length}): ${desc}`,
    )
  );
});

Deno.test("SEO & routing: unknown paths return HTTP 404 without breaking legitimate routes", async () => {
  assertEquals(
    (await handler(new Request("https://theagentmail.net/health"))).status,
    200,
  );
  assertEquals(
    (await handler(new Request("https://theagentmail.net/mcp"))).status,
    200,
  );
  assertEquals(
    (await handler(new Request("https://theagentmail.net/v1/does-not-exist")))
      .status,
    404,
  );

  const unknownRes = await handler(
    new Request("https://theagentmail.net/this-page-does-not-exist"),
  );
  assertEquals(unknownRes.status, 404);

  if (await exists("web/dist/404.html")) {
    const unknownHtml = await unknownRes.text();
    assert(unknownHtml.includes("Page not found"));
    assert(unknownHtml.includes('href="/"'));

    const validPaths = [
      "/",
      "/pricing",
      "/docs",
      "/compare",
      "/compare/agentmail-vs-resend",
      "/compare/agentmail-vs-mailosaur",
      "/guides/custom-domains",
      "/app",
      "/login",
      "/guides/mcp",
      "/guides/hermes-openclaw",
      "/guides/python",
      "/guides/e2e-email-testing",
      "/self-host",
      "/blog/shared-email-domain-for-ai-agents",
      "/privacy",
      "/terms",
      "/llms.txt",
    ];
    await Promise.all(
      validPaths.map(async (path) => {
        const res = await handler(
          new Request(`https://theagentmail.net${path}`),
        );
        assertEquals(res.status, 200, `Expected 200 for ${path}`);
      }),
    );
  }
});

Deno.test("SEO & routing: noindex headers and prerendered /login and /app metadata", async () => {
  assertEquals(
    attachSecurityHeaders(new Response("ok"), true).headers.get("X-Robots-Tag"),
    "noindex, follow",
  );
  assertEquals(
    attachSecurityHeaders(new Response("ok"), false).headers.get(
      "X-Robots-Tag",
    ),
    null,
  );

  if (
    await exists("web/dist/index.html") &&
    await exists("web/dist/login/index.html") &&
    await exists("web/dist/app/index.html")
  ) {
    const homeHtml = await readText("web/dist/index.html");
    const homeTitleMatch = homeHtml.match(/<title>([^<]+)<\/title>/);
    assert(homeTitleMatch, "Expected <title> in web/dist/index.html");
    const homeTitle = homeTitleMatch[1]!;

    await Promise.all(
      ["web/dist/login/index.html", "web/dist/app/index.html"].map(
        async (file) => {
          const html = await readText(file);
          assert(
            html.includes('content="noindex, follow"'),
            `${file} must include content="noindex, follow"`,
          );
          assert(
            !html.includes('rel="canonical"'),
            `${file} must not include rel="canonical"`,
          );
          assert(
            !html.includes(`<title>${homeTitle}</title>`),
            `${file} must not reuse homepage title`,
          );
        },
      ),
    );
  }
});
