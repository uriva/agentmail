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
      "/compare/agentmail-vs-agentmail-to",
      "/compare/agentmail-vs-resend",
      "/compare/agentmail-vs-mailosaur",
      "/compare/agentmail-vs-mailslurp",
      "/compare/agentmail-vs-testmail",
      "/guides/custom-domains",
      "/app",
      "/login",
      "/guides/mcp",
      "/guides/hermes-openclaw",
      "/guides/python",
      "/guides/e2e-email-testing",
      "/guides/playwright-email-testing",
      "/guides/gmail-alternative-for-ai-agents",
      "/self-host",
      "/blog/shared-email-domain-for-ai-agents",
      "/privacy",
      "/terms",
      "/llms.txt",
      "/openapi.json",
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

Deno.test("SEO & routing: sitemap, llms.txt, internal links, and prerendered compare pages", async () => {
  const [sitemapXml, llmsTxt, landingTsx, pricingTsx, docsTsx, compareTsx] =
    await Promise.all([
      readText("web/public/sitemap.xml"),
      readText("web/public/llms.txt"),
      readText("web/src/landing.tsx"),
      readText("web/src/pricing.tsx"),
      readText("web/src/docs.tsx"),
      readText("web/src/compare.tsx"),
    ]);

  const sitemapLocs = Array.from(
    sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g),
    (m) => m[1]!,
  );
  assertEquals(sitemapLocs.length, 21, "sitemap.xml should list 21 URLs");
  assert(
    sitemapLocs.includes(
      "https://theagentmail.net/compare/agentmail-vs-mailslurp",
    ),
  );
  assert(
    sitemapLocs.includes(
      "https://theagentmail.net/compare/agentmail-vs-testmail",
    ),
  );
  assert(
    sitemapLocs.includes(
      "https://theagentmail.net/guides/playwright-email-testing",
    ),
  );
  assert(
    sitemapLocs.includes(
      "https://theagentmail.net/guides/gmail-alternative-for-ai-agents",
    ),
  );
  assert(
    sitemapLocs.includes(
      "https://theagentmail.net/compare/agentmail-vs-agentmail-to",
    ),
  );

  const openapiRaw = await readText("web/public/openapi.json");
  const openapi = JSON.parse(openapiRaw) as {
    openapi?: string;
    paths?: Record<string, unknown>;
  };
  assertEquals(openapi.openapi, "3.1.0");
  assert(openapi.paths && "/v1/messages/{messageId}" in openapi.paths);
  assert(openapi.paths && "/v1/accounts/usage" in openapi.paths);
  assert(openapi.paths && "/v1/domains" in openapi.paths);
  assert(openapi.paths && "/v1/billing/checkout" in openapi.paths);
  assert(openapi.paths && "/health" in openapi.paths);
  assert(llmsTxt.includes("https://theagentmail.net/openapi.json"));
  assert(docsTsx.includes("https://theagentmail.net/openapi.json"));

  const canonicalLlmsRoutes = [
    "/guides/mcp",
    "/guides/hermes-openclaw",
    "/guides/python",
    "/guides/e2e-email-testing",
    "/guides/playwright-email-testing",
    "/guides/gmail-alternative-for-ai-agents",
    "/guides/custom-domains",
    "/self-host",
    "/blog/shared-email-domain-for-ai-agents",
    "/compare",
    "/compare/agentmail-vs-agentmail-to",
    "/compare/agentmail-vs-mailosaur",
    "/compare/agentmail-vs-mailslurp",
    "/compare/agentmail-vs-testmail",
    "/compare/agentmail-vs-resend",
  ];
  canonicalLlmsRoutes.forEach((route) =>
    assert(
      llmsTxt.includes(`https://theagentmail.net${route}`),
      `web/public/llms.txt missing ${route}`,
    )
  );

  const requiredInternalLinks = [
    "/compare",
    "/compare/agentmail-vs-agentmail-to",
    "/compare/agentmail-vs-mailosaur",
    "/compare/agentmail-vs-mailslurp",
    "/compare/agentmail-vs-resend",
    "/guides/e2e-email-testing",
    "/guides/mcp",
    "/guides/custom-domains",
    "/guides/hermes-openclaw",
    "/guides/python",
  ];
  [
    ["web/src/landing.tsx", landingTsx],
    ["web/src/pricing.tsx", pricingTsx],
    ["web/src/docs.tsx", docsTsx],
  ].forEach(([file, content]) =>
    requiredInternalLinks.forEach((href) =>
      assert(
        content.includes(`href="${href}"`),
        `${file} missing internal link to ${href}`,
      )
    )
  );
  const landingFooter = landingTsx.slice(landingTsx.indexOf("<footer"));
  [
    "/guides/playwright-email-testing",
    "/guides/gmail-alternative-for-ai-agents",
    "/compare/agentmail-vs-testmail",
    "https://glama.ai/mcp/connectors/net.theagentmail/agentmail",
  ].forEach((href) =>
    assert(
      landingFooter.includes(`href="${href}"`),
      `web/src/landing.tsx footer missing link to ${href}`,
    )
  );
  [
    "/guides/playwright-email-testing",
    "/guides/gmail-alternative-for-ai-agents",
    "/compare/agentmail-vs-testmail",
  ].forEach((href) =>
    assert(
      pricingTsx.includes(`href="${href}"`),
      `web/src/pricing.tsx missing internal link to ${href}`,
    )
  );
  [
    "/compare/agentmail-vs-agentmail-to",
    "/compare/agentmail-vs-mailosaur",
    "/compare/agentmail-vs-mailslurp",
    "/compare/agentmail-vs-resend",
    "/guides/custom-domains",
    "/guides/e2e-email-testing",
    "/guides/mcp",
    "/guides/hermes-openclaw",
    "/guides/python",
  ].forEach((href) =>
    assert(
      compareTsx.includes(`href="${href}"`) ||
        compareTsx.includes(`href: "${href}"`),
      `web/src/compare.tsx missing internal link to ${href}`,
    )
  );

  const faqPrerenderRoutes = [
    "/pricing",
    "/compare",
    "/compare/agentmail-vs-mailslurp",
    "/compare/agentmail-vs-testmail",
    "/compare/agentmail-vs-agentmail-to",
    "/guides/mcp",
    "/guides/e2e-email-testing",
    "/guides/playwright-email-testing",
    "/guides/gmail-alternative-for-ai-agents",
  ];
  const allExist = (
    await Promise.all(
      faqPrerenderRoutes.map((r) => exists(`web/dist${r}/index.html`)),
    )
  ).every(Boolean);

  if (allExist && await exists("web/dist/index.html")) {
    const seenTitles = new Set<string>();
    const pagesToCheck = [
      ["/", "web/dist/index.html"],
      ...faqPrerenderRoutes.map((r) => [r, `web/dist${r}/index.html`] as const),
    ];

    await Promise.all(
      pagesToCheck.map(async ([route, file]) => {
        const html = await readText(file);
        const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
        assert(title, `${file} missing <title>`);
        assert(!seenTitles.has(title), `Duplicate <title> across pages: ${title}`);
        seenTitles.add(title);

        const expectedCanonical = route === "/"
          ? "https://theagentmail.net/"
          : `https://theagentmail.net${route}`;
        assert(
          html.includes(`rel="canonical" href="${expectedCanonical}"`) ||
            html.includes(`href="${expectedCanonical}" rel="canonical"`),
          `${file} missing canonical ${expectedCanonical}`,
        );
        assert(
          html.includes('content="index, follow"'),
          `${file} missing index, follow`,
        );
        assert(
          /<meta\s+[^>]*name="description"[^>]*content="[^"]{50,160}"/.test(
            html,
          ) ||
            /<meta\s+[^>]*content="[^"]{50,160}"[^>]*name="description"/.test(
              html,
            ),
          `${file} missing valid meta description`,
        );

        const jsonLdBlocks = Array.from(
          html.matchAll(
            /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/g,
          ),
          (m) => m[1]!,
        );
        assert(jsonLdBlocks.length > 0, `${file} missing JSON-LD script`);
        const jsonLdTypes = jsonLdBlocks.map((raw) => {
          const parsed = JSON.parse(raw) as { "@type"?: string };
          assert(parsed["@type"], `${file} JSON-LD missing @type`);
          return parsed["@type"];
        });
        assert(
          jsonLdTypes.includes("FAQPage"),
          `${file} missing FAQPage JSON-LD (found: ${jsonLdTypes.join(", ")})`,
        );
      }),
    );

    const [homeHtml, pricingHtml, compareHtml, docsHtml, mcpHtml, e2eHtml] =
      await Promise.all([
        readText("web/dist/index.html"),
        readText("web/dist/pricing/index.html"),
        readText("web/dist/compare/index.html"),
        readText("web/dist/docs/index.html"),
        readText("web/dist/guides/mcp/index.html"),
        readText("web/dist/guides/e2e-email-testing/index.html"),
      ]);
    assertEquals(
      homeHtml.match(/<title>([^<]+)<\/title>/)?.[1],
      "AgentMail — Free 30-Day AI Email API &amp; MCP ($1/mo, MIT)",
    );
    assert(homeHtml.includes('href="/guides/playwright-email-testing"'));
    assert(homeHtml.includes('href="/guides/gmail-alternative-for-ai-agents"'));
    assert(homeHtml.includes('href="/compare/agentmail-vs-testmail"'));
    assert(
      homeHtml.includes(
        'href="https://glama.ai/mcp/connectors/net.theagentmail/agentmail"',
      ),
    );
    const pricingTitle = pricingHtml.match(/<title>([^<]+)<\/title>/)?.[1] ??
      "";
    assert(pricingTitle.includes("Free 30-Day Inbox"));
    assert(!pricingTitle.includes("Prepaid"));
    assert(pricingHtml.includes("$20–$200/mo subscriptions"));
    assert(pricingHtml.includes("never expires"));
    assert(pricingHtml.includes("$1/month per active inbox"));
    assert(pricingHtml.includes("$5 prepaid minimum"));
    assert(pricingHtml.includes("1,000 inboxes = $1,000/mo"));
    assert(pricingHtml.includes("10,000 inboxes"));

    assertEquals(
      compareHtml.match(/<title>([^<]+)<\/title>/)?.[1],
      "AgentMail Alternatives vs agentmail.to, Mailosaur &amp; Resend",
    );
    assert(compareHtml.includes("AgentMail Alternatives"));
    assert(compareHtml.includes("theagentmail.net"));
    assert(compareHtml.includes("Mailosaur"));
    assert(compareHtml.includes("MailSlurp"));
    assert(compareHtml.includes("Resend"));
    assert(compareHtml.includes("Create a free inbox →"));
    assert(
      compareHtml.indexOf("Create a free inbox →") <
        compareHtml.indexOf("<table"),
      "/compare top CTA should appear above the comparison table",
    );

    const docsDesc =
      docsHtml.match(/<meta\s+name="description"\s+content="([^"]+)"/)?.[1] ??
        docsHtml.match(/<meta\s+content="([^"]+)"\s+name="description"/)?.[1] ??
        "";
    assert(
      docsDesc.length >= 140 && docsDesc.length <= 160,
      `/docs meta description should be 140-160 chars, got ${docsDesc.length}`,
    );
    assert(docsDesc.includes("REST API"));
    assert(docsDesc.includes("Remote MCP"));
    assert(docsDesc.includes("HMAC webhooks"));
    assert(docsDesc.includes("read-only"));
    assert(docsDesc.includes("free 30-day inbox"));
    assert(docsHtml.includes("Get a free 30-day inbox →"));
    assert(docsHtml.includes('href="/compare"'));
    assert(docsHtml.includes('href="/compare/agentmail-vs-mailslurp"'));

    assert(mcpHtml.includes("Get a free 30-day inbox →"));
    assert(mcpHtml.includes('href="/guides/hermes-openclaw"'));
    assert(mcpHtml.includes('href="/guides/e2e-email-testing"'));
    assert(mcpHtml.includes('href="/compare/agentmail-vs-agentmail-to"'));
    assert(mcpHtml.includes('href="/pricing"'));

    assert(e2eHtml.includes('href="/compare/agentmail-vs-mailosaur"'));
    assert(e2eHtml.includes('href="/compare/agentmail-vs-mailslurp"'));
  }
});
