import { assert, assertEquals } from "@std/assert";
import { highCostSmsRegionError } from "../src/handlers/phoneVerification.ts";
import { isLikelyVerificationEmail } from "../src/services/emailGuard.ts";
import {
  defaultEmailDomain,
  validateMailboxDraft,
} from "../web/src/mailboxAddress.ts";
import { isHighCostSmsRegionError } from "../web/src/PhoneVerification.tsx";
import {
  appendSignupIntentToPath,
  buildApiKeyCurl,
  buildLoginHref,
  buildSelfTestEmailPayload,
  buildTestEmailMailto,
  checkMessagesCurl,
  defaultOrgName,
  formatSelfTestEmailStatus,
  hasPaidSignupIntentInSearch,
  idleSelfTestEmailState,
  parseSignupIntent,
  phonePrefixHint,
  resolvePostLoginPath,
  sanitizeNextPath,
  selfTestEmailButtonLabel,
  selfTestEmailSentMessage,
  shouldAutoCapturePageview,
  shouldAutoCreateDefaultOrg,
  shouldExpandConnectInboxPanel,
  shouldShowPaidIntentTopupBanner,
  stripSignupIntentFromUrl,
  suggestMailboxLocalPart,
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

Deno.test("buildApiKeyCurl builds POST send-to-self for read_write and GET list for read", () => {
  const sendCmd = buildApiKeyCurl({
    apiKey: "am_test_rw_123",
    address: "  agent-k7m2@theagentmail.net  ",
    scope: "read_write",
  });
  assertEquals(
    sendCmd,
    `curl -X POST https://api.theagentmail.net/v1/messages -H 'Authorization: Bearer am_test_rw_123' -H 'Content-Type: application/json' -d '${
      JSON.stringify({
        to: ["agent-k7m2@theagentmail.net"],
        subject: testEmailSubject,
        text: testEmailBody,
      })
    }'`,
  );

  const readCmd = buildApiKeyCurl({
    apiKey: "am_test_ro_456",
    address: "agent-k7m2@theagentmail.net",
    scope: "read",
  });
  assertEquals(
    readCmd,
    "curl -H 'Authorization: Bearer am_test_ro_456' https://api.theagentmail.net/v1/messages",
  );
  assert(!readCmd.includes("-X POST"));
});

Deno.test("buildApiKeyCurl safely escapes single quotes and shell metacharacters", () => {
  const sendCmd = buildApiKeyCurl({
    apiKey: "am_key'$(whoami)",
    address: "o'bot+$(id)@example.test",
    scope: "read_write",
  });
  assert(
    sendCmd.includes(
      `-H 'Authorization: Bearer am_key'\\''$(whoami)'`,
    ),
  );
  assert(
    sendCmd.includes(
      `"to":["o'\\''bot+$(id)@example.test"]`,
    ),
  );

  const readCmd = buildApiKeyCurl({
    apiKey: "am_ro'`id`",
    address: "agent@theagentmail.net",
    scope: "read",
  });
  assertEquals(
    readCmd,
    "curl -H 'Authorization: Bearer am_ro'\\''`id`' https://api.theagentmail.net/v1/messages",
  );
});

Deno.test("suggestMailboxLocalPart returns valid, non-reserved editable local-parts", () => {
  const fixedZero = () => 0;
  assertEquals(suggestMailboxLocalPart(undefined, fixedZero), "agent-bbbb");
  assertEquals(suggestMailboxLocalPart("", fixedZero), "agent-bbbb");
  assertEquals(
    suggestMailboxLocalPart(defaultOrgName, fixedZero),
    "agent-bbbb",
  );
  assertEquals(
    suggestMailboxLocalPart("Acme Labs", fixedZero),
    "acme-labs-bbbb",
  );
  assertEquals(
    suggestMailboxLocalPart("  Support & Billing!  ", fixedZero),
    "agent-bbbb",
  );
  assertEquals(
    suggestMailboxLocalPart("Curious AI", fixedZero),
    "agent-bbbb",
  );
  assertEquals(suggestMailboxLocalPart("🚀✨", fixedZero), "agent-bbbb");
  assertEquals(
    suggestMailboxLocalPart(
      "Very Long Organization Name Exceeding Limit",
      fixedZero,
    ),
    "very-long-organizati-bbbb",
  );

  const candidates = [
    suggestMailboxLocalPart(),
    suggestMailboxLocalPart(defaultOrgName),
    suggestMailboxLocalPart("Acme Labs"),
    suggestMailboxLocalPart("Admin Support Security"),
    suggestMailboxLocalPart("   "),
  ];
  candidates.forEach((candidate) => {
    const validation = validateMailboxDraft({
      rawAddress: candidate,
      displayName: "",
      selectedDomain: defaultEmailDomain,
      verifiedCustomDomains: [],
      isAdmin: false,
    });
    assertEquals(
      validation.ok,
      true,
      `expected suggestion "${candidate}" to pass mailbox validation`,
    );
  });
});

Deno.test("isHighCostSmsRegionError matches API code and region-block messages", () => {
  assertEquals(
    isHighCostSmsRegionError({ code: "HIGH_COST_SMS_REGION" }),
    true,
  );
  assertEquals(
    isHighCostSmsRegionError({
      code: "HIGH_COST_SMS_REGION",
      error: highCostSmsRegionError,
    }),
    true,
  );
  assertEquals(
    isHighCostSmsRegionError({ error: highCostSmsRegionError }),
    true,
  );
  assertEquals(
    isHighCostSmsRegionError({ error: "Blocked: high-cost SMS region" }),
    true,
  );
  assertEquals(
    isHighCostSmsRegionError({
      code: "RATE_LIMITED",
      error: "Too many verification SMS requests for this account.",
    }),
    false,
  );
  assertEquals(
    isHighCostSmsRegionError({
      code: "PHONE_ALREADY_USED",
      error: "This phone number is already linked to another account",
    }),
    false,
  );
  assertEquals(isHighCostSmsRegionError({}), false);
});

Deno.test("buildSelfTestEmailPayload builds a clean non-verification loopback email", () => {
  const payload = buildSelfTestEmailPayload("  agent-1@theagentmail.net  ");
  assertEquals(payload, {
    to: ["agent-1@theagentmail.net"],
    subject: testEmailSubject,
    text: testEmailBody,
  });
  assertEquals(
    isLikelyVerificationEmail({
      subject: payload.subject,
      text: payload.text,
    }),
    false,
  );
});

Deno.test("self-test email labels, status messages, and ConnectInboxPanel expansion state", () => {
  assertEquals(selfTestEmailButtonLabel("idle"), "Send test email here");
  assertEquals(selfTestEmailButtonLabel("sending"), "Sending...");
  assertEquals(selfTestEmailButtonLabel("sent"), "Send test email here");
  assertEquals(selfTestEmailButtonLabel("error"), "Send test email here");

  assertEquals(formatSelfTestEmailStatus(idleSelfTestEmailState), null);
  assertEquals(formatSelfTestEmailStatus({ status: "sending" }), null);
  assertEquals(
    formatSelfTestEmailStatus({ status: "sent" }),
    selfTestEmailSentMessage,
  );
  assertEquals(
    formatSelfTestEmailStatus({
      status: "error",
      message: "Daily send limit reached",
    }),
    "Daily send limit reached",
  );

  assertEquals(
    shouldExpandConnectInboxPanel({
      isNewlyCreated: true,
      isApiKeyPanelOpen: true,
    }),
    false,
  );
  assertEquals(
    shouldExpandConnectInboxPanel({
      isNewlyCreated: true,
      isApiKeyPanelOpen: false,
    }),
    true,
  );
  assertEquals(
    shouldExpandConnectInboxPanel({
      isNewlyCreated: false,
      isApiKeyPanelOpen: false,
    }),
    false,
  );
  assertEquals(
    shouldExpandConnectInboxPanel({
      isNewlyCreated: false,
      isApiKeyPanelOpen: true,
    }),
    false,
  );
});

Deno.test("paid signup intent helpers preserve ?intent=paid across login and onboarding", () => {
  assertEquals(parseSignupIntent(""), null);
  assertEquals(parseSignupIntent("?intent=free"), null);
  assertEquals(parseSignupIntent("?intent=paid"), "paid");
  assertEquals(parseSignupIntent("?next=/app&intent=paid"), "paid");

  assertEquals(buildLoginHref(false), "/login");
  assertEquals(buildLoginHref(true), "/app");
  assertEquals(buildLoginHref(false, "paid"), "/login?intent=paid");
  assertEquals(buildLoginHref(true, "paid"), "/app?intent=paid");

  assertEquals(hasPaidSignupIntentInSearch("?intent=paid"), true);
  assertEquals(
    hasPaidSignupIntentInSearch(
      `?next=${encodeURIComponent("/app?intent=paid")}`,
    ),
    true,
  );
  assertEquals(hasPaidSignupIntentInSearch("?next=/app"), false);

  assertEquals(appendSignupIntentToPath("/app", null), "/app");
  assertEquals(appendSignupIntentToPath("/app", "paid"), "/app?intent=paid");
  assertEquals(
    appendSignupIntentToPath("/app?intent=paid", "paid"),
    "/app?intent=paid",
  );
  assertEquals(
    appendSignupIntentToPath("/app?tab=domains#billing", "paid"),
    "/app?tab=domains&intent=paid#billing",
  );

  assertEquals(resolvePostLoginPath("", null), "/app");
  assertEquals(resolvePostLoginPath("?intent=paid", null), "/app?intent=paid");
  assertEquals(resolvePostLoginPath("", "paid"), "/app?intent=paid");
  assertEquals(
    resolvePostLoginPath("?next=/app?tab=domains&intent=paid", null),
    "/app?tab=domains&intent=paid",
  );
  assertEquals(
    resolvePostLoginPath("?next=https://evil.com&intent=paid", null),
    "/app?intent=paid",
  );

  assertEquals(stripSignupIntentFromUrl("/app", "?intent=paid"), "/app");
  assertEquals(
    stripSignupIntentFromUrl("/app", "?intent=paid&tab=domains", "#billing"),
    "/app?tab=domains#billing",
  );
  assertEquals(stripSignupIntentFromUrl("/app", ""), "/app");

  assertEquals(
    shouldShowPaidIntentTopupBanner({
      hasPaidIntent: true,
      isAdmin: false,
      balance: 0,
    }),
    true,
  );
  assertEquals(
    shouldShowPaidIntentTopupBanner({
      hasPaidIntent: true,
      isAdmin: false,
      balance: 5,
    }),
    false,
  );
  assertEquals(
    shouldShowPaidIntentTopupBanner({
      hasPaidIntent: true,
      isAdmin: true,
      balance: 0,
    }),
    false,
  );
  assertEquals(
    shouldShowPaidIntentTopupBanner({
      hasPaidIntent: false,
      isAdmin: false,
      balance: 0,
    }),
    false,
  );
});

Deno.test("PhoneVerification prioritizes $5 prepaid on intent=paid and Dashboard hides broken + New Org", async () => {
  const [phoneVerificationSource, dashboardSource] = await Promise.all([
    Deno.readTextFile("web/src/PhoneVerification.tsx"),
    Deno.readTextFile("web/src/dashboard.tsx"),
  ]);

  assert(phoneVerificationSource.includes("PaidIntentCallout"));
  assert(phoneVerificationSource.includes('"paid_intent"'));
  assert(phoneVerificationSource.includes("readStoredSignupIntent"));
  assert(phoneVerificationSource.includes("clearStoredSignupIntent"));
  assert(
    phoneVerificationSource.indexOf("<PaidIntentCallout") <
      phoneVerificationSource.indexOf("Or start with a free 30-day trial"),
    "PaidIntentCallout should render above the free SMS fallback",
  );

  assert(
    !dashboardSource.includes("+ New Org"),
    "Dashboard OrgSwitcher should not render the broken + New Org button when user already has an org",
  );
  assert(dashboardSource.includes("clearStoredSignupIntent"));
  assert(dashboardSource.includes("PaidIntentTopupBanner"));
  assert(dashboardSource.includes('"paid_intent_banner"'));
  assert(dashboardSource.includes("stripSignupIntentFromUrl"));
  assert(dashboardSource.includes("shouldShowPaidIntentTopupBanner"));
});
