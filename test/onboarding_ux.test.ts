import { assert, assertEquals } from "@std/assert";
import {
  buildTestEmailMailto,
  checkMessagesCurl,
  phonePrefixHint,
  sanitizeNextPath,
  shouldAutoCapturePageview,
  shouldAutoCreateDefaultOrg,
  testEmailBody,
  testEmailSubject,
  validatePhoneInput,
} from "../web/src/onboardingUx.ts";

Deno.test("sanitizeNextPath allows only safe relative /app paths", () => {
  assertEquals(sanitizeNextPath(null), "/app");
  assertEquals(sanitizeNextPath(undefined), "/app");
  assertEquals(sanitizeNextPath(""), "/app");
  assertEquals(sanitizeNextPath("   "), "/app");
  assertEquals(sanitizeNextPath("//evil.com"), "/app");
  assertEquals(sanitizeNextPath("//evil.com/app"), "/app");
  assertEquals(sanitizeNextPath("https://evil.com"), "/app");
  assertEquals(sanitizeNextPath("https://evil.com/app"), "/app");
  assertEquals(sanitizeNextPath("javascript:alert(1)"), "/app");
  assertEquals(sanitizeNextPath("/pricing"), "/app");
  assertEquals(sanitizeNextPath("/apple"), "/app");
  assertEquals(sanitizeNextPath("/app-evil"), "/app");
  assertEquals(sanitizeNextPath("/app\\@evil.com"), "/app");
  assertEquals(sanitizeNextPath("/app?redirect=https://evil.com"), "/app");
  assertEquals(sanitizeNextPath("/app\r\nX-Test: 1"), "/app");

  assertEquals(sanitizeNextPath("/app"), "/app");
  assertEquals(
    sanitizeNextPath("/app?checkout=cancelled"),
    "/app?checkout=cancelled",
  );
  assertEquals(
    sanitizeNextPath("  /app?tab=domains&checkout=success  "),
    "/app?tab=domains&checkout=success",
  );
  assertEquals(sanitizeNextPath("/app/settings"), "/app/settings");
  assertEquals(sanitizeNextPath("/app#billing"), "/app#billing");
});

Deno.test("validatePhoneInput enforces leading + and E.164 digit length", () => {
  assertEquals(validatePhoneInput(""), phonePrefixHint);
  assertEquals(validatePhoneInput("   "), phonePrefixHint);
  assertEquals(validatePhoneInput("4155550199"), phonePrefixHint);
  assertEquals(validatePhoneInput("14155550199"), phonePrefixHint);

  assert(typeof validatePhoneInput("+123") === "string");
  assert(typeof validatePhoneInput("+141555") === "string");
  assert(typeof validatePhoneInput("+0123456789") === "string");
  assert(typeof validatePhoneInput("+14155550199123456") === "string");
  assert(typeof validatePhoneInput("+1415abc0199") === "string");

  assertEquals(validatePhoneInput("+14155550199"), null);
  assertEquals(validatePhoneInput("+1 (415) 555-0199"), null);
  assertEquals(validatePhoneInput("+44 7911 123456"), null);
  assertEquals(validatePhoneInput(" +14155550199 "), null);
});

Deno.test("buildTestEmailMailto preserves @ and percent-encodes subject/body/special chars", () => {
  const url = buildTestEmailMailto("  agent-1.test@theagentmail.net  ");
  assertEquals(
    url,
    `mailto:agent-1.test@theagentmail.net?subject=${
      encodeURIComponent(testEmailSubject)
    }&body=${encodeURIComponent(testEmailBody)}`,
  );
  assert(!url.includes("+"), "mailto query params should use %20, not +");

  const injected = buildTestEmailMailto(
    "bot?bcc=evil@example.test@example.com",
  );
  assert(!injected.includes("?bcc="));
  assert(injected.includes("bot%3Fbcc%3Devil@example.test@example.com"));

  assert(
    checkMessagesCurl.includes("https://api.theagentmail.net/v1/messages"),
  );
});

Deno.test("shouldAutoCapturePageview skips protected /app paths before auth", () => {
  assertEquals(shouldAutoCapturePageview("/app"), false);
  assertEquals(shouldAutoCapturePageview("/app/"), false);
  assertEquals(shouldAutoCapturePageview("/app/settings"), false);

  assertEquals(shouldAutoCapturePageview("/"), true);
  assertEquals(shouldAutoCapturePageview("/login"), true);
  assertEquals(shouldAutoCapturePageview("/pricing"), true);
  assertEquals(shouldAutoCapturePageview("/apple"), true);
});

Deno.test("shouldAutoCreateDefaultOrg requires verified phone, loaded empty orgs, and single attempt", () => {
  const readyState = {
    isLoadingOrgs: false,
    hasOrgLoadError: false,
    hasOrgData: true,
    orgCount: 0,
    checkingPhone: false,
    syncingOnboarding: false,
    phoneVerified: true,
    hasUserToken: true,
    alreadyAttempted: false,
  };

  assertEquals(shouldAutoCreateDefaultOrg(readyState), true);
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, isLoadingOrgs: true }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, hasOrgLoadError: true }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, hasOrgData: false }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, orgCount: 1 }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, checkingPhone: true }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, syncingOnboarding: true }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, phoneVerified: false }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, phoneVerified: null }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, hasUserToken: false }),
    false,
  );
  assertEquals(
    shouldAutoCreateDefaultOrg({ ...readyState, alreadyAttempted: true }),
    false,
  );
});
