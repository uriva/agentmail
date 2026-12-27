import { assert, assertEquals } from "@std/assert";
import {
  phonePrefixHint,
  sanitizeNextPath,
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
  assertEquals(sanitizeNextPath("/app?checkout=cancelled"), "/app?checkout=cancelled");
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
