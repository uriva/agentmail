import { assert, assertEquals } from "@std/assert";
import {
  headerCtaLabel,
  isAuthRoute,
  shouldShowHeaderCta,
} from "../web/src/header.tsx";
import {
  classifyEmailRejection,
  classifyLoginError,
} from "../web/src/login.tsx";

Deno.test("isAuthRoute and shouldShowHeaderCta hide CTA on auth routes and when signed in", () => {
  const authPaths = [
    "/login",
    "/login/",
    "/signup",
    "/sign-up",
    "/register",
    "/auth/signup",
  ];
  authPaths.forEach((path) => {
    assertEquals(isAuthRoute(path), true, `expected ${path} to be auth route`);
    assertEquals(
      shouldShowHeaderCta({ isAuthenticated: false, path }),
      false,
      `expected CTA hidden on ${path}`,
    );
  });

  const marketingPaths = [
    "/",
    "/docs",
    "/pricing",
    "/compare",
    "/guides/mcp",
    "/self-host",
  ];
  marketingPaths.forEach((path) => {
    assertEquals(isAuthRoute(path), false, `expected ${path} not auth route`);
    assertEquals(
      shouldShowHeaderCta({ isAuthenticated: false, path }),
      true,
      `expected CTA shown on ${path} for guests`,
    );
    assertEquals(
      shouldShowHeaderCta({ isAuthenticated: true, path }),
      false,
      `expected CTA hidden on ${path} for signed-in users`,
    );
  });

  assertEquals(headerCtaLabel, "Get free inbox");
});

Deno.test("classifyEmailRejection returns safe non-PII reason codes", () => {
  assertEquals(classifyEmailRejection(""), "invalid_format");
  assertEquals(classifyEmailRejection("not-an-email"), "invalid_format");
  assertEquals(classifyEmailRejection("bot@theagentmail.net"), "own_domain");
  assertEquals(
    classifyEmailRejection("bot@sub.theagentmail.net"),
    "own_domain",
  );
  assertEquals(
    classifyEmailRejection("test@mailinator.com"),
    "disposable_domain",
  );
  assertEquals(
    classifyEmailRejection("test@sub.yopmail.com"),
    "disposable_domain",
  );
  assertEquals(classifyEmailRejection("dev@acme.test"), null);
});

Deno.test("classifyLoginError maps errors to safe non-PII reason codes without leaking email text", () => {
  assertEquals(
    classifyLoginError({ status: 429, message: "Too many requests" }, "send"),
    "rate_limited",
  );
  assertEquals(
    classifyLoginError(
      { status: 400, body: { type: "record-not-found", message: "Not found" } },
      "verify",
    ),
    "invalid_code",
  );
  assertEquals(
    classifyLoginError(
      new Error("Magic code expired for synthetic-user@acme.test"),
      "verify",
    ),
    "code_expired",
  );
  assertEquals(
    classifyLoginError(new TypeError("Failed to fetch"), "send"),
    "network_error",
  );
  assertEquals(
    classifyLoginError(new Error("Request timed out"), "verify"),
    "timeout",
  );
  assertEquals(
    classifyLoginError(
      { status: 400, body: { message: "Invalid email synthetic@acme.test" } },
      "send",
    ),
    "invalid_email",
  );
  assertEquals(
    classifyLoginError({ status: 403 }, "send"),
    "unauthorized",
  );
  assertEquals(
    classifyLoginError({ status: 503 }, "send"),
    "server_error",
  );
  assertEquals(
    classifyLoginError(new Error("Unexpected opaque failure"), "verify"),
    "unknown_error",
  );
});

Deno.test("header and login sources wire up conversion copy and non-PII PostHog events", async () => {
  const [headerSource, loginSource] = await Promise.all([
    Deno.readTextFile("web/src/header.tsx"),
    Deno.readTextFile("web/src/login.tsx"),
  ]);

  assert(headerSource.includes('posthog.capture("header_cta_clicked"'));
  assert(headerSource.includes("window.location.pathname"));
  assert(headerSource.includes('href="/login"'));
  assert(headerSource.includes("Get free inbox"));

  assert(loginSource.includes("Sign in or create your free inbox"));
  assert(loginSource.includes("Free 30-day trial, no card required."));
  assert(loginSource.includes('"login_email_rejected"'));
  assert(loginSource.includes('"login_code_failed"'));
  assert(loginSource.includes('"login_verify_failed"'));

  const captureCalls = Array.from(
    loginSource.matchAll(/captureLoginEvent\([\s\S]*?\);/g),
    (match) => match[0],
  );
  assertEquals(captureCalls.length, 3);
  captureCalls.forEach((call) => {
    assert(
      !call.includes("email:") && !call.includes("code:"),
      `login telemetry must not include PII fields: ${call}`,
    );
  });
});

const fileExists = async (path: string): Promise<boolean> => {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
};

Deno.test("prerendered marketing pages show header CTA and /login hides header CTA with signup framing", async () => {
  const marketingFiles = [
    "web/dist/docs/index.html",
    "web/dist/pricing/index.html",
    "web/dist/compare/index.html",
    "web/dist/self-host/index.html",
  ];
  const loginFile = "web/dist/login/index.html";
  const allBuilt = (
    await Promise.all([...marketingFiles, loginFile].map(fileExists))
  ).every(Boolean);
  if (!allBuilt) return;

  await Promise.all(
    marketingFiles.map(async (file) => {
      const html = await Deno.readTextFile(file);
      const headerMatch = html.match(/<header[^>]*>[\s\S]*?<\/header>/);
      assert(headerMatch, `expected <header> in ${file}`);
      assert(
        headerMatch[0].includes("Get free inbox"),
        `expected header CTA in ${file}`,
      );
      assert(
        headerMatch[0].includes('href="/login"'),
        `expected /login link in ${file} header`,
      );
    }),
  );

  const loginHtml = await Deno.readTextFile(loginFile);
  const loginHeaderMatch = loginHtml.match(/<header[^>]*>[\s\S]*?<\/header>/);
  assert(loginHeaderMatch, "expected <header> in web/dist/login/index.html");
  assert(
    !loginHeaderMatch[0].includes("Get free inbox"),
    "header CTA should be hidden on /login",
  );
  assert(loginHtml.includes("Sign in or create your free inbox"));
  assert(
    loginHtml.includes(
      "Free 30-day trial, no card required. Enter your email to get a one-time code.",
    ),
  );
});
