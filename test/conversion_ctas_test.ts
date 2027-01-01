import { assert } from "@std/assert";

const fileExists = async (path: string): Promise<boolean> => {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
};

Deno.test("homepage, login, and self-host sources wire up conversion CTAs and prepaid clarity", async () => {
  const [
    landingSource,
    loginSource,
    selfHostSource,
    pricingSource,
    docsSource,
    compareSource,
  ] = await Promise.all([
    Deno.readTextFile("web/src/landing.tsx"),
    Deno.readTextFile("web/src/login.tsx"),
    Deno.readTextFile("web/src/selfHost.tsx"),
    Deno.readTextFile("web/src/pricing.tsx"),
    Deno.readTextFile("web/src/docs.tsx"),
    Deno.readTextFile("web/src/compare.tsx"),
  ]);

  assert(landingSource.includes('posthog.capture("landing_cta_clicked"'));
  assert(
    /cta:\s*"Start free",\s*\n\s*href:\s*ctaHref/.test(landingSource),
    'Free trial "Start free" card should route directly to ctaHref (/login for guests)',
  );
  assert(
    landingSource.includes("href: paidCtaHref") &&
      landingSource.includes('buildLoginHref(Boolean(user), "paid")'),
    "Homepage paid CTAs should preserve ?intent=paid",
  );
  assert(
    landingSource.includes("AI Agents") &&
      landingSource.includes('href="/guides/mcp"') &&
      landingSource.includes('href="/guides/playwright-email-testing"'),
    "Homepage hero should surface AI Agents, Remote MCP, and Playwright E2E OTP Testing links",
  );
  assert(
    landingSource.indexOf("Playwright &amp; E2E OTP Testing") <
      landingSource.indexOf("01 — How it works"),
    "Homepage use-case bar should appear above the fold in the hero",
  );
  assert(
    pricingSource.includes('buildLoginHref(Boolean(user), "paid")') &&
      pricingSource.includes("href={paidCtaHref}"),
    "/pricing paid plan CTA should preserve ?intent=paid",
  );
  assert(
    docsSource.includes('buildLoginHref(Boolean(user), "paid")') &&
      docsSource.includes("href={paidCtaHref}"),
    "/docs top CTA banner should include $5 prepaid (skip SMS) path",
  );
  assert(
    compareSource.includes('buildLoginHref(Boolean(user), "paid")') &&
      compareSource.includes("href={paidCtaHref}"),
    "/compare hero should include $5 prepaid (skip SMS) path",
  );
  assert(
    landingSource.includes("481516") &&
      landingSource.includes("Regular emails work free for 30 days.") &&
      landingSource.includes("$5 prepaid deposit (no subscription)"),
    "Hero terminal OTP demo should clarify free 30-day regular email vs $5 prepaid deposit for OTP codes",
  );

  assert(
    loginSource.includes(
      "A $5 prepaid deposit skips SMS verification and unlocks",
    ) &&
      loginSource.includes(
        "OTP/verification emails right away (no subscription).",
      ),
    "/login should clarify that a $5 prepaid deposit skips SMS verification and unlocks OTP emails",
  );

  assert(selfHostSource.includes('posthog.capture("self_host_cta_clicked"'));
  assert(selfHostSource.includes("Don't want to manage a server?"));
  assert(
    selfHostSource.includes(
      "Start a hosted inbox free for 30 days ($1/mo after",
    ),
  );
  assert(
    selfHostSource.indexOf("Don't want to manage a server?") <
      selfHostSource.indexOf("Local mock quickstart"),
    "Hosted CTA banner on /self-host must appear above the fold before quickstart",
  );
});

Deno.test("prerendered homepage, login, and self-host HTML render updated CTAs and prepaid notes", async () => {
  const files = [
    "web/dist/index.html",
    "web/dist/login/index.html",
    "web/dist/self-host/index.html",
    "web/dist/pricing/index.html",
    "web/dist/docs/index.html",
    "web/dist/compare/index.html",
  ];
  const allBuilt = (await Promise.all(files.map(fileExists))).every(Boolean);
  if (!allBuilt) return;

  const [
    homeHtml,
    loginHtml,
    selfHostHtml,
    pricingHtml,
    docsHtml,
    compareHtml,
  ] = await Promise.all(
    files.map((file) => Deno.readTextFile(file)),
  );

  assert(
    /<a[^>]*href="\/login"[^>]*>Start free<\/a>/.test(homeHtml),
    'Prerendered homepage "Start free" button should link directly to /login',
  );
  assert(
    !/<a[^>]*href="\/pricing"[^>]*>Start free<\/a>/.test(homeHtml),
    'Prerendered homepage "Start free" button must not link to /pricing',
  );
  assert(
    homeHtml.includes('href="/login?intent=paid"'),
    "Prerendered homepage paid CTAs should link to /login?intent=paid",
  );
  assert(
    homeHtml.includes("Playwright &amp; E2E OTP Testing") &&
      homeHtml.indexOf("Playwright &amp; E2E OTP Testing") <
        homeHtml.indexOf("01 — How it works"),
    "Prerendered homepage should render hero use-case links above the fold",
  );
  assert(
    pricingHtml.includes('href="/login?intent=paid"'),
    "Prerendered /pricing paid CTA should link to /login?intent=paid",
  );
  assert(
    docsHtml.includes('href="/login?intent=paid"'),
    "Prerendered /docs top banner should include /login?intent=paid CTA",
  );
  assert(
    compareHtml.includes('href="/login?intent=paid"'),
    "Prerendered /compare hero should include /login?intent=paid CTA",
  );
  assert(
    homeHtml.includes("481516") &&
      homeHtml.includes(
        "Regular emails work free for 30 days. OTP and verification codes unlock immediately with a $5 prepaid deposit (no subscription).",
      ),
    "Prerendered homepage should include OTP deposit clarification below the 481516 demo",
  );

  assert(
    loginHtml.includes(
      "A $5 prepaid deposit skips SMS verification and unlocks OTP/verification emails right away (no subscription).",
    ),
    "Prerendered /login should include the $5 prepaid deposit skip-SMS note",
  );

  assert(
    selfHostHtml.includes("Don&#39;t want to manage a server?") ||
      selfHostHtml.includes("Don't want to manage a server?"),
    "Prerendered /self-host should include the hosted CTA banner",
  );
  assert(
    /<a[^>]*href="\/login"[^>]*>Start free inbox →<\/a>/.test(selfHostHtml),
    "Prerendered /self-host top CTA banner should link to /login",
  );
  const topBannerIdx = Math.max(
    selfHostHtml.indexOf("Don&#39;t want to manage a server?"),
    selfHostHtml.indexOf("Don't want to manage a server?"),
  );
  const quickstartIdx = selfHostHtml.indexOf("Local mock quickstart");
  assert(
    topBannerIdx > -1 && quickstartIdx > -1 && topBannerIdx < quickstartIdx,
    "Prerendered /self-host CTA banner should render before Local mock quickstart",
  );
});

Deno.test("guide and compare pages include above-the-fold hero CTAs and route paid-only features to ?intent=paid", async () => {
  const generalPages = [
    "web/src/guideHermesOpenclaw.tsx",
    "web/src/guideMcp.tsx",
    "web/src/guidePython.tsx",
    "web/src/compareAgentmailTo.tsx",
    "web/src/compareResend.tsx",
  ];
  const paidFeaturePages = [
    "web/src/guidePlaywright.tsx",
    "web/src/guideE2eTesting.tsx",
    "web/src/guideCustomDomains.tsx",
    "web/src/compareMailosaur.tsx",
    "web/src/compareMailSlurp.tsx",
    "web/src/compareTestmail.tsx",
  ];

  const [generalSources, paidSources] = await Promise.all([
    Promise.all(generalPages.map((p) => Deno.readTextFile(p))),
    Promise.all(paidFeaturePages.map((p) => Deno.readTextFile(p))),
  ]);

  generalSources.forEach((src, i) => {
    const file = generalPages[i];
    assert(
      src.includes('buildLoginHref(Boolean(user), "paid")'),
      `${file} should build paidCtaHref via buildLoginHref`,
    );
    assert(
      /"hero",\s*"free"/.test(src) && /"hero",\s*"paid"/.test(src),
      `${file} should track above-the-fold hero CTAs with intent`,
    );
  });

  paidSources.forEach((src, i) => {
    const file = paidFeaturePages[i];
    assert(
      src.includes('buildLoginHref(Boolean(user), "paid")'),
      `${file} should build paidCtaHref via buildLoginHref`,
    );
    assert(
      /"hero",\s*"paid"/.test(src) && /"hero",\s*"free"/.test(src),
      `${file} should track hero paid primary CTA and free fallback CTA`,
    );
    const paidIdx = src.indexOf("href={paidCtaHref}");
    const freeIdx = src.indexOf("href={ctaHref}");
    assert(
      paidIdx > -1 && freeIdx > -1 && paidIdx < freeIdx,
      `${file} should place paidCtaHref before ctaHref in the hero`,
    );
  });

  const prerenderedPaidRoutes = [
    "web/dist/guides/playwright-email-testing/index.html",
    "web/dist/guides/e2e-email-testing/index.html",
    "web/dist/guides/custom-domains/index.html",
    "web/dist/compare/agentmail-vs-mailosaur/index.html",
    "web/dist/compare/agentmail-vs-mailslurp/index.html",
    "web/dist/compare/agentmail-vs-testmail/index.html",
  ];
  const prerenderedGeneralRoutes = [
    "web/dist/guides/hermes-openclaw/index.html",
    "web/dist/guides/mcp/index.html",
    "web/dist/guides/python/index.html",
    "web/dist/compare/agentmail-vs-agentmail-to/index.html",
    "web/dist/compare/agentmail-vs-resend/index.html",
  ];
  const allDist = [...prerenderedPaidRoutes, ...prerenderedGeneralRoutes];
  if (!(await Promise.all(allDist.map(fileExists))).every(Boolean)) return;

  const [paidHtmls, generalHtmls] = await Promise.all([
    Promise.all(prerenderedPaidRoutes.map((p) => Deno.readTextFile(p))),
    Promise.all(prerenderedGeneralRoutes.map((p) => Deno.readTextFile(p))),
  ]);

  paidHtmls.forEach((html, i) => {
    const file = prerenderedPaidRoutes[i];
    const h1End = html.indexOf("</h1>");
    const paidLinkIdx = html.indexOf('href="/login?intent=paid"', h1End);
    assert(
      h1End > -1 && paidLinkIdx > h1End && paidLinkIdx - h1End < 2500,
      `${file} should render /login?intent=paid CTA immediately after the hero h1`,
    );
  });

  generalHtmls.forEach((html, i) => {
    const file = prerenderedGeneralRoutes[i];
    const h1End = html.indexOf("</h1>");
    const freeLinkIdx = html.indexOf('href="/login"', h1End);
    const paidLinkIdx = html.indexOf('href="/login?intent=paid"', h1End);
    assert(
      h1End > -1 && freeLinkIdx > h1End && freeLinkIdx - h1End < 2500 &&
        paidLinkIdx > h1End && paidLinkIdx - h1End < 2500,
      `${file} should render above-the-fold /login and /login?intent=paid CTAs after the hero h1`,
    );
  });
});

Deno.test("E2E and Playwright OTP snippets fail fast on blocked trial verification emails", async () => {
  const snippetPages = [
    "web/src/ConnectInboxPanel.tsx",
    "web/src/guidePlaywright.tsx",
    "web/src/guideE2eTesting.tsx",
    "web/src/compareMailosaur.tsx",
    "web/src/compareMailSlurp.tsx",
  ];
  const sources = await Promise.all(
    snippetPages.map((p) => Deno.readTextFile(p)),
  );
  sources.forEach((src, i) => {
    const file = snippetPages[i];
    assert(
      src.includes('status === "blocked"') ||
        src.includes('get("status") == "blocked"'),
      `${file} should check for blocked message status in wait helper`,
    );
    assert(
      src.includes("https://theagentmail.net/app?intent=paid"),
      `${file} should include https://theagentmail.net/app?intent=paid in blocked OTP error`,
    );
  });
});
