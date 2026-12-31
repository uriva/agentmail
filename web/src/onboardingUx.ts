import { reservedMailboxKeywords } from "./mailboxAddress.ts";

export type ApiKeyScope = "read_write" | "read";

export type SignupIntent = "paid";

export const signupIntentStorageKey = "agentmail_signup_intent";

export type SendEmailPayload = {
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
};

export type SelfTestEmailSource = "ready_panel" | "empty_messages";

export type SelfTestEmailStatus = "idle" | "sending" | "sent" | "error";

export type SelfTestEmailState =
  | { readonly status: "idle" | "sending" | "sent" }
  | { readonly status: "error"; readonly message: string };

export const idleSelfTestEmailState: SelfTestEmailState = { status: "idle" };

export const selfTestEmailSentMessage =
  "Test email sent — it will appear in Messages in a few seconds.";

export const apiBaseUrl = "https://api.theagentmail.net";

export const resendCooldownSeconds = 30;

export const defaultOrgName = "My Organization";

export const testEmailSubject = "Hello from AgentMail";

export const testEmailBody = "Testing my new AgentMail inbox.";

export const checkMessagesCurl =
  `curl -H "Authorization: Bearer YOUR_API_KEY" ${apiBaseUrl}/v1/messages`;

export const phonePrefixHint =
  "Start with + and your country code (for example +1 for US/Canada or +44 for UK).";

const phoneFormatError =
  "Enter a valid international number starting with + and your country code (7–15 digits, e.g. +14155550199).";

const unsafeNextPattern = /\\|[\u0000-\u001f\u007f]|^[a-z]+:/i;
const validAppPathPattern = /^\/app(?:[/?#]|$)/;
const allowedPhoneCharsPattern = /^\+[\d\s().-]+$/;
const e164DigitsPattern = /^[1-9]\d{6,14}$/;

export const sanitizeNextPath = (raw: string | null | undefined): string => {
  const trimmed = (raw ?? "").trim();
  return validAppPathPattern.test(trimmed) &&
      !unsafeNextPattern.test(trimmed) &&
      !trimmed.includes("://")
    ? trimmed
    : "/app";
};

export const parseSignupIntent = (
  search: string | null | undefined,
): SignupIntent | null =>
  new URLSearchParams(search ?? "").get("intent") === "paid" ? "paid" : null;

const parsePathIntent = (path: string): SignupIntent | null => {
  const queryStart = path.indexOf("?");
  if (queryStart === -1) return null;
  const hashStart = path.indexOf("#", queryStart);
  return parseSignupIntent(
    hashStart === -1
      ? path.slice(queryStart)
      : path.slice(queryStart, hashStart),
  );
};

export const buildLoginHref = (
  isAuthenticated: boolean,
  intent?: SignupIntent,
): string => {
  const base = isAuthenticated ? "/app" : "/login";
  return intent === "paid" ? `${base}?intent=paid` : base;
};

export const hasPaidSignupIntentInSearch = (
  search: string | null | undefined,
): boolean => {
  const params = new URLSearchParams(search ?? "");
  return parseSignupIntent(search) === "paid" ||
    parsePathIntent(sanitizeNextPath(params.get("next"))) === "paid";
};

export const appendSignupIntentToPath = (
  path: string,
  intent: SignupIntent | null,
): string => {
  if (intent !== "paid" || parsePathIntent(path) === "paid") return path;
  const hashIndex = path.indexOf("#");
  const withoutHash = hashIndex === -1 ? path : path.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : path.slice(hashIndex);
  const separator = withoutHash.includes("?") ? "&" : "?";
  return `${withoutHash}${separator}intent=paid${hash}`;
};

export const resolvePostLoginPath = (
  search: string | null | undefined,
  storedIntent?: SignupIntent | null,
): string => {
  const params = new URLSearchParams(search ?? "");
  const nextPath = sanitizeNextPath(params.get("next"));
  const intent = parseSignupIntent(search) ??
    parsePathIntent(nextPath) ??
    (storedIntent ?? null);
  return appendSignupIntentToPath(nextPath, intent);
};

export const readStoredSignupIntent = (): SignupIntent | null => {
  try {
    return typeof sessionStorage !== "undefined" &&
        sessionStorage.getItem(signupIntentStorageKey) === "paid"
      ? "paid"
      : null;
  } catch {
    return null;
  }
};

export const storeSignupIntent = (intent: SignupIntent): void => {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(signupIntentStorageKey, intent);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
};

export const clearStoredSignupIntent = (): void => {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem(signupIntentStorageKey);
    }
  } catch {
    // Ignore storage privacy-mode errors
  }
};

export const stripSignupIntentFromUrl = (
  pathname: string,
  search: string,
  hash = "",
): string => {
  const params = new URLSearchParams(search);
  params.delete("intent");
  const nextSearch = params.toString();
  return `${pathname}${nextSearch ? `?${nextSearch}` : ""}${hash}`;
};

export const shouldShowPaidIntentTopupBanner = ({
  hasPaidIntent,
  isAdmin,
  balance,
}: {
  readonly hasPaidIntent: boolean;
  readonly isAdmin: boolean;
  readonly balance: number;
}): boolean => hasPaidIntent && !isAdmin && balance <= 0;

export const validatePhoneInput = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("+")) return phonePrefixHint;
  const digits = trimmed.replace(/\D/g, "");
  return allowedPhoneCharsPattern.test(trimmed) &&
      e164DigitsPattern.test(digits)
    ? null
    : phoneFormatError;
};

export const buildTestEmailMailto = (address: string): string => {
  const encodedAddress = address.trim().split("@").map(encodeURIComponent).join(
    "@",
  );
  return `mailto:${encodedAddress}?subject=${
    encodeURIComponent(testEmailSubject)
  }&body=${encodeURIComponent(testEmailBody)}`;
};

const defaultOrgSlug = "my-organization";
const suggestionAlphabet = "bcdfghjkmnpqrstvwxz23456789";

const shellSingleQuote = (value: string): string =>
  `'${value.replaceAll("'", "'\\''")}'`;

export const buildSelfTestEmailPayload = (
  address: string,
): SendEmailPayload => ({
  to: [address.trim()],
  subject: testEmailSubject,
  text: testEmailBody,
});

export const selfTestEmailButtonLabel = (
  status: SelfTestEmailStatus,
): string => (status === "sending" ? "Sending..." : "Send test email here");

export const formatSelfTestEmailStatus = (
  state: SelfTestEmailState,
): string | null =>
  state.status === "sent"
    ? selfTestEmailSentMessage
    : state.status === "error"
    ? state.message
    : null;

export const shouldExpandConnectInboxPanel = ({
  isNewlyCreated,
  isApiKeyPanelOpen,
}: {
  readonly isNewlyCreated: boolean;
  readonly isApiKeyPanelOpen: boolean;
}): boolean => isNewlyCreated && !isApiKeyPanelOpen;

export const buildApiKeyCurl = ({
  apiKey,
  address,
  scope,
}: {
  readonly apiKey: string;
  readonly address: string;
  readonly scope: ApiKeyScope;
}): string => {
  const authHeader = shellSingleQuote(`Authorization: Bearer ${apiKey}`);
  const messagesUrl = `${apiBaseUrl}/v1/messages`;
  return scope === "read"
    ? `curl -H ${authHeader} ${messagesUrl}`
    : `curl -X POST ${messagesUrl} -H ${authHeader} -H 'Content-Type: application/json' -d ${
      shellSingleQuote(JSON.stringify(buildSelfTestEmailPayload(address)))
    }`;
};

const containsReservedKeyword = (value: string): boolean =>
  reservedMailboxKeywords.some((keyword) => value.includes(keyword));

const sanitizeOrgSlug = (orgName?: string | null): string => {
  const slug = (orgName ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20)
    .replace(/-+$/g, "");
  return slug &&
      slug !== defaultOrgSlug &&
      !containsReservedKeyword(slug)
    ? slug
    : "agent";
};

export const suggestMailboxLocalPart = (
  orgName?: string | null,
  randomValue?: () => number,
): string => {
  const nextRandom = randomValue ?? Math.random;
  const slug = sanitizeOrgSlug(orgName);
  const suffix = Array.from(
    { length: 4 },
    () =>
      suggestionAlphabet[
        Math.floor(Math.abs(nextRandom()) * suggestionAlphabet.length) %
        suggestionAlphabet.length
      ],
  ).join("");
  return `${slug}-${suffix}`;
};

export const shouldAutoCapturePageview = (path: string): boolean =>
  path !== "/app" && !path.startsWith("/app/");

export const shouldAutoCreateDefaultOrg = ({
  isLoadingOrgs,
  hasOrgLoadError,
  hasOrgData,
  orgCount,
  checkingPhone,
  syncingOnboarding,
  phoneVerified,
  hasUserToken,
  alreadyAttempted,
}: {
  readonly isLoadingOrgs: boolean;
  readonly hasOrgLoadError: boolean;
  readonly hasOrgData: boolean;
  readonly orgCount: number;
  readonly checkingPhone: boolean;
  readonly syncingOnboarding: boolean;
  readonly phoneVerified: boolean | null;
  readonly hasUserToken: boolean;
  readonly alreadyAttempted: boolean;
}): boolean =>
  !isLoadingOrgs &&
  !hasOrgLoadError &&
  hasOrgData &&
  orgCount === 0 &&
  !checkingPhone &&
  !syncingOnboarding &&
  phoneVerified === true &&
  hasUserToken &&
  !alreadyAttempted;
