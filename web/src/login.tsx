import { useLocation } from "preact-iso";
import { useEffect, useState } from "preact/hooks";
import { validateSignupEmail } from "../../src/signupEmail.ts";
import { auth, useAuth } from "./db.ts";
import { resendCooldownSeconds, sanitizeNextPath } from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";

export { sanitizeNextPath };

const readNextPath = (): string =>
  sanitizeNextPath(new URLSearchParams(window.location.search).get("next"));

const Login = () => {
  const { user } = useAuth();
  const { route } = useLocation();

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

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
      });
      setStep("code");
      setResendCooldown(resendCooldownSeconds);
      if (isResend) {
        setNotice("Sent a new login code to your email.");
      }
    } catch (e) {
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
      });
      route(readNextPath(), true);
      return;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid code");
    }
    setLoading(false);
  };

  return (
    <div class="flex items-center justify-center min-h-[60vh]">
      <div class="w-full max-w-sm bg-slate-800 rounded-xl p-8 border border-slate-700">
        <h1 class="text-2xl font-bold text-white mb-2">Sign in</h1>
        <p class="text-slate-400 text-sm mb-6">
          Access your AgentMail dashboard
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
                onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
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
                {loading ? "Sending..." : "Send login code"}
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
                onInput={(e) => setCode((e.target as HTMLInputElement).value)}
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
          By signing in, you agree to our{" "}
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

export { Login };
