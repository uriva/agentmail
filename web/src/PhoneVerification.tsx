import { useEffect, useState } from "preact/hooks";

// @ts-ignore: Vite injects import.meta.env at build time
const API_BASE: string = import.meta.env.VITE_API_BASE_URL ?? "";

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
  const [loading, setLoading] = useState(false);
  const [skippingWithDeposit, setSkippingWithDeposit] = useState(false);
  const [checkoutCancelled, setCheckoutCancelled] = useState(
    () => new URLSearchParams(window.location.search).get("checkout") ===
      "cancelled",
  );

  useEffect(() => {
    if (checkoutCancelled) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const startSkipPhoneDeposit = async () => {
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

  const sendPhoneCode = async () => {
    if (!phone || phone.trim().length < 7) {
      setError("Please enter a valid phone number (e.g. +1234567890)");
      return;
    }
    setLoading(true);
    setError("");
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
        throw new Error(data.error || "Failed to send SMS code");
      }
      setStep("code");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to send SMS code");
    }
    setLoading(false);
  };

  const verifyPhoneCode = async () => {
    if (!code || code.trim().length < 4) {
      setError("Please enter the verification code sent to your phone");
      return;
    }
    setLoading(true);
    setError("");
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
        throw new Error(data.error || "Invalid verification code");
      }
      onVerified();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed");
    }
    setLoading(false);
  };

  return (
    <div class="flex items-center justify-center min-h-[60vh]">
      <div class="w-full max-w-sm bg-slate-800 rounded-xl p-8 border border-slate-700">
        <div class="flex items-center space-x-3 mb-4">
          <div class="w-10 h-10 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold text-lg">
            📱
          </div>
          <div>
            <h1 class="text-xl font-bold text-white">Unlock Your Free Inbox</h1>
            <p class="text-xs text-slate-400">
              One-time SMS check (~15 seconds, no card required)
            </p>
          </div>
        </div>

        <div class="mb-4 p-3 bg-slate-900/70 border border-slate-700/80 rounded-lg text-xs text-slate-300 leading-relaxed">
          We verify one real mobile number per account to keep{" "}
          <span class="font-mono text-white">@theagentmail.net</span>{" "}
          spam-free and deliverable for every agent. Never used for marketing or
          shared.
        </div>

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

        {error && (
          <div class="mb-4 p-3 bg-red-900/30 border border-red-700 rounded-lg text-red-300 text-sm">
            {error}
          </div>
        )}

        {step === "phone"
          ? (
            <div>
              <label class="block text-sm text-slate-300 mb-1">
                Mobile Phone Number
              </label>
              <input
                type="tel"
                value={phone}
                onInput={(e) => setPhone((e.target as HTMLInputElement).value)}
                placeholder="+1234567890"
                class="w-full px-3 py-2 bg-slate-900 border border-slate-600 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 mb-4"
                onKeyDown={(e) => e.key === "Enter" && sendPhoneCode()}
              />
              <p class="text-xs text-slate-400 mb-4">
                Enter your mobile phone number with country code (e.g. +1 for
                US/Canada).
              </p>
              <button
                onClick={sendPhoneCode}
                disabled={loading || !phone}
                class="w-full py-2 px-4 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-medium transition-colors"
              >
                {loading ? "Sending SMS..." : "Send One-Time Code"}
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
                onClick={() => {
                  setStep("phone");
                  setCode("");
                }}
                class="w-full mt-2 py-2 text-sm text-slate-400 hover:text-white transition-colors"
              >
                Use a different phone number
              </button>
            </div>
          )}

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
            onClick={startSkipPhoneDeposit}
            disabled={loading || skippingWithDeposit}
            class="w-full py-2 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white rounded-lg font-medium text-sm transition-colors"
          >
            {skippingWithDeposit
              ? "Opening Stripe Checkout..."
              : "Deposit $5.00 to Skip SMS"}
          </button>
        </div>
      </div>
    </div>
  );
};
