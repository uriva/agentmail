import { useEffect, useRef, useState } from "preact/hooks";
import {
  clearStoredSignupIntent,
  parseSignupIntent,
  phonePrefixHint,
  readStoredSignupIntent,
  resendCooldownSeconds,
  storeSignupIntent,
  validatePhoneInput,
} from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";

export { validatePhoneInput };

// @ts-ignore: Vite injects import.meta.env at build time
const API_BASE: string = import.meta.env?.VITE_API_BASE_URL ?? "";

export type SkipSmsSource =
  | "blocked_region"
  | "error_banner"
  | "paid_intent"
  | "secondary_link";

const highCostSmsRegionPattern =
  /high[-_\s]?cost\s+sms\s+region|sms\s+verification\s+is\s+not\s+available\s+for\s+this\s+region/i;

export const isHighCostSmsRegionError = ({
  code,
  error,
}: {
  readonly code?: unknown;
  readonly error?: unknown;
}): boolean =>
  code === "HIGH_COST_SMS_REGION" ||
  (typeof error === "string" && highCostSmsRegionPattern.test(error));

const safePhoneErrorCodePattern = /^[A-Z0-9_]{1,64}$/;

export const safePhoneErrorCode = (
  rawCode: unknown,
  fallback: string,
): string =>
  typeof rawCode === "string" && safePhoneErrorCodePattern.test(rawCode)
    ? rawCode
    : fallback;

const capturePhoneEvent = (
  event: string,
  properties?: Record<string, string>,
) => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture(event, properties);
  });
};

const PaidIntentCallout = ({
  disabled,
  skippingWithDeposit,
  onSkipWithDeposit,
}: {
  disabled: boolean;
  skippingWithDeposit: boolean;
  onSkipWithDeposit: () => void;
}) => (
  <div class="mb-5 p-4 bg-emerald-950/50 border-2 border-emerald-500/60 rounded-xl shadow-md shadow-emerald-950/30">
    <div class="text-sm font-semibold text-white mb-1.5">
      Add $5 prepaid deposit (skip SMS)
    </div>
    <p class="text-xs text-emerald-100/90 leading-relaxed mb-3.5">
      Skip SMS verification and unlock signup, OTP, and activation emails
      immediately. 100% goes into your balance (5 inbox-months at $1/mo, no
      subscription).
    </p>
    <button
      type="button"
      onClick={onSkipWithDeposit}
      disabled={disabled}
      class="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-semibold text-sm transition-colors shadow-sm"
    >
      {skippingWithDeposit
        ? "Opening Stripe Checkout..."
        : "Continue with $5 prepaid deposit (skip SMS)"}
    </button>
    <p class="text-[11px] text-emerald-200/75 text-center mt-2">
      One-time payment via card or USDC &middot; never expires
    </p>
  </div>
);

const BlockedRegionCallout = ({
  disabled,
  skippingWithDeposit,
  onSkipWithDeposit,
}: {
  disabled: boolean;
  skippingWithDeposit: boolean;
  onSkipWithDeposit: () => void;
}) => (
  <div class="mb-5 p-4 bg-emerald-950/50 border-2 border-emerald-500/60 rounded-xl shadow-md shadow-emerald-950/30">
    <div class="text-sm font-semibold text-white mb-1.5">
      Continue without SMS verification
    </div>
    <p class="text-xs text-emerald-100/90 leading-relaxed mb-3.5">
      SMS verification isn&apos;t available for this country code. Your $5 goes
      100% into your balance (5 inbox-months, no subscription) and unlocks
      verification emails right away.
    </p>
    <button
      type="button"
      onClick={onSkipWithDeposit}
      disabled={disabled}
      class="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-semibold text-sm transition-colors shadow-sm"
    >
      {skippingWithDeposit
        ? "Opening Stripe Checkout..."
        : "Continue with $5 prepaid deposit (skip SMS)"}
    </button>
    <p class="text-[11px] text-emerald-200/75 text-center mt-2">
      One-time payment via card or USDC &middot; never expires
    </p>
  </div>
);

export const PhoneVerification = ({
  userToken,
  onVerified,
}: {
  userToken: string;
  onVerified: () => void;
}) => {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [error, setError] = useState("");
  const [blockedRegion, setBlockedRegion] = useState(false);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [skippingWithDeposit, setSkippingWithDeposit] = useState(false);
  const [paidIntent, setPaidIntent] = useState(
    () =>
      typeof window !== "undefined" &&
      (parseSignupIntent(window.location.search) === "paid" ||
        readStoredSignupIntent() === "paid"),
  );
  const [checkoutCancelled, setCheckoutCancelled] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("checkout") ===
        "cancelled",
  );
  const viewedRef = useRef(false);

  useEffect(() => {
    const urlHasPaidIntent =
      parseSignupIntent(window.location.search) === "paid";
    if (urlHasPaidIntent) storeSignupIntent("paid");
    if (!viewedRef.current) {
      viewedRef.current = true;
      capturePhoneEvent(
        "phone_verification_viewed",
        paidIntent ? { intent: "paid" } : undefined,
      );
      if (checkoutCancelled) {
        capturePhoneEvent("checkout_cancelled", { source: "skip_sms" });
      }
    }
    if (checkoutCancelled || urlHasPaidIntent) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(
      () => setResendCooldown((prev) => prev - 1),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const missingPlusHint = phone.trim().length > 0 &&
    !phone.trim().startsWith("+");

  const startSkipPhoneDeposit = async (source: SkipSmsSource) => {
    capturePhoneEvent("skip_sms_clicked", { source });
    setSkippingWithDeposit(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/v1/billing/onboarding-checkout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({
          successUrl:
            `${window.location.origin}/app?checkout=success&onboarding=1&session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${window.location.origin}/app?checkout=cancelled`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.data?.checkoutUrl) {
        throw new Error(data.error || "Failed to start $5 deposit checkout");
      }
      window.location.href = data.data.checkoutUrl;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to start $5 deposit checkout",
      );
      setSkippingWithDeposit(false);
    }
  };

  const sendPhoneCode = async (isResend: boolean) => {
    const validationError = validatePhoneInput(phone);
    if (validationError) {
      capturePhoneEvent("phone_input_rejected", {
        reason: validationError === phonePrefixHint
          ? "missing_plus_prefix"
          : "invalid_format",
      });
      setError(validationError);
      return;
    }
    setLoading(true);
    setError("");
    setNotice("");
    setBlockedRegion(false);
    try {
      const res = await fetch(`${API_BASE}/v1/phone/send-code`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ phone: phone.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        const isHighCost = isHighCostSmsRegionError(data);
        capturePhoneEvent("phone_code_failed", {
          code: safePhoneErrorCode(
            data?.code,
            isHighCost ? "HIGH_COST_SMS_REGION" : "SEND_FAILED",
          ),
          status: String(res.status),
          is_resend: String(isResend),
        });
        if (isHighCost) {
          setBlockedRegion(true);
          return;
        }
        setError(data.error || "Failed to send SMS code");
        return;
      }
      clearStoredSignupIntent();
      setPaidIntent(false);
      setStep("code");
      setResendCooldown(resendCooldownSeconds);
      if (isResend) {
        setNotice("Sent a new SMS verification code.");
      }
    } catch (e) {
      capturePhoneEvent("phone_code_failed", {
        code: "NETWORK_ERROR",
        is_resend: String(isResend),
      });
      setError(e instanceof Error ? e.message : "Failed to send SMS code");
    } finally {
      setLoading(false);
    }
  };

  const verifyPhoneCode = async () => {
    if (!code || code.trim().length < 4) {
      capturePhoneEvent("phone_verify_failed", { code: "CODE_TOO_SHORT" });
      setError("Please enter the verification code sent to your phone");
      return;
    }
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`${API_BASE}/v1/phone/verify-code`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ phone: phone.trim(), code: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        capturePhoneEvent("phone_verify_failed", {
          code: safePhoneErrorCode(data?.code, "VERIFY_FAILED"),
          status: String(res.status),
        });
        setError(data.error || "Invalid verification code");
        return;
      }
      clearStoredSignupIntent();
      onVerified();
    } catch (e) {
      capturePhoneEvent("phone_verify_failed", { code: "NETWORK_ERROR" });
      setError(e instanceof Error ? e.message : "Verification failed");
    } finally {
      setLoading(false);
    }
  };

  const showPaidFirst = paidIntent && !blockedRegion && step === "phone";

  return (
    <div class="flex items-center justify-center min-h-[60vh]">
      <div class="w-full max-w-md bg-slate-800 rounded-xl p-8 border border-slate-700">
        <div class="flex items-center space-x-3 mb-4">
          <div
            class={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-lg ${
              showPaidFirst
                ? "bg-emerald-500/20 text-emerald-400"
                : "bg-blue-500/20 text-blue-400"
            }`}
          >
            {showPaidFirst ? "$5" : "📱"}
          </div>
          <div>
            <h1 class="text-xl font-bold text-white">
              {showPaidFirst
                ? "Start With $5 Prepaid"
                : "Unlock Your Free Inbox"}
            </h1>
            <p class="text-xs text-slate-400">
              {showPaidFirst
                ? "Skip SMS & unlock verification/OTP emails immediately"
                : "One-time SMS check (~15 seconds, no card required)"}
            </p>
          </div>
        </div>

        {!showPaidFirst && (
          <div class="mb-4 p-3 bg-slate-900/70 border border-slate-700/80 rounded-lg text-xs text-slate-300 leading-relaxed">
            We verify one real mobile number per account to keep{" "}
            <span class="font-mono text-white">@theagentmail.net</span>{" "}
            spam-free and deliverable for every agent. Never used for marketing
            or shared.
          </div>
        )}

        {checkoutCancelled && (
          <div class="mb-4 p-3 bg-slate-900/70 border border-slate-700 rounded-lg text-slate-300 text-sm flex items-center justify-between gap-3">
            <span>Checkout cancelled — no charge was made.</span>
            <button
              type="button"
              onClick={() => setCheckoutCancelled(false)}
              class="text-slate-400 hover:text-white flex-shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {showPaidFirst && (
          <PaidIntentCallout
            disabled={loading || skippingWithDeposit}
            skippingWithDeposit={skippingWithDeposit}
            onSkipWithDeposit={() => startSkipPhoneDeposit("paid_intent")}
          />
        )}

        {blockedRegion && (
          <BlockedRegionCallout
            disabled={loading || skippingWithDeposit}
            skippingWithDeposit={skippingWithDeposit}
            onSkipWithDeposit={() => startSkipPhoneDeposit("blocked_region")}
          />
        )}

        {error && (
          <div class="mb-4 p-3 bg-red-900/30 border border-red-700 rounded-lg text-red-300 text-sm">
            <p>{error}</p>
            {!blockedRegion && !showPaidFirst && (
              <button
                type="button"
                onClick={() => startSkipPhoneDeposit("error_banner")}
                disabled={loading || skippingWithDeposit}
                class="mt-2 text-xs font-medium text-emerald-300 hover:text-emerald-200 underline disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {skippingWithDeposit
                  ? "Opening Stripe Checkout..."
                  : "Skip SMS with a $5.00 prepaid deposit →"}
              </button>
            )}
          </div>
        )}

        {notice && !error && (
          <div class="mb-4 p-3 bg-emerald-900/30 border border-emerald-700 rounded-lg text-emerald-300 text-sm">
            {notice}
          </div>
        )}

        {step === "phone"
          ? (
            <div
              class={showPaidFirst ? "pt-5 border-t border-slate-700/80" : ""}
            >
              {showPaidFirst && (
                <div class="mb-3">
                  <div class="text-xs font-medium text-slate-300 mb-1">
                    Or start with a free 30-day trial (SMS check)
                  </div>
                  <p class="text-xs text-slate-400 leading-relaxed">
                    Verify one mobile number for a free 30-day{" "}
                    <span class="font-mono text-slate-200">
                      @theagentmail.net
                    </span>{" "}
                    inbox (OTP/signup emails stay blocked until you top up $5).
                  </p>
                </div>
              )}
              <label class="block text-sm text-slate-300 mb-1">
                {blockedRegion
                  ? "Or try a different mobile number"
                  : "Mobile Phone Number"}
              </label>
              <input
                type="tel"
                value={phone}
                onInput={(e) => setPhone((e.target as HTMLInputElement).value)}
                placeholder="+14155550199"
                class="w-full px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 mb-2"
                onKeyDown={(e) => e.key === "Enter" && sendPhoneCode(false)}
              />
              <p
                class={`text-xs mb-4 ${
                  missingPlusHint ? "text-amber-300" : "text-slate-400"
                }`}
              >
                {missingPlusHint
                  ? phonePrefixHint
                  : "Enter your mobile phone number with country code (e.g. +1 for US/Canada or +44 for UK)."}
              </p>
              <button
                onClick={() => sendPhoneCode(false)}
                disabled={loading || !phone}
                class={`w-full py-2 px-4 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-medium transition-colors ${
                  blockedRegion || showPaidFirst
                    ? "bg-slate-700 hover:bg-slate-600 text-sm"
                    : "bg-blue-600 hover:bg-blue-500"
                }`}
              >
                {loading
                  ? "Sending SMS..."
                  : blockedRegion
                  ? "Try Another Number"
                  : showPaidFirst
                  ? "Send SMS Code for Free Trial"
                  : "Send One-Time Code"}
              </button>
              <p class="text-xs text-slate-400 mt-4 leading-relaxed">
                One-time SMS verification code via Twilio; standard message
                &amp; data rates may apply. By continuing, you agree to our{" "}
                <a
                  href="/terms"
                  class="text-blue-400 hover:text-blue-300 underline"
                >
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
          )
          : (
            <div>
              <p class="text-slate-400 text-sm mb-4">
                We sent a verification code to{" "}
                <span class="text-white">{phone}</span>
              </p>
              <label class="block text-sm text-slate-300 mb-1">
                SMS Verification Code
              </label>
              <input
                type="text"
                value={code}
                onInput={(e) => setCode((e.target as HTMLInputElement).value)}
                placeholder="123456"
                class="w-full px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 mb-4 text-center text-2xl tracking-widest"
                onKeyDown={(e) => e.key === "Enter" && verifyPhoneCode()}
              />
              <button
                onClick={verifyPhoneCode}
                disabled={loading || !code}
                class="w-full py-2 px-4 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-medium transition-colors"
              >
                {loading ? "Verifying..." : "Unlock Free 30-Day Inbox"}
              </button>
              <button
                type="button"
                onClick={() => sendPhoneCode(true)}
                disabled={loading || skippingWithDeposit || resendCooldown > 0}
                class="w-full mt-2 py-2 text-sm text-blue-400 hover:text-blue-300 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors"
              >
                {resendCooldown > 0
                  ? `Resend code (${resendCooldown}s)`
                  : loading
                  ? "Sending SMS..."
                  : "Resend code"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep("phone");
                  setCode("");
                  setError("");
                  setNotice("");
                  setResendCooldown(0);
                }}
                class="w-full mt-1 py-2 text-sm text-slate-400 hover:text-white transition-colors"
              >
                Use a different phone number
              </button>
            </div>
          )}

        {!blockedRegion && !showPaidFirst && (
          <div class="mt-6 pt-5 border-t border-slate-700/80">
            <div class="text-xs font-medium text-slate-300 mb-1.5">
              Prefer not to share a phone number?
            </div>
            <p class="text-xs text-slate-400 mb-3 leading-relaxed">
              Skip SMS verification with a $5 prepaid deposit via card or crypto
              (USDC). Gives you 5 mailbox-months at $1/mo (never expires) and
              unlocks OTP &amp; signup emails right away.
            </p>
            <button
              type="button"
              onClick={() => startSkipPhoneDeposit("secondary_link")}
              disabled={loading || skippingWithDeposit}
              class="w-full py-2 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-medium text-sm transition-colors"
            >
              {skippingWithDeposit
                ? "Opening Stripe Checkout..."
                : "Deposit $5.00 to Skip SMS"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
