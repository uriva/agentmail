import { useLocation } from "preact-iso";
import { useEffect, useState } from "preact/hooks";
import {
  extractEmailDomain,
  isBlockedSignupDomain,
  isOwnSignupDomain,
  validateSignupEmail,
} from "../../src/signupEmail.ts";
import { auth, useAuth } from "./db.ts";
import {
  hasPaidSignupIntentInSearch,
  readStoredSignupIntent,
  resendCooldownSeconds,
  resolvePostLoginPath,
  sanitizeNextPath,
  storeSignupIntent,
} from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";

export { sanitizeNextPath };

export type EmailRejectionReason =
  | "invalid_format"
  | "own_domain"
  | "disposable_domain";

export type LoginErrorReason =
  | "rate_limited"
  | "code_expired"
  | "invalid_code"
  | "invalid_email"
  | "invalid_request"
  | "unauthorized"
  | "network_error"
  | "timeout"
  | "server_error"
  | "unknown_error";

export const classifyEmailRejection = (
  email: string,
): EmailRejectionReason | null => {
  const domain = extractEmailDomain(email);
  return !domain
    ? "invalid_format"
    : isOwnSignupDomain(domain)
    ? "own_domain"
    : isBlockedSignupDomain(domain)
    ? "disposable_domain"
    : null;
};

const readErrorStatus = (err: unknown): number | null =>
  typeof err === "object" && err !== null && "status" in err &&
    typeof err.status === "number"
    ? err.status
    : null;

const readErrorBody = (err: unknown): { type: string; message: string } => {
  if (typeof err !== "object" || err === null || !("body" in err)) {
    return { type: "", message: "" };
  }
  const { body } = err;
  if (typeof body !== "object" || body === null) {
    return { type: "", message: "" };
  }
  return {
    type: "type" in body && typeof body.type === "string"
      ? body.type.toLowerCase()
      : "",
    message: "message" in body && typeof body.message === "string"
      ? body.message.toLowerCase()
      : "",
  };
};

const readErrorMessage = (err: unknown, bodyMessage: string): string =>
  bodyMessage
    ? bodyMessage
    : typeof err === "string"
    ? err.toLowerCase()
    : err instanceof Error
    ? err.message.toLowerCase()
    : typeof err === "object" && err !== null && "message" in err &&
        typeof err.message === "string"
    ? err.message.toLowerCase()
    : "";

export const classifyLoginError = (
  err: unknown,
  stage: "send" | "verify",
): LoginErrorReason => {
  const status = readErrorStatus(err);
  const { type: bodyType, message: bodyMessage } = readErrorBody(err);
  const message = readErrorMessage(err, bodyMessage);

  return status === 429 || bodyType.includes("rate") ||
      message.includes("rate") || message.includes("too many")
    ? "rate_limited"
    : bodyType.includes("expired") || message.includes("expired")
    ? "code_expired"
    : message.includes("failed to fetch") || message.includes("network") ||
        message.includes("load failed") || message.includes("offline")
    ? "network_error"
    : message.includes("timeout") || message.includes("timed out")
    ? "timeout"
    : stage === "verify" &&
        (bodyType === "record-not-found" ||
          message.includes("record not found") ||
          message.includes("invalid") ||
          message.includes("incorrect") ||
          message.includes("wrong") ||
          message.includes("mismatch"))
    ? "invalid_code"
    : stage === "send" &&
        (message.includes("invalid email") || message.includes("malformed"))
    ? "invalid_email"
    : status === 401 || status === 403
    ? "unauthorized"
    : status === 400 || bodyType === "param-malformed"
    ? "invalid_request"
    : status !== null && status >= 500
    ? "server_error"
    : "unknown_error";
};

const captureLoginEvent = (
  event: string,
  properties: Record<string, string | boolean>,
) => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture(event, properties);
  }).catch(() => {});
};

const readNextPath = (): string =>
  resolvePostLoginPath(window.location.search, readStoredSignupIntent());

export const Login = () => {
  const { user } = useAuth();
  const { route } = useLocation();

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const hasPaidIntent = typeof window !== "undefined" &&
    hasPaidSignupIntentInSearch(window.location.search);

  useEffect(() => {
    if (hasPaidIntent) storeSignupIntent("paid");
  }, [hasPaidIntent]);

  useEffect(() => {
    if (user) route(readNextPath(), true);
  }, [user, route]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(
      () => setResendCooldown((prev) => prev - 1),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  if (user) return null;

  const sendCode = async (isResend: boolean) => {
    const trimmedEmail = email.trim();
    const validationError = validateSignupEmail(trimmedEmail);
    if (validationError) {
      captureLoginEvent("login_email_rejected", {
        reason: classifyEmailRejection(trimmedEmail) ?? "invalid_format",
      });
      setError(validationError);
      return;
    }
    setEmail(trimmedEmail);
    setLoading(true);
    setError("");
    setNotice("");
    try {
      await auth.sendMagicCode({ email: trimmedEmail });
      getPosthog().then((posthog) => {
        if (!posthog) return;
        posthog.capture(isResend ? "login_code_resent" : "login_code_sent");
      }).catch(() => {});
      setStep("code");
      setResendCooldown(resendCooldownSeconds);
      if (isResend) {
        setNotice("Sent a new login code to your email.");
      }
    } catch (e) {
      captureLoginEvent("login_code_failed", {
        reason: classifyLoginError(e, "send"),
        is_resend: isResend,
      });
      setError(e instanceof Error ? e.message : "Failed to send code");
    }
    setLoading(false);
  };

  const verifyCode = async () => {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      await auth.signInWithMagicCode({
        email: email.trim(),
        code: code.trim(),
      });
      getPosthog().then((posthog) => {
        if (!posthog) return;
        posthog.capture("login_verified");
      }).catch(() => {});
      route(readNextPath(), true);
      return;
    } catch (e) {
      captureLoginEvent("login_verify_failed", {
        reason: classifyLoginError(e, "verify"),
      });
      setError(e instanceof Error ? e.message : "Invalid code");
    }
    setLoading(false);
  };

  return (
    <div class="flex items-center justify-center min-h-[60vh]">
      <div class="w-full max-w-sm bg-slate-800 rounded-xl p-8 border border-slate-700">
        <h1 class="text-2xl font-bold text-white leading-tight mb-2">
          {hasPaidIntent
            ? "Sign in to add your $5 prepaid balance"
            : "Sign in or create your free inbox"}
        </h1>
        <p class="text-slate-400 text-sm mb-3">
          {hasPaidIntent
            ? "Enter your email for a one-time code, then continue directly to Stripe Checkout."
            : "Free 30-day trial, no card required. Enter your email to get a one-time code."}
        </p>
        <p
          class={`text-xs leading-relaxed mb-6 rounded-lg border px-3 py-2 ${
            hasPaidIntent
              ? "border-emerald-500/50 bg-emerald-950/40 text-emerald-100"
              : "border-slate-700/80 bg-slate-900/50 text-slate-400"
          }`}
        >
          A $5 prepaid deposit skips SMS verification and unlocks
          OTP/verification emails right away (no subscription).
        </p>

        {error && (
          <div class="mb-4 p-3 bg-red-900/30 border border-red-700 rounded-lg text-red-300 text-sm">
            {error}
          </div>
        )}

        {notice && !error && (
          <div class="mb-4 p-3 bg-emerald-900/30 border border-emerald-700 rounded-lg text-emerald-300 text-sm">
            {notice}
          </div>
        )}

        {step === "email"
          ? (
            <div>
              <label class="block text-sm text-slate-300 mb-1">Email</label>
              <input
                type="email"
                value={email}
                onInput={(e) => setEmail(e.currentTarget.value)}
                placeholder="you@company.com"
                class="w-full px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 mb-2"
                onKeyDown={(e) => e.key === "Enter" && sendCode(false)}
              />
              <p class="text-xs text-slate-500 mb-4">
                Work or personal email (disposable burner domains aren't
                supported).
              </p>
              <button
                onClick={() => sendCode(false)}
                disabled={loading || !email}
                class="w-full py-2 px-4 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-medium transition-colors"
              >
                {loading ? "Sending..." : "Send one-time code"}
              </button>
            </div>
          )
          : (
            <div>
              <p class="text-slate-400 text-sm mb-4">
                We sent a code to <span class="text-white">{email}</span>
              </p>
              <label class="block text-sm text-slate-300 mb-1">Code</label>
              <input
                type="text"
                value={code}
                onInput={(e) => setCode(e.currentTarget.value)}
                placeholder="123456"
                class="w-full px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 mb-4 text-center text-2xl tracking-widest"
                onKeyDown={(e) => e.key === "Enter" && verifyCode()}
              />
              <button
                onClick={verifyCode}
                disabled={loading || !code}
                class="w-full py-2 px-4 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-medium transition-colors"
              >
                {loading ? "Verifying..." : "Verify"}
              </button>
              <button
                type="button"
                onClick={() => sendCode(true)}
                disabled={loading || resendCooldown > 0}
                class="w-full mt-2 py-2 text-sm text-blue-400 hover:text-blue-300 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors"
              >
                {resendCooldown > 0
                  ? `Resend code (${resendCooldown}s)`
                  : loading
                  ? "Sending..."
                  : "Resend code"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep("email");
                  setCode("");
                  setError("");
                  setNotice("");
                  setResendCooldown(0);
                }}
                class="w-full mt-1 py-2 text-sm text-slate-400 hover:text-white transition-colors"
              >
                Use a different email
              </button>
            </div>
          )}

        <p class="mt-6 text-xs text-slate-400 text-center leading-relaxed">
          By continuing, you agree to our{" "}
          <a href="/terms" class="text-blue-400 hover:text-blue-300 underline">
            Terms of Service
          </a>{" "}
          and{" "}
          <a
            href="/privacy"
            class="text-blue-400 hover:text-blue-300 underline"
          >
            Privacy Policy
          </a>
          .
        </p>
      </div>
    </div>
  );
};
