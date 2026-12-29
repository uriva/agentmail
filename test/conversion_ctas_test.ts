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
  const [landingSource, loginSource, selfHostSource] = await Promise.all([
    Deno.readTextFile("web/src/landing.tsx"),
    Deno.readTextFile("web/src/login.tsx"),
    Deno.readTextFile("web/src/selfHost.tsx"),
  ]);

  assert(landingSource.includes('posthog.capture("landing_cta_clicked"'));
  assert(
    /cta:\s*"Start free",\s*\n\s*href:\s*ctaHref/.test(landingSource),
    'Free trial "Start free" card should route directly to ctaHref (/login for guests)',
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
  ];
  const allBuilt = (await Promise.all(files.map(fileExists))).every(Boolean);
  if (!allBuilt) return;

  const [homeHtml, loginHtml, selfHostHtml] = await Promise.all(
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
