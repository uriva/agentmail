import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { useAuth, useQuery } from "./db.ts";
import {
  AccountMessagesList,
  BlockedVerificationBanner,
} from "./AccountMessagesList.tsx";
import { defaultEmailDomain, validateMailboxDraft } from "./mailboxAddress.ts";
import type { MailboxValidationResult } from "./mailboxAddress.ts";
import {
  buildMcpTestPrompt,
  closedApiKeyPanel,
  panelAfterAutoCreate,
  panelAfterCreate,
  panelAfterToggle,
} from "./apiKeyPanel.ts";
import type { ApiKeyPanel } from "./apiKeyPanel.ts";
import { CustomDomainsSection } from "./CustomDomainsSection.tsx";
import { ConnectInboxPanel } from "./ConnectInboxPanel.tsx";
import {
  buildApiKeyCurl,
  buildSelfTestEmailPayload,
  buildTestEmailMailto,
  clearStoredSignupIntent,
  defaultOrgName,
  formatSelfTestEmailStatus,
  idleSelfTestEmailState,
  parseSignupIntent,
  readStoredSignupIntent,
  selfTestEmailButtonLabel,
  shouldAutoCreateDefaultOrg,
  shouldExpandConnectInboxPanel,
  shouldShowPaidIntentTopupBanner,
  stripSignupIntentFromUrl,
  suggestMailboxLocalPart,
  testEmailSubject,
} from "./onboardingUx.ts";
import type {
  SelfTestEmailSource,
  SelfTestEmailState,
  SendEmailPayload,
} from "./onboardingUx.ts";
import { PhoneVerification } from "./PhoneVerification.tsx";
import { getPosthog } from "./posthog.ts";
import {
  computeRenewalShortfall,
  formatDollars,
  formatRenewalBreakdown,
  pluralize,
  upcomingRenewalBannerWindowMs,
} from "../../src/billingRenewal.ts";
import { isPayingOrg, planDetails } from "../../src/planData.ts";

// @ts-ignore: Vite injects import.meta.env at build time
const API_BASE: string = import.meta.env?.VITE_API_BASE_URL ?? "";

const apiHeaders = (userToken: string, orgId: string) => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${userToken}`,
  "X-Org-Id": orgId,
});

type SendAccountMessageResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly code: string };

const sendAccountMessage = async ({
  accountId,
  userToken,
  orgId,
  payload,
}: {
  readonly accountId: string;
  readonly userToken: string;
  readonly orgId: string;
  readonly payload: SendEmailPayload;
}): Promise<SendAccountMessageResult> => {
  try {
    const res = await fetch(
      `${API_BASE}/v1/accounts/${accountId}/messages`,
      {
        method: "POST",
        headers: apiHeaders(userToken, orgId),
        body: JSON.stringify(payload),
      },
    );
    if (res.ok) return { ok: true };
    const body = await res.json().catch(() => ({}));
    return {
      ok: false,
      error: typeof body.error === "string" && body.error
        ? body.error
        : "Failed to send message",
      code: typeof body.code === "string" && body.code
        ? body.code
        : `HTTP_${res.status}`,
    };
  } catch (e: unknown) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Network error",
      code: "NETWORK_ERROR",
    };
  }
};

const requestTopupCheckoutUrl = async (userToken: string, orgId: string) => {
  const res = await fetch(`${API_BASE}/v1/billing/checkout`, {
    method: "POST",
    headers: apiHeaders(userToken, orgId),
    body: JSON.stringify({
      successUrl:
        `${window.location.origin}/app?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${window.location.origin}/app?checkout=cancelled`,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.data?.checkoutUrl) {
    throw new Error(json.error || "Failed to start checkout");
  }
  return json.data.checkoutUrl as string;
};

type CheckoutSyncResult = {
  data?: {
    success?: boolean;
    balance?: number;
    pending?: boolean;
    orgId?: string;
  };
  error?: string;
};

const parseSyncResponse = async (r: Response): Promise<CheckoutSyncResult> => {
  const json: CheckoutSyncResult = await r.json().catch(() => ({}));
  return r.ok
    ? json
    : { error: json.error || `HTTP ${r.status}`, data: { success: false } };
};

const postCheckoutSync = (
  path: string,
  headers: Record<string, string>,
  sessionId: string,
): Promise<CheckoutSyncResult> =>
  fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ sessionId }),
  })
    .then(parseSyncResponse)
    .catch((e: unknown) => ({
      error: e instanceof Error ? e.message : "Network error",
      data: { success: false },
    }));

const syncTopupCheckout = (
  userToken: string,
  orgId: string,
  sessionId: string,
): Promise<CheckoutSyncResult> =>
  postCheckoutSync("/v1/billing/sync", apiHeaders(userToken, orgId), sessionId);

const syncOnboardingCheckout = (
  userToken: string,
  sessionId: string,
): Promise<CheckoutSyncResult> =>
  postCheckoutSync(
    "/v1/billing/onboarding-sync",
    {
      "Content-Type": "application/json",
      Authorization: `Bearer ${userToken}`,
    },
    sessionId,
  );

type TopupCtaSource =
  | "billing_card"
  | "billing_banner"
  | "paid_intent_banner"
  | "create_account_error"
  | "frozen_mailbox"
  | "blocked_otp_banner"
  | "blocked_otp_messages"
  | "custom_domain"
  | "connect_inbox_otp";

const captureDashboardEvent = (
  event: string,
  properties: Record<string, string>,
) => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture(event, properties);
  });
};

const captureCheckoutSyncFailed = (
  flow: "topup" | "onboarding",
  reason: string,
  orgId?: string,
) =>
  captureDashboardEvent("checkout_sync_failed", {
    flow,
    reason,
    ...(orgId ? { org_id: orgId } : {}),
  });

const CheckoutSyncErrorBanner = ({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) => (
  <div class="mt-4 p-3 bg-red-950/40 border border-red-700/60 rounded-lg text-red-200 text-xs flex items-center justify-between gap-3">
    <span>
      <strong class="text-white">Payment confirmation failed:</strong>{" "}
      {message}. If your card or wallet was charged, wait a minute and refresh —
      or email{" "}
      <a
        href="mailto:support@theagentmail.net"
        class="text-blue-400 hover:underline"
      >
        support@theagentmail.net
      </a>
      .
    </span>
    <button
      type="button"
      onClick={onDismiss}
      class="text-slate-300 hover:text-white flex-shrink-0"
    >
      Dismiss
    </button>
  </div>
);

const PaidIntentTopupBanner = ({
  loading,
  error,
  onTopup,
  onDismiss,
}: {
  loading: boolean;
  error: string | null;
  onTopup: () => void;
  onDismiss: () => void;
}) => (
  <div class="p-4 bg-emerald-950/40 border-2 border-emerald-500/60 rounded-xl shadow-md shadow-emerald-950/30">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div>
        <div class="text-sm font-semibold text-white">
          Add {planDetails.topup.priceDisplay}.00 prepaid balance to unlock full
          access
        </div>
        <p class="text-xs text-emerald-100/90 mt-1 leading-relaxed">
          One-time {planDetails.topup.priceDisplay}.00 deposit (5 mailbox-months
          at {planDetails.rental.priceDisplay}/mo, never expires, no
          subscription, card or USDC) unlocks signup/OTP verification emails,{" "}
          ${planDetails.limits.customDomainMonthlyCostDollars}/mo custom
          domains, and{" "}
          {planDetails.limits.paid.sendsPerMonth.toLocaleString()} sends/mo.
        </p>
      </div>
      <div class="flex items-center gap-3 flex-shrink-0">
        <button
          type="button"
          onClick={onTopup}
          disabled={loading}
          class="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 text-white text-sm font-semibold rounded-lg transition-colors shadow-sm"
        >
          {loading
            ? "Opening Stripe..."
            : `Add ${planDetails.topup.priceDisplay}.00 Balance →`}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          class="text-xs text-slate-300 hover:text-white"
        >
          Dismiss
        </button>
      </div>
    </div>
    {error && <p class="mt-2 text-xs text-red-300">{error}</p>}
  </div>
);

// Async payment methods (USDC, Cash App, Alipay, WeChat Pay) report the session
// as still unpaid until Stripe settles it, so keep asking for a couple of minutes.
const confirmCheckoutSettlement = async (
  attempt: () => Promise<CheckoutSyncResult>,
  triesLeft: number,
): Promise<CheckoutSyncResult> => {
  const result = await attempt();
  if (!result.data?.pending || triesLeft <= 1) return result;
  await new Promise((resolve) => setTimeout(resolve, 10000));
  return confirmCheckoutSettlement(attempt, triesLeft - 1);
};

const Spinner = ({ class: className = "w-4 h-4" }: { class?: string }) => (
  <svg
    class={`animate-spin ${className}`}
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    viewBox="0 0 24 24"
  >
    <circle
      class="opacity-25"
      cx="12"
      cy="12"
      r="10"
      stroke="currentColor"
      stroke-width="4"
    />
    <path
      class="opacity-75"
      fill="currentColor"
      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
    />
  </svg>
);

const Card = ({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: ComponentChildren;
}) => (
  <div id={id} class="bg-slate-800 rounded-xl border border-slate-700 p-6">
    <h2 class="text-sm font-medium text-slate-400 uppercase tracking-wider mb-4">
      {title}
    </h2>
    {children}
  </div>
);

const StatNumber = ({
  value,
  label,
  color = "text-white",
}: {
  value: string | number;
  label: string;
  color?: string;
}) => (
  <div>
    <div class={`text-3xl font-bold ${color}`}>{value}</div>
    <div class="text-sm text-slate-400 mt-1">{label}</div>
  </div>
);

const BillingSection = ({
  orgId,
  userToken,
  isPaid: propIsPaid,
  trialAvailable: propTrialAvailable,
  refreshTrigger,
}: {
  orgId: string;
  userToken: string;
  isPaid?: boolean;
  trialAvailable?: boolean;
  refreshTrigger?: number;
}) => {
  const { data: resourceData } = useQuery({
    accounts: {
      $: { where: { "organization.id": orgId } },
    },
    domains: {
      $: { where: { "organization.id": orgId } },
    },
  });
  const [balance, setBalance] = useState<number | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [apiTrialUsed, setApiTrialUsed] = useState<boolean | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isTopupLoading, setIsTopupLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [checkoutCancelled, setCheckoutCancelled] = useState(false);
  const [checkoutPending, setCheckoutPending] = useState(false);
  const checkoutCancelledTrackedRef = useRef(false);

  const fetchBalance = async () => {
    if (!userToken || !orgId) return;
    try {
      const res = await fetch(`${API_BASE}/v1/billing/balance`, {
        headers: apiHeaders(userToken, orgId),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to load balance");
      }
      const json = await res.json();
      setBalance(json.data?.balance ?? 0);
      setIsAdmin(Boolean(json.data?.admin));
      if (typeof json.data?.trialUsed === "boolean") {
        setApiTrialUsed(json.data.trialUsed);
      }
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Error loading balance");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const checkoutStatus = urlParams.get("checkout");
    const sessionId = urlParams.get("session_id");

    if (checkoutStatus === "success" && sessionId && userToken && orgId) {
      window.history.replaceState({}, "", window.location.pathname);
      setCheckoutPending(true);
      confirmCheckoutSettlement(
        () => syncTopupCheckout(userToken, orgId, sessionId),
        7,
      )
        .then((res) => {
          if (res.data?.success) {
            setSyncSuccess(true);
            setSyncError(null);
            setBalance(res.data.balance ?? 0);
            setTimeout(() => setSyncSuccess(false), 5000);
          } else {
            const reason = res.data?.pending
              ? "pending_timeout"
              : res.error || "sync_failed";
            setSyncError(
              res.data?.pending
                ? "Payment is still settling with Stripe"
                : res.error || "Could not confirm your payment yet",
            );
            captureCheckoutSyncFailed("topup", reason, orgId);
          }
          fetchBalance();
        })
        .catch((err: unknown) => {
          const reason = err instanceof Error
            ? err.message
            : "Could not confirm your payment";
          setSyncError(reason);
          captureCheckoutSyncFailed("topup", reason, orgId);
          console.error(err);
        })
        .finally(() => setCheckoutPending(false));
    } else if (checkoutStatus === "cancelled") {
      setCheckoutCancelled(true);
      if (!checkoutCancelledTrackedRef.current) {
        checkoutCancelledTrackedRef.current = true;
        captureDashboardEvent("checkout_cancelled", {
          org_id: orgId,
          source: "topup",
        });
      }
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [orgId, userToken]);

  useEffect(() => {
    setIsLoading(true);
    fetchBalance();
    const interval = setInterval(fetchBalance, 15000);
    return () => clearInterval(interval);
  }, [orgId, userToken, refreshTrigger]);

  const handleTopup = async (source: TopupCtaSource) => {
    captureDashboardEvent("topup_cta_clicked", { org_id: orgId, source });
    setIsTopupLoading(true);
    try {
      window.location.href = await requestTopupCheckoutUrl(userToken, orgId);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Checkout failed");
      setIsTopupLoading(false);
    }
  };

  if (isLoading && balance === null) {
    return (
      <Card title="Billing & Balance">
        <div class="flex items-center gap-2 text-slate-400">
          <Spinner />
          <span>Loading balance...</span>
        </div>
      </Card>
    );
  }

  const isTrialAvailable = !isAdmin &&
    (propTrialAvailable ?? (apiTrialUsed !== null ? !apiTrialUsed : false));
  const currentBalance = balance ?? 0;
  const isPaid = isAdmin || Boolean(propIsPaid) || currentBalance > 0;
  const renewalShortfall = isAdmin
    ? null
    : computeRenewalShortfall({
      balance: currentBalance,
      accounts: resourceData?.accounts ?? [],
      domains: resourceData?.domains ?? [],
      now: Date.now(),
      windowMs: upcomingRenewalBannerWindowMs,
    });
  const balanceColor = isAdmin
    ? "text-blue-400"
    : currentBalance <= 0
    ? (!isPaid ? "text-slate-300" : "text-red-400")
    : renewalShortfall
    ? "text-amber-400"
    : currentBalance > 2
    ? "text-green-400"
    : "text-yellow-400";

  return (
    <Card title="Billing & Balance">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-6 flex-1">
          <StatNumber
            value={isAdmin ? "Unlimited" : `$${currentBalance.toFixed(2)}`}
            label="Prepaid Balance"
            color={balanceColor}
          />
          <StatNumber
            value={isTrialAvailable ? "1 Free ($1/mo after)" : "$1.00"}
            label="Cost / Mailbox / Mo"
          />
          <StatNumber
            value={isAdmin
              ? "Unlimited"
              : isPaid
              ? "200/day (1k/mo)"
              : "20/day (100/mo)"}
            label="Sends Allowed"
          />
          <StatNumber
            value={isAdmin
              ? "Unlimited"
              : isPaid
              ? "200/day (1k/mo)"
              : "50/day (200/mo)"}
            label="Receives Allowed"
          />
        </div>
        {!isAdmin && (
          <div class="flex flex-col gap-2">
            <button
              onClick={() => handleTopup("billing_card")}
              disabled={isTopupLoading}
              class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 shadow-sm"
            >
              {isTopupLoading ? <Spinner /> : <span>+ Add $5.00 Balance</span>}
            </button>
            <span class="text-xs text-slate-500 text-center">
              One-time &middot; No subscription &middot; Card or USDC
            </span>
          </div>
        )}
      </div>

      {syncSuccess && (
        <div class="mt-4 p-3 bg-emerald-900/30 border border-emerald-700 rounded-lg text-emerald-300 text-sm">
          Payment successful! Your balance has been updated.
        </div>
      )}

      {syncError && (
        <CheckoutSyncErrorBanner
          message={syncError}
          onDismiss={() => setSyncError(null)}
        />
      )}

      {checkoutPending && (
        <div class="mt-4 p-3 bg-slate-800/70 border border-slate-700 rounded-lg text-slate-300 text-xs">
          Confirming your payment with Stripe. Crypto (USDC), Cash App, and
          other non-card payments can take a minute to settle — keep this tab
          open and we will credit the balance automatically.
        </div>
      )}

      {checkoutCancelled && (
        <div class="mt-4 p-3 bg-slate-800/70 border border-slate-700 rounded-lg text-slate-300 text-xs flex items-center justify-between gap-3">
          <span>
            Checkout cancelled — no charge was made. Prepaid $5 balances are
            one-time (no subscription, card or USDC, never expire). Questions?
            Email{" "}
            <a
              href="mailto:support@theagentmail.net"
              class="text-blue-400 hover:underline"
            >
              support@theagentmail.net
            </a>
            .
          </span>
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
        <div class="mt-4 text-xs text-red-400">
          {error}
        </div>
      )}

      {!isAdmin && renewalShortfall && (
        <div class="mt-4 p-3.5 bg-amber-950/40 border border-amber-600/50 rounded-lg text-amber-200 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span class="font-medium text-white">
              Upcoming renewals exceed balance:
            </span>{" "}
            {formatDollars(renewalShortfall.totalDue)} due vs{" "}
            {formatDollars(renewalShortfall.balance)} balance for{" "}
            {formatRenewalBreakdown(renewalShortfall)} renewing within 7 days
            (next in{" "}
            {pluralize(renewalShortfall.soonestDaysLeft, "day", "days")}). Top
            up now to prevent pausing.
          </div>
          <button
            type="button"
            onClick={() => handleTopup("billing_banner")}
            disabled={isTopupLoading}
            class="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white text-xs font-medium rounded-lg transition-colors flex-shrink-0"
          >
            {isTopupLoading ? "Opening Stripe..." : "Add $5.00 Balance →"}
          </button>
        </div>
      )}

      {!isAdmin && currentBalance <= 0 && !isTrialAvailable &&
        !renewalShortfall && (
        <div class="mt-4 p-3.5 bg-amber-950/40 border border-amber-600/50 rounded-lg text-amber-200 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            {isPaid
              ? (
                <>
                  <span class="font-medium text-white">
                    Balance is $0.00:
                  </span>{" "}
                  Add a one-time $5.00 prepaid top-up (card or USDC, 5
                  mailbox-months, never expires, no subscription) to keep
                  mailboxes and custom domains renewing without interruption.
                </>
              )
              : (
                <>
                  <span class="font-medium text-white">
                    Unlock full inbox &amp; OTP emails:
                  </span>{" "}
                  Your balance is $0.00. Add a one-time $5.00 prepaid top-up
                  (card or USDC, 5 mailbox-months, never expires, no
                  subscription) to unlock signup/OTP verification emails, 1,000
                  sends/mo, and prevent mailbox pausing.
                </>
              )}
          </div>
          <button
            onClick={() => handleTopup("billing_banner")}
            disabled={isTopupLoading}
            class="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white text-xs font-medium rounded-lg transition-colors flex-shrink-0"
          >
            {isTopupLoading
              ? "Opening Stripe..."
              : isPaid
              ? "Add $5.00 Balance →"
              : "Unlock for $5.00 →"}
          </button>
        </div>
      )}

      {!isAdmin && isTrialAvailable && (
        <div class="mt-4 p-3.5 bg-blue-950/40 border border-blue-500/30 rounded-lg text-blue-200 text-sm flex items-start gap-2.5">
          <span class="text-base leading-none mt-0.5">🎁</span>
          <div>
            <span class="font-medium text-white">
              Free 30-day trial available:
            </span>{" "}
            Your first mailbox is free with 20 sends/day (100/mo) and 50
            receives/day (200/mo). Upgrading to a paid account ($1/mo with $5
            deposit) increases limits to 1,000 sends & 1,000 receives/mo
            (200/day).
          </div>
        </div>
      )}

      {!isAdmin && !isTrialAvailable && !isPaid && (
        <div class="mt-4 p-3 bg-slate-800/40 border border-slate-700/60 rounded-lg text-slate-300 text-xs flex items-center gap-2">
          <span>ℹ️</span>
          <span>
            Free trial accounts include 20 sends/day (100/mo) and 50
            receives/day (200/mo). Daily limits reset at 00:00 UTC. Add a $5.00
            prepaid balance to upgrade to 1,000 sends & 1,000 receives/mo
            (200/day).
          </span>
        </div>
      )}

      {!isAdmin && isPaid && (
        <div class="mt-4 p-3 bg-slate-800/40 border border-slate-700/60 rounded-lg text-slate-300 text-xs flex items-center gap-2">
          <span>ℹ️</span>
          <span>
            Paid accounts include 1,000 sends & 1,000 receives per month per
            mailbox (capped at 200 sends/day & 200 receives/day). Daily limits
            reset at 00:00 UTC.
          </span>
        </div>
      )}
    </Card>
  );
};

type AccountUsageStats = {
  sendsToday: number;
  sendsThisMonth: number;
  receivesToday: number;
  receivesThisMonth: number;
};

const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

const fallbackMonthlySends = (
  now: number,
  acc: { sendsThisMonth?: number; sendPeriodStart?: number },
): number =>
  !acc.sendPeriodStart || now - acc.sendPeriodStart > thirtyDaysMs
    ? 0
    : (acc.sendsThisMonth ?? 0);

const countBlockedByAccount = (
  messages: readonly { readonly account?: { readonly id?: string } }[],
): Record<string, number> =>
  messages.reduce<Record<string, number>>((counts, msg) => {
    const accountId = msg.account?.id;
    return accountId
      ? { ...counts, [accountId]: (counts[accountId] ?? 0) + 1 }
      : counts;
  }, {});

const MailboxAddressField = ({
  value,
  onInput,
  onEnter,
  selectedDomain,
  onSelectDomain,
  verifiedCustomDomains,
  large,
}: {
  value: string;
  onInput: (next: string) => void;
  onEnter?: () => void;
  selectedDomain: string;
  onSelectDomain: (next: string) => void;
  verifiedCustomDomains: readonly string[];
  large: boolean;
}) => {
  const inputSizing = large
    ? "text-base px-4 py-3 font-mono"
    : "text-sm px-3 py-2";
  const domainSizing = large ? "text-base px-3.5 py-3" : "text-sm px-2.5 py-2";
  return (
    <div class="flex flex-1 min-w-0">
      <input
        type="text"
        value={value}
        onInput={(e: Event) => onInput((e.target as HTMLInputElement).value)}
        onKeyDown={(e: KeyboardEvent) => e.key === "Enter" && onEnter?.()}
        placeholder={verifiedCustomDomains.length > 0
          ? "local-part (e.g. contact)"
          : "my-agent"}
        class={`flex-1 min-w-0 bg-slate-900 border border-slate-600 text-white rounded-l-lg border-r-0 placeholder-slate-500 focus:border-blue-400 focus:outline-none ${inputSizing}`}
      />
      {verifiedCustomDomains.length > 0
        ? (
          <select
            value={selectedDomain}
            onChange={(e: Event) =>
              onSelectDomain((e.target as HTMLSelectElement).value)}
            aria-label="Mailbox domain"
            class={`bg-slate-900 border border-slate-600 text-slate-200 font-mono rounded-r-lg focus:border-blue-400 focus:outline-none ${domainSizing}`}
          >
            <option value={defaultEmailDomain}>@{defaultEmailDomain}</option>
            {verifiedCustomDomains.map((d: string) => (
              <option key={d} value={d}>@{d}</option>
            ))}
          </select>
        )
        : (
          <span
            class={`bg-slate-950/80 border border-slate-600 text-slate-300 font-mono rounded-r-lg flex items-center flex-shrink-0 ${domainSizing}`}
          >
            @{defaultEmailDomain}
          </span>
        )}
    </div>
  );
};

const CreateAccountFeedback = ({
  addressValidation,
  createError,
  isAdmin,
  topupLoading,
  onQuickTopup,
}: {
  addressValidation: MailboxValidationResult | null;
  createError: string | null;
  isAdmin?: boolean;
  topupLoading: boolean;
  onQuickTopup: () => void;
}) => (
  <>
    {addressValidation && !addressValidation.ok && (
      <div class="mt-3 text-amber-300 text-sm">
        {addressValidation.error}
      </div>
    )}
    {createError && (addressValidation?.ok ?? true) && (
      <div class="mt-3 text-red-400 text-sm flex items-center justify-between gap-3 flex-wrap">
        <span>{createError}</span>
        {!isAdmin && /balance|top up/i.test(createError) && (
          <button
            type="button"
            onClick={onQuickTopup}
            disabled={topupLoading}
            class="px-3 py-1 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white text-xs font-medium rounded-lg transition-colors flex-shrink-0"
          >
            {topupLoading ? "Opening Stripe..." : "Add $5.00 Balance →"}
          </button>
        )}
      </div>
    )}
  </>
);

const viewedZeroMailboxHeroOrgs = new Set<string>();

const ZeroMailboxHeroCard = ({
  orgId,
  newAddress,
  onAddressInput,
  selectedDomain,
  onSelectDomain,
  verifiedCustomDomains,
  addressValidation,
  creating,
  createError,
  isAdmin,
  trialAvailable,
  topupLoading,
  onCreate,
  onQuickTopup,
}: {
  orgId: string;
  newAddress: string;
  onAddressInput: (next: string) => void;
  selectedDomain: string;
  onSelectDomain: (next: string) => void;
  verifiedCustomDomains: readonly string[];
  addressValidation: MailboxValidationResult | null;
  creating: boolean;
  createError: string | null;
  isAdmin?: boolean;
  trialAvailable?: boolean;
  topupLoading: boolean;
  onCreate: () => void;
  onQuickTopup: () => void;
}) => {
  useEffect(() => {
    if (viewedZeroMailboxHeroOrgs.has(orgId)) return;
    viewedZeroMailboxHeroOrgs.add(orgId);
    captureDashboardEvent("zero_mailbox_hero_viewed", {
      org_id: orgId,
      trial_available: String(Boolean(trialAvailable)),
    });
  }, [orgId, trialAvailable]);

  const ctaLabel = creating
    ? "Creating..."
    : addressValidation?.ok
    ? `Create ${addressValidation.address}`
    : "Create your first inbox";
  const helperText = isAdmin
    ? "Unlimited admin inbox · ready to receive email in 1 second"
    : trialAvailable
    ? "Free 30-day trial · ready to receive email in 1 second"
    : "$1.00/mo from your prepaid balance · ready to receive email in 1 second";

  return (
    <div
      id="email-accounts"
      class="bg-gradient-to-br from-blue-950/90 via-slate-800 to-slate-800 rounded-xl border-2 border-blue-500/70 p-6 sm:p-8 shadow-lg shadow-blue-950/40"
    >
      <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-500/20 border border-blue-400/30 text-blue-200 text-xs font-medium mb-3">
        <span>
          {trialAvailable ? "1 free inbox included" : "1-click setup"}
        </span>
      </div>
      <h2 class="text-2xl sm:text-3xl font-bold text-white tracking-tight mb-2">
        Create your first inbox
      </h2>
      <p class="text-sm text-slate-300 mb-5 max-w-2xl">
        Keep the suggested address below or type any handle — your agent gets a
        live inbox and API key immediately.
      </p>

      <div class="flex flex-col sm:flex-row gap-3">
        <MailboxAddressField
          value={newAddress}
          onInput={onAddressInput}
          onEnter={onCreate}
          selectedDomain={selectedDomain}
          onSelectDomain={onSelectDomain}
          verifiedCustomDomains={verifiedCustomDomains}
          large={true}
        />
        <button
          type="button"
          onClick={onCreate}
          disabled={creating || !addressValidation?.ok}
          class="px-6 py-3 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-base font-semibold rounded-lg transition-colors flex-shrink-0 flex items-center justify-center gap-2 shadow-md shadow-blue-950/50"
        >
          {creating && <Spinner />}
          <span>{ctaLabel}</span>
        </button>
      </div>

      <p class="text-xs text-blue-100/80 mt-3">{helperText}</p>

      <CreateAccountFeedback
        addressValidation={addressValidation}
        createError={createError}
        isAdmin={isAdmin}
        topupLoading={topupLoading}
        onQuickTopup={onQuickTopup}
      />
    </div>
  );
};

const AccountsList = ({
  orgId,
  orgName,
  userToken,
  userEmail,
  isAdmin,
  isPaid,
  trialAvailable,
  onAccountChanged,
  requestedDomain,
}: {
  orgId: string;
  orgName?: string;
  userToken: string;
  userEmail?: string;
  isAdmin?: boolean;
  isPaid?: boolean;
  trialAvailable?: boolean;
  onAccountChanged?: () => void;
  requestedDomain?: { readonly name: string; readonly nonce: number };
}) => {
  const { isLoading, error, data, retry } = useQuery({
    accounts: {
      $: { where: { "organization.id": orgId } },
      webhooks: {},
    },
    domains: {
      $: { where: { "organization.id": orgId } },
    },
  });

  const [usageByAccount, setUsageByAccount] = useState<
    Record<string, AccountUsageStats>
  >({});
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);

  useEffect(() => {
    if (!userToken || !orgId) return;
    const controller = new AbortController();
    const fetchUsage = () => {
      fetch(`${API_BASE}/v1/accounts/usage`, {
        headers: apiHeaders(userToken, orgId),
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (!controller.signal.aborted && json?.data) {
            setUsageByAccount(json.data);
          }
        })
        .catch(() => {});
    };
    fetchUsage();
    const interval = setInterval(fetchUsage, 30000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [orgId, userToken, usageRefreshKey]);

  const [newAddress, setNewAddress] = useState("");
  const [suggestedAddress, setSuggestedAddress] = useState<string | null>(null);
  const [newlyCreatedAddress, setNewlyCreatedAddress] = useState<string | null>(
    null,
  );
  const [copiedAddressFor, setCopiedAddressFor] = useState<string | null>(null);
  const [selectedDomain, setSelectedDomain] = useState("theagentmail.net");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [sendingFor, setSendingFor] = useState<string | null>(null);
  const [webhookFor, setWebhookFor] = useState<string | null>(null);
  const [apiKeyPanel, setApiKeyPanel] = useState<ApiKeyPanel>(
    closedApiKeyPanel,
  );
  const [liveKeysByAccount, setLiveKeysByAccount] = useState<
    Record<string, string>
  >({});
  const [messagesFor, setMessagesFor] = useState<string | null>(null);
  const [selfTestByAccount, setSelfTestByAccount] = useState<
    Record<string, SelfTestEmailState>
  >({});
  const sendingSelfTestRef = useRef<Set<string>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [topupLoading, setTopupLoading] = useState(false);
  const prefilledOrgRef = useRef<string | null>(null);

  useEffect(() => {
    if (!requestedDomain) return;
    setSelectedDomain(requestedDomain.name);
    setCreateError(null);
    document.getElementById("email-accounts")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, [requestedDomain?.nonce]);

  const handleQuickTopup = async (
    source: TopupCtaSource,
    mailboxId?: string,
  ) => {
    captureDashboardEvent("topup_cta_clicked", {
      org_id: orgId,
      source,
      ...(mailboxId ? { mailbox_id: mailboxId } : {}),
    });
    setTopupLoading(true);
    try {
      window.location.href = await requestTopupCheckoutUrl(userToken, orgId);
    } catch (e: unknown) {
      setCreateError(e instanceof Error ? e.message : "Checkout failed");
      setTopupLoading(false);
    }
  };

  const handleCopyAccountAddress = async ({
    accountId,
    address,
    source,
  }: {
    accountId: string;
    address: string;
    source: "ready_panel" | "mailbox_card";
  }) => {
    getPosthog().then((posthog) => {
      if (!posthog) return;
      posthog.capture("inbox_address_copied", {
        org_id: orgId,
        mailbox_id: accountId,
        source,
      });
    });
    try {
      await navigator.clipboard.writeText(address);
      setCopiedAddressFor(`${accountId}:${source}`);
      setTimeout(() => setCopiedAddressFor(null), 2000);
    } catch {
    }
  };

  const handleReadyPanelMailtoClick = (accountId: string) => {
    getPosthog().then((posthog) => {
      if (!posthog) return;
      posthog.capture("inbox_mailto_clicked", {
        org_id: orgId,
        mailbox_id: accountId,
        source: "ready_panel",
      });
    });
  };

  const handleSendSelfTestEmail = async ({
    accountId,
    address,
    source,
  }: {
    readonly accountId: string;
    readonly address: string;
    readonly source: SelfTestEmailSource;
  }) => {
    if (sendingSelfTestRef.current.has(accountId)) return;
    sendingSelfTestRef.current.add(accountId);
    captureDashboardEvent("self_test_email_clicked", {
      org_id: orgId,
      mailbox_id: accountId,
      source,
    });
    setSelfTestByAccount((prev) => ({
      ...prev,
      [accountId]: { status: "sending" },
    }));
    const result = await sendAccountMessage({
      accountId,
      userToken,
      orgId,
      payload: buildSelfTestEmailPayload(address),
    });
    sendingSelfTestRef.current.delete(accountId);
    if (result.ok) {
      setSelfTestByAccount((prev) => ({
        ...prev,
        [accountId]: { status: "sent" },
      }));
      setMessagesFor(accountId);
      setUsageRefreshKey((k) => k + 1);
      return;
    }
    captureDashboardEvent("self_test_email_failed", {
      org_id: orgId,
      mailbox_id: accountId,
      source,
      reason: result.code,
    });
    setSelfTestByAccount((prev) => ({
      ...prev,
      [accountId]: { status: "error", message: result.error },
    }));
  };

  const handleDeleteAccount = async (accountId: string) => {
    setDeletingId(accountId);
    try {
      const res = await fetch(`${API_BASE}/v1/accounts/${accountId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userToken}`, "X-Org-Id": orgId },
      });
      if (!res.ok) {
        const err = await res.json();
        alert(err.error || "Failed to delete account");
      } else {
        onAccountChanged?.();
      }
      setConfirmDeleteId(null);
    } catch {
      alert("Failed to delete account");
    } finally {
      setDeletingId(null);
    }
  };

  const accounts = data?.accounts ?? [];

  useEffect(() => {
    if (
      isLoading ||
      !data ||
      accounts.length > 0 ||
      prefilledOrgRef.current === orgId
    ) {
      return;
    }
    prefilledOrgRef.current = orgId;
    if (!newAddress.trim() || newAddress === suggestedAddress) {
      const suggestion = suggestMailboxLocalPart(orgName);
      setSuggestedAddress(suggestion);
      setNewAddress(suggestion);
    }
  }, [isLoading, data, accounts.length, orgId, orgName]);
  const accountIds = accounts.map((a: { id: string }) => a.id).sort();
  const { data: blockedData } = useQuery(
    !isPaid && !isAdmin && accountIds.length > 0
      ? {
        messages: {
          $: {
            where: {
              "account.id": { $in: accountIds },
              status: "blocked",
            },
            fields: ["status"],
          },
          account: { $: { fields: ["id"] } },
        },
      }
      : null,
  );
  const blockedCountByAccount = countBlockedByAccount(
    blockedData?.messages ?? [],
  );

  const verifiedCustomDomains = (data?.domains ?? [])
    .filter((
      d: {
        status?: string;
        name?: string;
        isFrozen?: boolean;
        expiresAt?: number;
      },
    ) =>
      d.status === "verified" &&
      Boolean(d.name) &&
      !d.isFrozen &&
      (!d.expiresAt || d.expiresAt > Date.now())
    )
    .map((d: { name: string }) => d.name);
  const effectiveSelectedDomain = selectedDomain === defaultEmailDomain ||
      verifiedCustomDomains.includes(selectedDomain)
    ? selectedDomain
    : defaultEmailDomain;

  const addressValidation = newAddress.trim()
    ? validateMailboxDraft({
      rawAddress: newAddress,
      displayName: newDisplayName,
      selectedDomain: effectiveSelectedDomain,
      verifiedCustomDomains,
      isAdmin: Boolean(isAdmin),
    })
    : null;

  const handleCreateAccount = async () => {
    if (!addressValidation) return;
    if (!addressValidation.ok) {
      setCreateError(addressValidation.error);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const body: Record<string, string> = {
        address: addressValidation.address,
      };
      if (newDisplayName.trim()) body.displayName = newDisplayName.trim();
      const res = await fetch(`${API_BASE}/v1/accounts`, {
        method: "POST",
        headers: apiHeaders(userToken, orgId),
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to create account");
      }
      const { data: createdAccount } = await res.json();
      setNewlyCreatedAddress(createdAccount.address);
      setApiKeyPanel(panelAfterCreate(createdAccount.id));
      setMessagesFor(createdAccount.id);
      setNewAddress("");
      setNewDisplayName("");
      onAccountChanged?.();
    } catch (e: unknown) {
      setCreateError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setCreating(false);
    }
  };

  const handleHeroCreateAccount = () => {
    if (!addressValidation?.ok || creating) return;
    captureDashboardEvent("zero_mailbox_hero_create_clicked", {
      org_id: orgId,
      trial_available: String(Boolean(trialAvailable)),
      used_suggested_handle: String(
        suggestedAddress !== null && newAddress.trim() === suggestedAddress,
      ),
    });
    handleCreateAccount();
  };

  if (isLoading) return <div class="text-slate-400">Loading accounts...</div>;
  if (error) {
    return (
      <div class="text-red-400 flex items-center gap-3">
        <span>Error loading accounts: {error.message}</span>
        <button
          type="button"
          onClick={retry}
          class="text-xs px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-600 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  if (accounts.length === 0) {
    return (
      <ZeroMailboxHeroCard
        orgId={orgId}
        newAddress={newAddress}
        onAddressInput={(next) => {
          setNewAddress(next);
          setCreateError(null);
        }}
        selectedDomain={effectiveSelectedDomain}
        onSelectDomain={setSelectedDomain}
        verifiedCustomDomains={verifiedCustomDomains}
        addressValidation={addressValidation}
        creating={creating}
        createError={createError}
        isAdmin={isAdmin}
        trialAvailable={trialAvailable}
        topupLoading={topupLoading}
        onCreate={handleHeroCreateAccount}
        onQuickTopup={() => handleQuickTopup("create_account_error")}
      />
    );
  }

  const now = Date.now();

  const limits = isPaid ? planDetails.limits.paid : planDetails.limits.trial;
  const maxSendsToday = limits.sendsPerDay;
  const maxReceivesToday = limits.receivesPerDay;
  const maxSendsMonth = limits.sendsPerMonth;
  const maxReceivesMonth = limits.receivesPerMonth;

  const anyAccountOverQuota = !isAdmin &&
    accounts.some((acc) => {
      const usage = usageByAccount[acc.id];
      const sToday = usage?.sendsToday ?? 0;
      const rToday = usage?.receivesToday ?? 0;
      const rMonth = usage?.receivesThisMonth ?? 0;
      const sMonth = usage?.sendsThisMonth ?? fallbackMonthlySends(now, acc);
      return (
        sToday >= maxSendsToday ||
        rToday >= maxReceivesToday ||
        sMonth >= maxSendsMonth ||
        rMonth >= maxReceivesMonth
      );
    });

  return (
    <Card id="email-accounts" title={`Email Accounts (${accounts.length})`}>
      {anyAccountOverQuota && (
        <div class="mb-4 p-3.5 bg-red-950/40 border border-red-700/60 rounded-lg text-red-300 text-xs flex items-start gap-2.5">
          <span class="text-base leading-none mt-0.5">⚠️</span>
          <div>
            <span class="font-semibold text-white">
              Quota reached on one or more mailboxes:
            </span>{" "}
            Daily limits reset at 00:00 UTC. Incoming emails to capped mailboxes
            are dropped cleanly to preserve delivery.
          </div>
        </div>
      )}

      {trialAvailable && (
        <div class="mb-4 p-3.5 bg-gradient-to-r from-blue-950/60 to-indigo-950/40 border border-blue-500/30 rounded-lg flex items-center justify-between gap-3 text-sm">
          <div class="flex items-center gap-2.5">
            <span class="text-base">✨</span>
            <span class="text-blue-100">
              <strong class="text-white">Free Trial Available:</strong>{" "}
              Your first mailbox is completely free for 30 days (20 sends/day,
              50 receives/day, up to 100 sends & 200 receives/mo). No deposit
              required!
            </span>
          </div>
        </div>
      )}

      <div class="flex gap-2 mb-2 flex-wrap sm:flex-nowrap">
        <MailboxAddressField
          value={newAddress}
          onInput={(next) => {
            setNewAddress(next);
            setCreateError(null);
          }}
          onEnter={handleCreateAccount}
          selectedDomain={effectiveSelectedDomain}
          onSelectDomain={setSelectedDomain}
          verifiedCustomDomains={verifiedCustomDomains}
          large={false}
        />
        <input
          type="text"
          value={newDisplayName}
          onInput={(e: Event) => {
            setNewDisplayName((e.target as HTMLInputElement).value);
            setCreateError(null);
          }}
          placeholder="Display name (optional)"
          class="flex-1 bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
        />
        <button
          onClick={handleCreateAccount}
          disabled={creating || !addressValidation?.ok}
          class="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium rounded-lg transition-colors flex-shrink-0 flex items-center justify-center gap-2"
        >
          {creating && <Spinner />}
          <span>
            {creating
              ? "Creating..."
              : trialAvailable
              ? "Create free trial mailbox"
              : "Create Account"}
          </span>
        </button>
      </div>
      <p class="text-xs text-slate-400 mb-4">
        {effectiveSelectedDomain === defaultEmailDomain
          ? `Enter just the name before @${defaultEmailDomain} (e.g. my-agent). `
          : ""}
        {trialAvailable
          ? "🎉 1 mailbox free for 30 days (20 sends & 50 receives/day, up to 100 sends & 200 receives/mo). Additional mailboxes cost $1.00/month."
          : "Mailboxes cost $1.00/month from your prepaid balance (includes 1,000 sends & 1,000 receives/mo, 200/day cap)."}
      </p>
      <div class="mb-4">
        <CreateAccountFeedback
          addressValidation={addressValidation}
          createError={createError}
          isAdmin={isAdmin}
          topupLoading={topupLoading}
          onQuickTopup={() =>
            handleQuickTopup("create_account_error")}
        />
      </div>

      <div class="space-y-3">
        {accounts.map(
          (account: {
            id: string;
            address: string;
            displayName?: string;
            isFrozen?: boolean;
            expiresAt?: number;
            sendsThisMonth?: number;
            sendPeriodStart?: number;
            webhooks: {
              id: string;
              url: string;
              active: boolean;
              createdAt: number;
            }[];
            createdAt: number;
          }) => {
            const usage = usageByAccount[account.id];
            const sendsToday = usage?.sendsToday ?? 0;
            const receivesToday = usage?.receivesToday ?? 0;
            const receivesThisMonth = usage?.receivesThisMonth ?? 0;
            const sendsThisMonth = usage?.sendsThisMonth ??
              fallbackMonthlySends(now, account);

            const isOverDailySend = !isAdmin && sendsToday >= maxSendsToday;
            const isOverDailyReceive = !isAdmin &&
              receivesToday >= maxReceivesToday;
            const isOverMonthlySend = !isAdmin &&
              sendsThisMonth >= maxSendsMonth;
            const isOverMonthlyReceive = !isAdmin &&
              receivesThisMonth >= maxReceivesMonth;
            const blockedCount = blockedCountByAccount[account.id] ?? 0;
            const selfTestState = selfTestByAccount[account.id] ??
              idleSelfTestEmailState;
            const selfTestStatusMessage = formatSelfTestEmailStatus(
              selfTestState,
            );
            const canSendFromAccount = !account.isFrozen &&
              !isOverDailySend &&
              !isOverMonthlySend;

            return (
              <div key={account.id}>
                <div class="bg-slate-900 rounded-lg p-4 border border-slate-700 hover:border-slate-600 transition-colors">
                  <div class="flex items-center justify-between mb-2 flex-wrap gap-2">
                    <div class="flex items-center gap-2 flex-wrap">
                      <span class="text-white font-mono text-sm">
                        {account.address}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyAccountAddress({
                            accountId: account.id,
                            address: account.address,
                            source: "mailbox_card",
                          })}
                        class="text-xs px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-600 transition-colors"
                      >
                        {copiedAddressFor === `${account.id}:mailbox_card`
                          ? "Copied"
                          : "Copy"}
                      </button>
                      {account.displayName && (
                        <span class="text-slate-400 text-sm">
                          ({account.displayName})
                        </span>
                      )}
                      {!isPaid && !isAdmin && blockedCount > 0 && (
                        <span class="text-xs px-2 py-0.5 bg-amber-950/60 text-amber-300 rounded border border-amber-500/40 font-medium">
                          {blockedCount} blocked OTP
                        </span>
                      )}
                      {account.isFrozen
                        ? (
                          <span class="inline-flex items-center gap-2">
                            <span class="text-xs px-2 py-0.5 bg-red-900/60 text-red-300 rounded border border-red-700">
                              Paused (Balance Empty)
                            </span>
                            {!isAdmin && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleQuickTopup(
                                    "frozen_mailbox",
                                    account.id,
                                  )}
                                disabled={topupLoading}
                                class="text-xs px-2 py-0.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white font-medium rounded transition-colors"
                              >
                                {topupLoading
                                  ? "Opening..."
                                  : "Unfreeze ($5.00) →"}
                              </button>
                            )}
                          </span>
                        )
                        : account.expiresAt && account.expiresAt > 0
                        ? (
                          (() => {
                            const daysLeft = Math.max(
                              0,
                              Math.ceil(
                                (account.expiresAt - Date.now()) /
                                  (24 * 60 * 60 * 1000),
                              ),
                            );
                            return (
                              <span
                                class={`text-xs px-2 py-0.5 rounded border ${
                                  daysLeft <= 3
                                    ? "bg-amber-900/40 text-amber-300 border-amber-700"
                                    : "bg-emerald-900/30 text-emerald-300 border-emerald-800"
                                }`}
                              >
                                Active ({daysLeft}d left)
                              </span>
                            );
                          })()
                        )
                        : (
                          <span class="text-xs px-2 py-0.5 bg-blue-900/40 text-blue-300 rounded border border-blue-800">
                            Unlimited
                          </span>
                        )}
                      {isOverDailyReceive && (
                        <span class="text-xs px-2 py-0.5 bg-red-950/80 text-red-300 rounded border border-red-700">
                          ⚠️ Inbound Capped ({receivesToday}/{maxReceivesToday})
                        </span>
                      )}
                      {isOverDailySend && (
                        <span class="text-xs px-2 py-0.5 bg-red-950/80 text-red-300 rounded border border-red-700">
                          ⚠️ Outbound Capped ({sendsToday}/{maxSendsToday})
                        </span>
                      )}
                      {isOverMonthlyReceive && (
                        <span class="text-xs px-2 py-0.5 bg-red-950/80 text-red-300 rounded border border-red-700">
                          ⚠️ Monthly Inbound Limit
                        </span>
                      )}
                      {isOverMonthlySend && (
                        <span class="text-xs px-2 py-0.5 bg-red-950/80 text-red-300 rounded border border-red-700">
                          ⚠️ Monthly Outbound Limit
                        </span>
                      )}
                      <span
                        class={`text-xs font-mono ${
                          isOverDailySend || isOverMonthlySend
                            ? "text-red-400 font-medium"
                            : "text-slate-400"
                        }`}
                      >
                        📤 {isAdmin
                          ? `${sendsToday} today (${sendsThisMonth} mo sends)`
                          : `${sendsToday}/${maxSendsToday} today (${sendsThisMonth}/${maxSendsMonth} mo sends)`}
                      </span>
                      <span
                        class={`text-xs font-mono ${
                          isOverDailyReceive || isOverMonthlyReceive
                            ? "text-red-400 font-medium"
                            : "text-slate-400"
                        }`}
                      >
                        📥 {isAdmin
                          ? `${receivesToday} today (${receivesThisMonth} mo receives)`
                          : `${receivesToday}/${maxReceivesToday} today (${receivesThisMonth}/${maxReceivesMonth} mo receives)`}
                      </span>
                    </div>
                    <div class="flex items-center gap-3">
                      <span class="text-xs text-slate-500">
                        {new Date(account.createdAt).toLocaleDateString()}
                      </span>
                      <button
                        onClick={() =>
                          setSendingFor(
                            sendingFor === account.id ? null : account.id,
                          )}
                        disabled={isOverDailySend || isOverMonthlySend}
                        class="text-xs px-2 py-1 bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-700 disabled:text-slate-500 text-white rounded transition-colors"
                        title={isOverDailySend || isOverMonthlySend
                          ? "Send limit reached for today or this month"
                          : undefined}
                      >
                        {sendingFor === account.id ? "Cancel" : "Send Email"}
                      </button>
                      <button
                        onClick={() =>
                          setWebhookFor(
                            webhookFor === account.id ? null : account.id,
                          )}
                        class="text-xs px-2 py-1 bg-purple-700 hover:bg-purple-600 text-white rounded transition-colors"
                      >
                        {webhookFor === account.id ? "Cancel" : "Webhooks"}
                      </button>
                      <button
                        onClick={() => {
                          setMessagesFor(
                            messagesFor === account.id ? null : account.id,
                          );
                        }}
                        class="text-xs px-2 py-1 bg-blue-700 hover:bg-blue-600 text-white rounded transition-colors"
                      >
                        {messagesFor === account.id ? "Hide" : "Messages"}
                      </button>
                      <button
                        onClick={() =>
                          setApiKeyPanel((panel) =>
                            panelAfterToggle(account.id, panel)
                          )}
                        class="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded transition-colors"
                      >
                        {apiKeyPanel.openFor === account.id
                          ? "Cancel"
                          : "API Key"}
                      </button>
                      {confirmDeleteId === account.id
                        ? (
                          <span class="flex items-center gap-1.5 flex-wrap">
                            {!isPaid && !isAdmin && (
                              <span class="text-[11px] text-amber-300">
                                Won&apos;t reset free trial
                              </span>
                            )}
                            <button
                              onClick={() => handleDeleteAccount(account.id)}
                              disabled={deletingId === account.id}
                              class="text-xs px-2 py-1 bg-red-700 hover:bg-red-600 disabled:bg-slate-700 text-white rounded transition-colors"
                            >
                              {deletingId === account.id ? "..." : "Confirm"}
                            </button>
                            <button
                              onClick={() =>
                                setConfirmDeleteId(null)}
                              class="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded transition-colors"
                            >
                              No
                            </button>
                          </span>
                        )
                        : (
                          <button
                            onClick={() => setConfirmDeleteId(account.id)}
                            class="text-xs px-2 py-1 bg-red-900/50 hover:bg-red-800 text-red-300 rounded transition-colors"
                          >
                            Release
                          </button>
                        )}
                    </div>
                  </div>
                  {newlyCreatedAddress === account.address && (
                    <div class="mt-3 p-3 bg-emerald-950/30 border border-emerald-800/70 rounded-lg space-y-2">
                      <div class="text-emerald-300 text-sm font-medium">
                        Your inbox is ready
                      </div>
                      <div class="flex items-center gap-2 flex-wrap">
                        <code class="flex-1 min-w-0 bg-slate-950/60 text-emerald-100 px-3 py-2 rounded font-mono text-xs break-all">
                          {account.address}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            handleSendSelfTestEmail({
                              accountId: account.id,
                              address: account.address,
                              source: "ready_panel",
                            })}
                          disabled={!canSendFromAccount ||
                            selfTestState.status === "sending"}
                          class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-white text-xs font-medium rounded transition-colors flex-shrink-0"
                        >
                          {selfTestEmailButtonLabel(selfTestState.status)}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyAccountAddress({
                              accountId: account.id,
                              address: account.address,
                              source: "ready_panel",
                            })}
                          class="px-2.5 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-xs rounded transition-colors flex-shrink-0"
                        >
                          {copiedAddressFor === `${account.id}:ready_panel`
                            ? "Copied"
                            : "Copy address"}
                        </button>
                        <a
                          href={buildTestEmailMailto(account.address)}
                          onClick={() =>
                            handleReadyPanelMailtoClick(account.id)}
                          class="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs rounded transition-colors flex-shrink-0"
                        >
                          Open in mail app
                        </a>
                      </div>
                      {selfTestStatusMessage && (
                        <p
                          class={`text-xs ${
                            selfTestState.status === "error"
                              ? "text-red-400"
                              : "text-emerald-300"
                          }`}
                        >
                          {selfTestStatusMessage}
                        </p>
                      )}
                      <p class="text-xs text-slate-300">
                        Click Send test email here or send a normal email to
                        this address — messages appear live in Messages below.
                      </p>
                    </div>
                  )}
                  {!isPaid && !isAdmin && blockedCount > 0 &&
                    messagesFor !== account.id && (
                    <div class="mt-3">
                      <BlockedVerificationBanner
                        onTopup={() =>
                          handleQuickTopup(
                            "blocked_otp_banner",
                            account.id,
                          )}
                        topupLoading={topupLoading}
                      />
                    </div>
                  )}
                  <div class="flex gap-4 text-sm">
                    <span class="text-slate-400">
                      <span class="text-purple-400 font-medium">
                        {account.webhooks.length}
                      </span>{" "}
                      webhooks
                    </span>
                  </div>
                  {!account.isFrozen && (
                    <ConnectInboxPanel
                      accountId={account.id}
                      address={account.address}
                      orgId={orgId}
                      liveApiKey={liveKeysByAccount[account.id]}
                      defaultExpanded={shouldExpandConnectInboxPanel({
                        isNewlyCreated: newlyCreatedAddress === account.address,
                        isApiKeyPanelOpen: apiKeyPanel.openFor === account.id,
                      })}
                      isPaid={isPaid}
                      isAdmin={isAdmin}
                      onTopup={isAdmin ? undefined : () =>
                        handleQuickTopup("connect_inbox_otp", account.id)}
                      topupLoading={topupLoading}
                    />
                  )}
                </div>
                {sendingFor === account.id && (
                  <SendMessageForm
                    accountId={account.id}
                    fromAddress={account.address}
                    userToken={userToken}
                    orgId={orgId}
                    userEmail={userEmail}
                    onSent={() => setUsageRefreshKey((k) => k + 1)}
                    onDone={() => setSendingFor(null)}
                  />
                )}
                {webhookFor === account.id && (
                  <WebhookManager
                    accountId={account.id}
                    webhooks={account.webhooks}
                    userToken={userToken}
                    orgId={orgId}
                  />
                )}
                {apiKeyPanel.openFor === account.id && (
                  <AccountApiKey
                    accountId={account.id}
                    accountAddress={account.address}
                    userToken={userToken}
                    orgId={orgId}
                    autoCreate={apiKeyPanel.autoCreateFor === account.id}
                    onAutoCreateStarted={() =>
                      setApiKeyPanel(panelAfterAutoCreate)}
                    onLiveKeyChange={(nextKey) =>
                      setLiveKeysByAccount((prev) => {
                        if (nextKey) return { ...prev, [account.id]: nextKey };
                        const { [account.id]: _, ...rest } = prev;
                        return rest;
                      })}
                  />
                )}
                {messagesFor === account.id && (
                  <AccountMessagesList
                    accountId={account.id}
                    accountAddress={account.address}
                    orgId={orgId}
                    isPaid={isPaid}
                    onTopup={isAdmin ? undefined : () =>
                      handleQuickTopup(
                        "blocked_otp_messages",
                        account.id,
                      )}
                    topupLoading={topupLoading}
                    onSendEmail={canSendFromAccount
                      ? () => setSendingFor(account.id)
                      : undefined}
                    onSendSelfTest={canSendFromAccount
                      ? () =>
                        handleSendSelfTestEmail({
                          accountId: account.id,
                          address: account.address,
                          source: "empty_messages",
                        })
                      : undefined}
                    selfTestState={selfTestState}
                  />
                )}
              </div>
            );
          },
        )}
      </div>
    </Card>
  );
};

const WebhookManager = ({
  accountId,
  webhooks,
  userToken,
  orgId,
}: {
  accountId: string;
  webhooks: { id: string; url: string; active: boolean; createdAt: number }[];
  userToken: string;
  orgId: string;
}) => {
  const [newUrl, setNewUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [addedSecret, setAddedSecret] = useState<string | null>(null);

  const handleAdd = async () => {
    const url = newUrl.trim();
    if (!url) return;
    setAdding(true);
    setAddError(null);
    try {
      const res = await fetch(
        `${API_BASE}/v1/accounts/${accountId}/webhooks`,
        {
          method: "POST",
          headers: apiHeaders(userToken, orgId),
          body: JSON.stringify({ url }),
        },
      );
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to add webhook");
      }
      const { data } = await res.json();
      setAddedSecret(data.secret);
      setNewUrl("");
    } catch (e: unknown) {
      setAddError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (webhookId: string) => {
    setDeletingId(webhookId);
    try {
      await fetch(
        `${API_BASE}/v1/accounts/${accountId}/webhooks/${webhookId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${userToken}`, "X-Org-Id": orgId },
        },
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div class="mt-2 p-4 bg-slate-900/50 border border-slate-700 rounded-lg space-y-3">
      <div class="text-xs text-slate-400 font-medium uppercase tracking-wider">
        Webhooks
      </div>

      {addedSecret && (
        <div class="p-3 bg-emerald-900/30 border border-emerald-700 rounded-lg">
          <div class="text-emerald-300 text-sm mb-1">
            Webhook created. Save the signing secret:
          </div>
          <code class="text-emerald-200 text-xs font-mono break-all select-all">
            {addedSecret}
          </code>
          <button
            onClick={() => setAddedSecret(null)}
            class="block mt-2 text-xs text-slate-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {webhooks.length > 0 && (
        <div class="space-y-2">
          {webhooks.map((w) => (
            <div
              key={w.id}
              class="flex items-center justify-between p-2 bg-slate-900 rounded border border-slate-700"
            >
              <div class="flex items-center gap-2 min-w-0">
                <span
                  class={`w-2 h-2 rounded-full flex-shrink-0 ${
                    w.active ? "bg-green-400" : "bg-slate-500"
                  }`}
                />
                <span class="text-sm text-white font-mono truncate">
                  {w.url}
                </span>
              </div>
              <button
                onClick={() => handleDelete(w.id)}
                disabled={deletingId === w.id}
                class="text-xs text-red-400 hover:text-red-300 disabled:text-slate-600 transition-colors flex-shrink-0 ml-2"
              >
                {deletingId === w.id ? "..." : "Delete"}
              </button>
            </div>
          ))}
        </div>
      )}

      <div class="flex gap-2">
        <input
          type="text"
          value={newUrl}
          onInput={(e: Event) =>
            setNewUrl((e.target as HTMLInputElement).value)}
          placeholder="https://my-agent.example.com/inbox"
          class="flex-1 bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-purple-500 focus:outline-none"
        />
        <button
          onClick={handleAdd}
          disabled={adding || !newUrl.trim()}
          class="px-3 py-2 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium rounded-lg transition-colors flex-shrink-0"
        >
          {adding ? "Adding..." : "Add"}
        </button>
      </div>
      {addError && <div class="text-red-400 text-sm">{addError}</div>}
    </div>
  );
};

const AccountApiKey = ({
  accountId,
  accountAddress,
  userToken,
  orgId,
  autoCreate,
  onAutoCreateStarted,
  onLiveKeyChange,
}: {
  accountId: string;
  accountAddress: string;
  userToken: string;
  orgId: string;
  autoCreate: boolean;
  onAutoCreateStarted: () => void;
  onLiveKeyChange?: (key: string | null) => void;
}) => {
  const { isLoading, data } = useQuery({
    apiKeys: {
      $: { where: { "account.id": accountId } },
    },
  });

  const [creating, setCreating] = useState(false);
  const [selectedScope, setSelectedScope] = useState<"read_write" | "read">(
    "read_write",
  );
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [createdKeyScope, setCreatedKeyScope] = useState<
    "read_write" | "read"
  >("read_write");
  const [createError, setCreateError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [copiedMcpTestPrompt, setCopiedMcpTestPrompt] = useState(false);
  const [startedAsAutoCreate] = useState(autoCreate);

  const handleCreate = async () => {
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch(
        `${API_BASE}/v1/accounts/${accountId}/api-keys`,
        {
          method: "POST",
          headers: apiHeaders(userToken, orgId),
          body: JSON.stringify({
            name: selectedScope === "read"
              ? "Account key (read-only)"
              : "Account key",
            scope: selectedScope,
          }),
        },
      );
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to create API key");
      }
      const { data: keyData } = await res.json();
      setCreatedKey(keyData.key);
      setCreatedKeyScope(keyData.scope === "read" ? "read" : "read_write");
      onLiveKeyChange?.(keyData.key);
    } catch (e: unknown) {
      setCreateError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setCreating(false);
    }
  };

  useEffect(() => {
    if (!autoCreate) return;
    onAutoCreateStarted();
    handleCreate();
  }, [autoCreate]);

  const handleDelete = async (apiKeyId: string) => {
    setDeletingId(apiKeyId);
    try {
      await fetch(`${API_BASE}/v1/api-keys/${apiKeyId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userToken}`, "X-Org-Id": orgId },
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopy = async (text: string) => {
    captureDashboardEvent("api_key_copied", {
      org_id: orgId,
      mailbox_id: accountId,
      scope: createdKeyScope,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleCopyCurl = async (key: string) => {
    const cmd = buildApiKeyCurl({
      apiKey: key,
      address: accountAddress,
      scope: createdKeyScope,
    });
    captureDashboardEvent("curl_snippet_copied", {
      org_id: orgId,
      mailbox_id: accountId,
      kind: createdKeyScope === "read" ? "read" : "send_test",
      scope: createdKeyScope,
    });
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleCopyPrompt = async (key: string) => {
    captureDashboardEvent("agent_prompt_copied", {
      org_id: orgId,
      mailbox_id: accountId,
      scope: createdKeyScope,
    });
    const prompt =
      `You have your own email inbox at ${accountAddress}. Use Bearer token ${key} with the AgentMail REST API (docs: https://theagentmail.net/llms.txt) or remote MCP at https://api.theagentmail.net/mcp.`;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleCopyMcp = async (key: string) => {
    captureDashboardEvent("mcp_config_copied", {
      org_id: orgId,
      mailbox_id: accountId,
      scope: createdKeyScope,
    });
    const cmd =
      `claude mcp add --transport http agentmail https://api.theagentmail.net/mcp --header "Authorization: Bearer ${key}"`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedMcp(true);
      setTimeout(() => setCopiedMcp(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleCopyMcpTestPrompt = async () => {
    captureDashboardEvent("mcp_test_prompt_copied", {
      org_id: orgId,
      mailbox_id: accountId,
      scope: createdKeyScope,
    });
    const prompt = buildMcpTestPrompt(accountAddress, createdKeyScope);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedMcpTestPrompt(true);
      setTimeout(() => setCopiedMcpTestPrompt(false), 2000);
    } catch {
      // fallback
    }
  };

  const keys = data?.apiKeys ?? [];

  return (
    <div class="mt-2 p-4 bg-slate-900/50 border border-slate-700 rounded-lg space-y-3">
      <div class="text-xs text-slate-400 font-medium uppercase tracking-wider">
        API Key
      </div>
      {startedAsAutoCreate && creating && !createdKey && (
        <div class="text-sm text-slate-300">
          Creating a read &amp; send key for your new inbox...
        </div>
      )}

      {createdKey && (
        <div class="p-3 bg-emerald-900/30 border border-emerald-700 rounded-lg space-y-2.5">
          <div class="text-emerald-300 text-sm flex items-center gap-2 flex-wrap">
            <span>Key created. Copy it now -- it won't be shown again.</span>
            {createdKeyScope === "read" && (
              <span class="px-1.5 py-0.5 text-[11px] font-medium bg-amber-900/50 text-amber-300 border border-amber-700/60 rounded">
                Read-only
              </span>
            )}
          </div>
          <div class="flex items-center gap-2">
            <code class="flex-1 bg-slate-900 text-emerald-200 px-3 py-2 rounded font-mono text-xs break-all select-all">
              {createdKey}
            </code>
            <button
              onClick={() => handleCopy(createdKey)}
              class="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs rounded transition-colors flex-shrink-0"
            >
              {copied ? "Copied!" : "Copy Key"}
            </button>
          </div>
          <div class="pt-1 border-t border-emerald-800/60 flex items-center justify-between gap-2 flex-wrap">
            <span class="text-xs text-slate-300">
              {createdKeyScope === "read"
                ? "Test this key with curl or connect Claude Code, Hermes Agent, OpenClaw, Cursor, or OpenCode:"
                : "Send a test email with curl or connect Claude Code, Hermes Agent, OpenClaw, Cursor, or OpenCode:"}
            </span>
            <div class="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => handleCopyCurl(createdKey)}
                title={createdKeyScope === "read"
                  ? "Copy GET /v1/messages curl command with this key"
                  : `Copy POST /v1/messages curl command sending a test email to ${accountAddress}`}
                class="px-2.5 py-1 bg-teal-600 hover:bg-teal-500 text-white text-xs rounded transition-colors"
              >
                {copiedCurl ? "curl Copied!" : "Copy test curl"}
              </button>
              <button
                onClick={() => handleCopyMcp(createdKey)}
                class="px-2.5 py-1 bg-purple-600 hover:bg-purple-500 text-white text-xs rounded transition-colors"
              >
                {copiedMcp ? "MCP Copied!" : "Copy Claude MCP"}
              </button>
              <button
                onClick={handleCopyMcpTestPrompt}
                title={createdKeyScope === "read"
                  ? "Copy a ready-to-paste Claude Code prompt to list messages via MCP"
                  : `Copy a ready-to-paste Claude Code prompt to send a test email to ${accountAddress} via MCP`}
                class="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs rounded transition-colors"
              >
                {copiedMcpTestPrompt
                  ? "Test Prompt Copied!"
                  : "Copy test prompt"}
              </button>
              <button
                onClick={() => handleCopyPrompt(createdKey)}
                class="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white text-xs rounded transition-colors"
              >
                {copiedPrompt ? "Prompt Copied!" : "Copy Agent Prompt"}
              </button>
            </div>
          </div>
          <button
            onClick={() => {
              setCreatedKey(null);
              onLiveKeyChange?.(null);
            }}
            class="block text-xs text-slate-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {!isLoading && keys.length > 0 && (
        <div class="space-y-2">
          {keys.map(
            (
              k: {
                id: string;
                prefix: string;
                name: string;
                scope?: string;
                createdAt: number;
              },
            ) => (
              <div
                key={k.id}
                class="flex items-center justify-between p-2 bg-slate-900 rounded border border-slate-700"
              >
                <div class="flex items-center gap-2">
                  <span class="text-sm text-white font-mono">
                    {k.prefix}...
                  </span>
                  {k.scope === "read" && (
                    <span class="px-1.5 py-0.5 text-[11px] font-medium bg-amber-900/40 text-amber-300 border border-amber-700/60 rounded">
                      Read-only
                    </span>
                  )}
                </div>
                <button
                  onClick={() => handleDelete(k.id)}
                  disabled={deletingId === k.id}
                  class="text-xs text-red-400 hover:text-red-300 disabled:text-slate-600 transition-colors"
                >
                  {deletingId === k.id ? "..." : "Delete"}
                </button>
              </div>
            ),
          )}
        </div>
      )}

      {!isLoading && !createdKey && (
        <div class="flex items-center gap-2">
          <select
            value={selectedScope}
            onChange={(e: Event) =>
              setSelectedScope(
                (e.target as HTMLSelectElement).value === "read"
                  ? "read"
                  : "read_write",
              )}
            aria-label="API key scope"
            class="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded-lg px-2.5 py-2 focus:border-blue-500 focus:outline-none"
          >
            <option value="read_write">Read &amp; Send</option>
            <option value="read">Read-only</option>
          </select>
          <button
            onClick={handleCreate}
            disabled={creating}
            class="flex-1 px-3 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            {creating && <Spinner />}
            <span>
              {creating
                ? "Creating..."
                : keys.length > 0
                ? "Add API Key"
                : "Generate API Key"}
            </span>
          </button>
        </div>
      )}

      {createError && <div class="text-red-400 text-sm">{createError}</div>}
    </div>
  );
};

const SendMessageForm = ({
  accountId,
  fromAddress,
  userToken,
  orgId,
  userEmail,
  onSent,
  onDone,
}: {
  accountId: string;
  fromAddress: string;
  userToken: string;
  orgId: string;
  userEmail?: string;
  onSent?: () => void;
  onDone: () => void;
}) => {
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const handleSend = async () => {
    if (!to.trim() || !subject.trim()) return;
    setSending(true);
    setSendError(null);
    const result = await sendAccountMessage({
      accountId,
      userToken,
      orgId,
      payload: {
        to: to
          .split(",")
          .map((s: string) => s.trim())
          .filter(Boolean),
        subject: subject.trim(),
        text: body,
      },
    });
    setSending(false);
    if (!result.ok) {
      setSendError(result.error);
      return;
    }
    setSent(true);
    onSent?.();
    setTimeout(() => {
      setSent(false);
      onDone();
    }, 2000);
  };

  if (sent) {
    return (
      <div class="mt-2 p-3 bg-emerald-900/30 border border-emerald-700 rounded-lg text-emerald-300 text-sm">
        Message sent!
      </div>
    );
  }

  return (
    <div class="mt-2 p-4 bg-slate-900/50 border border-slate-700 rounded-lg space-y-3">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="text-xs text-slate-400">
          From: <span class="text-white font-mono">{fromAddress}</span>
        </div>
        {userEmail && !to.trim() && (
          <button
            type="button"
            onClick={() => {
              setTo(userEmail);
              if (!subject.trim()) setSubject(testEmailSubject);
            }}
            title={userEmail}
            class="text-xs px-2.5 py-1 rounded-full bg-blue-950/60 hover:bg-blue-900/70 border border-blue-700/60 text-blue-200 transition-colors"
          >
            Send to myself
          </button>
        )}
      </div>
      <input
        type="text"
        value={to}
        onInput={(e: Event) => setTo((e.target as HTMLInputElement).value)}
        placeholder="To (comma-separated emails)"
        class="w-full bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
      />
      <input
        type="text"
        value={subject}
        onInput={(e: Event) => setSubject((e.target as HTMLInputElement).value)}
        placeholder="Subject"
        class="w-full bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
      />
      <textarea
        value={body}
        onInput={(e: Event) => setBody((e.target as HTMLTextAreaElement).value)}
        placeholder="Message body"
        rows={4}
        class="w-full bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-blue-500 focus:outline-none resize-y"
      />
      {sendError && <div class="text-red-400 text-sm">{sendError}</div>}
      <div class="flex justify-end">
        <button
          onClick={handleSend}
          disabled={sending || !to.trim() || !subject.trim()}
          class="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium rounded-lg transition-colors"
        >
          {sending ? "Sending..." : "Send Message"}
        </button>
      </div>
    </div>
  );
};

const ApiKeySection = ({
  orgId,
  userToken,
}: {
  orgId: string;
  userToken: string;
}) => {
  const { isLoading, error, data } = useQuery({
    apiKeys: {
      $: { where: { "organization.id": orgId } },
      account: {},
    },
  });

  const [newKeyName, setNewKeyName] = useState("");
  const [selectedScope, setSelectedScope] = useState<"read_write" | "read">(
    "read_write",
  );
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [createdKeyScope, setCreatedKeyScope] = useState<
    "read_write" | "read"
  >("read_write");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCreate = async () => {
    const name = newKeyName.trim() || "Default";
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch(`${API_BASE}/v1/api-keys`, {
        method: "POST",
        headers: apiHeaders(userToken, orgId),
        body: JSON.stringify({ name, scope: selectedScope }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to create API key");
      }
      const { data: keyData } = await res.json();
      setCreatedKey(keyData.key);
      setCreatedKeyScope(keyData.scope === "read" ? "read" : "read_write");
      setNewKeyName("");
    } catch (e: unknown) {
      setCreateError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (apiKeyId: string) => {
    setDeletingId(apiKeyId);
    try {
      await fetch(`${API_BASE}/v1/api-keys/${apiKeyId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userToken}`, "X-Org-Id": orgId },
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopy = async (text: string) => {
    captureDashboardEvent("api_key_copied", {
      org_id: orgId,
      scope: createdKeyScope,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  if (isLoading) return <div class="text-slate-400">Loading API keys...</div>;
  if (error) return <div class="text-red-400">Error: {error.message}</div>;

  const keys = (data?.apiKeys ?? []).filter(
    (k: { account?: unknown }) => !k.account,
  );

  return (
    <Card title="Org Admin Token">
      {createdKey && (
        <div class="mb-4 p-4 bg-emerald-900/30 border border-emerald-700 rounded-lg">
          <div class="flex items-center justify-between mb-2 gap-2 flex-wrap">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-emerald-300 text-sm font-medium">
                Token created! Copy it now -- it won't be shown again.
              </span>
              <span
                class={`px-1.5 py-0.5 text-[11px] font-medium rounded border ${
                  createdKeyScope === "read"
                    ? "bg-amber-900/50 text-amber-300 border-amber-700/60"
                    : "bg-slate-800 text-slate-300 border-slate-600"
                }`}
              >
                {createdKeyScope === "read" ? "Read-only" : "Full access"}
              </span>
            </div>
            <button
              onClick={() => setCreatedKey(null)}
              class="text-slate-400 hover:text-white text-sm"
            >
              Dismiss
            </button>
          </div>
          <div class="flex items-center gap-2">
            <code class="flex-1 bg-slate-900 text-emerald-200 px-3 py-2 rounded font-mono text-sm break-all select-all">
              {createdKey}
            </code>
            <button
              onClick={() => handleCopy(createdKey)}
              class="px-3 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-sm rounded transition-colors flex-shrink-0"
            >
              {copied ? "Copied!" : "Copy"}
            </button>
          </div>
        </div>
      )}

      <div class="flex gap-2 mb-4 flex-wrap sm:flex-nowrap">
        <input
          type="text"
          value={newKeyName}
          onInput={(e: Event) =>
            setNewKeyName((e.target as HTMLInputElement).value)}
          placeholder="Token name (optional)"
          class="flex-1 min-w-0 bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
        />
        <select
          value={selectedScope}
          onChange={(e: Event) =>
            setSelectedScope(
              (e.target as HTMLSelectElement).value === "read"
                ? "read"
                : "read_write",
            )}
          aria-label="Org API key scope"
          class="bg-slate-900 border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2 focus:border-blue-500 focus:outline-none"
        >
          <option value="read_write">Full access</option>
          <option value="read">Read-only (list &amp; read messages)</option>
        </select>
        <button
          onClick={handleCreate}
          disabled={creating}
          class="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium rounded-lg transition-colors flex-shrink-0 flex items-center justify-center gap-2"
        >
          {creating && <Spinner />}
          <span>{creating ? "Creating..." : "Create Token"}</span>
        </button>
      </div>
      {createError && <div class="mb-4 text-red-400 text-sm">{createError}
      </div>}

      {keys.length === 0
        ? (
          <div class="text-slate-500 text-center py-4">
            No org admin tokens yet. Create one above to get started.
          </div>
        )
        : (
          <div class="space-y-2">
            {keys.map(
              (k: {
                id: string;
                prefix: string;
                name: string;
                scope?: string;
                createdAt: number;
                lastUsedAt?: number;
              }) => {
                const isReadOnly = k.scope === "read";
                return (
                  <div
                    key={k.id}
                    class="flex items-center justify-between p-3 bg-slate-900 rounded-lg border border-slate-700 gap-2 flex-wrap"
                  >
                    <div class="flex items-center gap-2 flex-wrap">
                      <span class="text-white text-sm font-medium">
                        {k.name}
                      </span>
                      <span class="text-slate-500 text-xs font-mono">
                        {k.prefix}...
                      </span>
                      <span
                        class={`px-1.5 py-0.5 text-[11px] font-medium rounded border ${
                          isReadOnly
                            ? "bg-amber-900/40 text-amber-300 border-amber-700/60"
                            : "bg-slate-800 text-slate-300 border-slate-700"
                        }`}
                      >
                        {isReadOnly ? "Read-only" : "Full access"}
                      </span>
                    </div>
                    <div class="flex items-center gap-3">
                      <span class="text-xs text-slate-500">
                        {k.lastUsedAt
                          ? `Last used ${
                            new Date(k.lastUsedAt).toLocaleDateString()
                          }`
                          : "Never used"}
                      </span>
                      <button
                        onClick={() => handleDelete(k.id)}
                        disabled={deletingId === k.id}
                        class="text-xs text-red-400 hover:text-red-300 disabled:text-slate-600 transition-colors"
                      >
                        {deletingId === k.id ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                  </div>
                );
              },
            )}
          </div>
        )}
    </Card>
  );
};

const MembersSection = ({
  orgId,
  userToken,
  currentUserId,
}: {
  orgId: string;
  userToken: string;
  currentUserId: string;
}) => {
  const { isLoading, data } = useQuery({
    organizations: {
      $: { where: { id: orgId } },
      members: {},
      billingUser: {},
    },
  });

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const org = data?.organizations?.[0];
  const members = org?.members ?? [];
  // @ts-ignore billingUser from query
  const billingUserId = org?.billingUser?.id;
  const isBilling = currentUserId === billingUserId;

  const handleInvite = async () => {
    const email = inviteEmail.trim().toLowerCase();
    if (!email) return;
    setInviting(true);
    setInviteError(null);
    setInviteSuccess(null);
    try {
      const res = await fetch(`${API_BASE}/v1/members`, {
        method: "POST",
        headers: apiHeaders(userToken, orgId),
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to invite member");
      }
      setInviteSuccess(`${email} added to org`);
      setInviteEmail("");
      setTimeout(() => setInviteSuccess(null), 3000);
    } catch (e: unknown) {
      setInviteError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setInviting(false);
    }
  };

  const handleRemove = async (memberId: string) => {
    setRemovingId(memberId);
    try {
      const res = await fetch(`${API_BASE}/v1/members/${memberId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userToken}`, "X-Org-Id": orgId },
      });
      if (!res.ok) {
        const err = await res.json();
        alert(err.error || "Failed to remove member");
      }
    } finally {
      setRemovingId(null);
    }
  };

  if (isLoading) return <div class="text-slate-400">Loading members...</div>;

  return (
    <Card title="Org Admins">
      {/* Invite form */}
      <div class="flex gap-2 mb-4">
        <input
          type="email"
          value={inviteEmail}
          onInput={(e: Event) =>
            setInviteEmail((e.target as HTMLInputElement).value)}
          placeholder="Email address to invite"
          class="flex-1 bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
        />
        <button
          onClick={handleInvite}
          disabled={inviting || !inviteEmail.trim()}
          class="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium rounded-lg transition-colors flex-shrink-0"
        >
          {inviting ? "Inviting..." : "Invite"}
        </button>
      </div>
      {inviteError && <div class="mb-3 text-red-400 text-sm">{inviteError}
      </div>}
      {inviteSuccess && (
        <div class="mb-3 text-emerald-400 text-sm">{inviteSuccess}</div>
      )}

      {/* Member list */}
      <div class="space-y-2">
        {members.map((m: { id: string; email: string }) => (
          <div
            key={m.id}
            class="flex items-center justify-between p-3 bg-slate-900 rounded-lg border border-slate-700"
          >
            <div class="flex items-center gap-2">
              <span class="text-white text-sm">{m.email}</span>
              {m.id === billingUserId && (
                <span class="text-xs px-2 py-0.5 bg-amber-900/50 text-amber-300 rounded">
                  billing
                </span>
              )}
              {m.id === currentUserId && (
                <span class="text-xs text-slate-500">(you)</span>
              )}
            </div>
            {isBilling && m.id !== billingUserId && (
              <button
                onClick={() => handleRemove(m.id)}
                disabled={removingId === m.id}
                class="text-xs text-red-400 hover:text-red-300 disabled:text-slate-600 transition-colors"
              >
                {removingId === m.id ? "Removing..." : "Remove"}
              </button>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
};

const OrgSwitcher = ({
  orgs,
  selectedOrgId,
  onSelect,
  userToken,
}: {
  orgs: { id: string; name: string }[];
  selectedOrgId: string | null;
  onSelect: (orgId: string) => void;
  userToken: string;
}) => {
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [saving, setSaving] = useState(false);

  if (orgs.length === 0) return null;

  const currentOrg = orgs.find((o) => o.id === selectedOrgId) ?? orgs[0];

  const startEdit = () => {
    setEditName(currentOrg.name);
    setEditing(true);
  };

  const saveRename = async () => {
    const name = editName.trim();
    if (!name || name === currentOrg.name) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`${API_BASE}/v1/organizations`, {
        method: "PATCH",
        headers: apiHeaders(userToken, currentOrg.id),
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const err = await res.json();
        alert(err.error || "Failed to rename");
      }
    } finally {
      setSaving(false);
      setEditing(false);
    }
  };

  return (
    <div class="flex items-center gap-3">
      {orgs.length > 1
        ? (
          <select
            value={selectedOrgId ?? ""}
            onChange={(e: Event) =>
              onSelect((e.target as HTMLSelectElement).value)}
            class="bg-slate-800 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 focus:border-blue-500 focus:outline-none"
          >
            {orgs.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </select>
        )
        : editing
        ? (
          <div class="flex items-center gap-2">
            <input
              type="text"
              value={editName}
              onInput={(e: Event) =>
                setEditName((e.target as HTMLInputElement).value)}
              onKeyDown={(e: KeyboardEvent) => {
                if (e.key === "Enter") saveRename();
                if (e.key === "Escape") setEditing(false);
              }}
              class="bg-slate-800 border border-slate-700 text-white text-lg font-bold rounded-lg px-3 py-1 focus:border-blue-500 focus:outline-none"
              autoFocus
            />
            <button
              onClick={saveRename}
              disabled={saving}
              class="text-xs px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors"
            >
              {saving ? "..." : "Save"}
            </button>
            <button
              onClick={() => setEditing(false)}
              class="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded transition-colors"
            >
              Cancel
            </button>
          </div>
        )
        : (
          <h1
            class="text-2xl font-bold text-white cursor-pointer hover:text-slate-300 transition-colors"
            onClick={startEdit}
            title="Click to rename"
          >
            {orgs[0].name}
          </h1>
        )}
    </div>
  );
};

const Dashboard = () => {
  const { user } = useAuth();
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [orgError, setOrgError] = useState<string | null>(null);
  const [newOrgName, setNewOrgName] = useState("");
  const [balanceRefreshKey, setBalanceRefreshKey] = useState(0);
  const [requestedDomain, setRequestedDomain] = useState<
    { name: string; nonce: number } | undefined
  >(undefined);
  const [customDomainTopupLoading, setCustomDomainTopupLoading] = useState(
    false,
  );
  const [customDomainTopupError, setCustomDomainTopupError] = useState<
    string | null
  >(null);
  const [paidIntentBanner, setPaidIntentBanner] = useState(false);
  const [paidIntentTopupLoading, setPaidIntentTopupLoading] = useState(false);
  const [paidIntentTopupError, setPaidIntentTopupError] = useState<
    string | null
  >(null);

  const userToken = user?.refresh_token ?? "";
  const [phoneVerified, setPhoneVerified] = useState<boolean | null>(null);
  const [hasPaidOrgStatus, setHasPaidOrgStatus] = useState(false);
  const [checkingPhone, setCheckingPhone] = useState(true);
  const [syncingOnboarding, setSyncingOnboarding] = useState(false);
  const [checkoutSyncError, setCheckoutSyncError] = useState<string | null>(
    null,
  );
  const autoCreateOrgAttemptedRef = useRef(false);

  useEffect(() => {
    if (!user?.id) return;
    getPosthog().then((posthog) => {
      if (!posthog) return;
      posthog.identify(user.id);
      posthog.capture("$pageview");
    });
  }, [user?.id]);

  useEffect(() => {
    if (!userToken) return;
    const urlParams = new URLSearchParams(window.location.search);
    const isOnboardingReturn = urlParams.get("checkout") === "success" &&
      urlParams.get("onboarding") === "1";
    const sessionId = urlParams.get("session_id");

    const syncIfNeeded = async () => {
      if (isOnboardingReturn && sessionId) {
        setSyncingOnboarding(true);
        try {
          const syncData = await confirmCheckoutSettlement(
            () => syncOnboardingCheckout(userToken, sessionId),
            7,
          );
          if (syncData.data?.success) {
            setHasPaidOrgStatus(true);
            setCheckoutSyncError(null);
            if (syncData.data.orgId) setSelectedOrgId(syncData.data.orgId);
          } else {
            const reason = syncData.data?.pending
              ? "pending_timeout"
              : syncData.error || "sync_failed";
            setCheckoutSyncError(
              syncData.data?.pending
                ? "Payment is still settling with Stripe"
                : syncData.error || "Could not confirm your $5.00 deposit yet",
            );
            captureCheckoutSyncFailed("onboarding", reason);
          }
        } catch (err) {
          const reason = err instanceof Error
            ? err.message
            : "Could not confirm your $5.00 deposit";
          setCheckoutSyncError(reason);
          captureCheckoutSyncFailed("onboarding", reason);
          console.error(err);
        } finally {
          window.history.replaceState({}, "", window.location.pathname);
          setSyncingOnboarding(false);
        }
      }

      try {
        const res = await fetch(`${API_BASE}/v1/phone/status`, {
          headers: { Authorization: `Bearer ${userToken}` },
        });
        const resData = await res.json();
        setPhoneVerified(Boolean(resData.data?.phoneVerified));
        if (resData.data?.hasPaidOrg) setHasPaidOrgStatus(true);
      } catch {
        setPhoneVerified(false);
      } finally {
        setCheckingPhone(false);
      }
    };

    syncIfNeeded();
  }, [userToken]);

  const { isLoading, error: orgLoadError, data, retry: retryOrgs } = useQuery(
    user?.id
      ? {
        organizations: {
          $: { where: { "members.id": user.id } },
          billingUser: {},
        },
      }
      : null,
  );

  const orgs = data?.organizations ?? [];
  const hasPaidOrg = hasPaidOrgStatus ||
    orgs.some((
      o: {
        admin?: boolean;
        balance?: number;
        processedCheckoutSessions?: unknown;
      },
    ) => Boolean(o.admin) || isPayingOrg(o));

  // Auto-select first org if none selected
  const activeOrgId =
    selectedOrgId && orgs.some((o: { id: string }) => o.id === selectedOrgId)
      ? selectedOrgId
      : orgs[0]?.id ?? null;
  const activeOrg = orgs.find((o: { id: string }) => o.id === activeOrgId);

  useEffect(() => {
    if (isLoading || checkingPhone || syncingOnboarding) return;
    if (phoneVerified === false && !hasPaidOrg) return;
    if (!activeOrg) return;

    const urlHasPaidIntent =
      parseSignupIntent(window.location.search) === "paid";
    const hasPaidIntent = urlHasPaidIntent ||
      readStoredSignupIntent() === "paid";
    const shouldShow = shouldShowPaidIntentTopupBanner({
      hasPaidIntent,
      isAdmin: Boolean(activeOrg.admin),
      balance: activeOrg.balance ?? 0,
    });

    if (hasPaidIntent) {
      clearStoredSignupIntent();
      if (urlHasPaidIntent) {
        window.history.replaceState(
          {},
          "",
          stripSignupIntentFromUrl(
            window.location.pathname,
            window.location.search,
            window.location.hash,
          ),
        );
      }
      setPaidIntentBanner(shouldShow);
    } else if (
      paidIntentBanner &&
      (Boolean(activeOrg.admin) || (activeOrg.balance ?? 0) > 0)
    ) {
      setPaidIntentBanner(false);
    }
  }, [
    isLoading,
    checkingPhone,
    syncingOnboarding,
    phoneVerified,
    hasPaidOrg,
    activeOrg?.id,
    activeOrg?.admin,
    activeOrg?.balance,
    paidIntentBanner,
  ]);

  useEffect(() => {
    setCustomDomainTopupError(null);
    setPaidIntentTopupError(null);
    if (!activeOrgId) return;
    getPosthog().then((posthog) => {
      if (typeof posthog?.group === "function") {
        posthog.group("organization", activeOrgId);
      }
    });
  }, [activeOrgId]);

  const createOrg = async (name: string) => {
    if (!user?.refresh_token) return;
    setCreatingOrg(true);
    setOrgError(null);
    try {
      const res = await fetch(`${API_BASE}/v1/organizations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user.refresh_token}`,
        },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to create organization");
      }
      const { data: orgData } = await res.json();
      setSelectedOrgId(orgData.id);
      setNewOrgName("");
    } catch (e: unknown) {
      setOrgError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleCreateOrg = () => createOrg(newOrgName.trim() || defaultOrgName);

  useEffect(() => {
    if (
      !shouldAutoCreateDefaultOrg({
        isLoadingOrgs: isLoading,
        hasOrgLoadError: Boolean(orgLoadError),
        hasOrgData: data !== undefined,
        orgCount: orgs.length,
        checkingPhone,
        syncingOnboarding,
        phoneVerified,
        hasUserToken: Boolean(userToken),
        alreadyAttempted: autoCreateOrgAttemptedRef.current,
      })
    ) {
      return;
    }
    autoCreateOrgAttemptedRef.current = true;
    createOrg(defaultOrgName);
  }, [
    isLoading,
    orgLoadError,
    data,
    orgs.length,
    checkingPhone,
    syncingOnboarding,
    phoneVerified,
    userToken,
  ]);

  if (isLoading || checkingPhone || syncingOnboarding) {
    return (
      <div class="flex items-center justify-center h-64">
        <div class="text-slate-400">
          {syncingOnboarding
            ? "Confirming your $5.00 deposit..."
            : "Loading dashboard..."}
        </div>
      </div>
    );
  }

  if (orgLoadError && !data) {
    return (
      <div class="flex flex-col items-center justify-center h-64 gap-3">
        <div class="text-red-400">
          Error loading organization: {orgLoadError.message}
        </div>
        <button
          type="button"
          onClick={retryOrgs}
          class="text-sm px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-600 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  if (phoneVerified === false && !hasPaidOrg) {
    return (
      <div class="space-y-4">
        {checkoutSyncError && (
          <CheckoutSyncErrorBanner
            message={checkoutSyncError}
            onDismiss={() => setCheckoutSyncError(null)}
          />
        )}
        <PhoneVerification
          userToken={userToken}
          onVerified={() => setPhoneVerified(true)}
        />
      </div>
    );
  }

  // No orgs yet -- auto-creating default org or manual fallback on error
  if (orgs.length === 0) {
    if (creatingOrg && !orgError) {
      return (
        <div class="flex items-center justify-center h-64 gap-3 text-slate-400">
          <Spinner />
          <span>Setting up your workspace...</span>
        </div>
      );
    }
    return (
      <div class="text-center py-16">
        {checkoutSyncError && (
          <div class="max-w-xl mx-auto mb-6 text-left">
            <CheckoutSyncErrorBanner
              message={checkoutSyncError}
              onDismiss={() => setCheckoutSyncError(null)}
            />
          </div>
        )}
        <h1 class="text-2xl font-bold text-white mb-2">Welcome to AgentMail</h1>
        <p class="text-slate-400 mb-6">
          Set up your organization to start creating email accounts for your AI
          agents.
        </p>
        <div class="flex items-center justify-center gap-2 mb-4">
          <input
            type="text"
            value={newOrgName}
            onInput={(e: Event) =>
              setNewOrgName((e.target as HTMLInputElement).value)}
            placeholder="Organization name"
            class="bg-slate-800 border border-slate-700 text-white text-sm rounded-lg px-4 py-3 placeholder-slate-500 focus:border-blue-500 focus:outline-none w-64"
          />
          <button
            onClick={handleCreateOrg}
            disabled={creatingOrg}
            class="px-6 py-3 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            {creatingOrg && <Spinner />}
            <span>{creatingOrg ? "Setting up..." : "Get Started"}</span>
          </button>
        </div>
        {orgError && <div class="mt-4 text-red-400 text-sm">{orgError}</div>}
      </div>
    );
  }

  const isOrgAdmin = Boolean(activeOrg?.admin);
  const isActiveOrgPaid = isOrgAdmin || isPayingOrg(activeOrg);
  const isTrialAvailable = !isOrgAdmin && !Boolean(activeOrg?.trialUsed);

  const handlePaidIntentTopup = async () => {
    if (!activeOrgId) return;
    captureDashboardEvent("topup_cta_clicked", {
      org_id: activeOrgId,
      source: "paid_intent_banner",
    });
    setPaidIntentTopupLoading(true);
    setPaidIntentTopupError(null);
    try {
      window.location.href = await requestTopupCheckoutUrl(
        userToken,
        activeOrgId,
      );
    } catch (e: unknown) {
      setPaidIntentTopupError(
        e instanceof Error ? e.message : "Failed to start checkout",
      );
      setPaidIntentTopupLoading(false);
    }
  };

  const handleCustomDomainTopup = async () => {
    if (!activeOrgId) return;
    captureDashboardEvent("topup_cta_clicked", {
      org_id: activeOrgId,
      source: "custom_domain",
    });
    setCustomDomainTopupLoading(true);
    setCustomDomainTopupError(null);
    try {
      window.location.href = await requestTopupCheckoutUrl(
        userToken,
        activeOrgId,
      );
    } catch (e: unknown) {
      setCustomDomainTopupError(
        e instanceof Error ? e.message : "Failed to start checkout",
      );
      setCustomDomainTopupLoading(false);
    }
  };

  return (
    <div class="space-y-6">
      <div>
        <OrgSwitcher
          orgs={orgs}
          selectedOrgId={activeOrgId}
          onSelect={setSelectedOrgId}
          userToken={userToken}
        />
        <p class="text-slate-400 text-sm mt-1">
          Dashboard &middot; Signed in as {user?.email}
        </p>
      </div>

      {checkoutSyncError && (
        <CheckoutSyncErrorBanner
          message={checkoutSyncError}
          onDismiss={() => setCheckoutSyncError(null)}
        />
      )}

      {activeOrgId && paidIntentBanner && (
        <PaidIntentTopupBanner
          loading={paidIntentTopupLoading}
          error={paidIntentTopupError}
          onTopup={handlePaidIntentTopup}
          onDismiss={() => {
            setPaidIntentBanner(false);
            setPaidIntentTopupError(null);
          }}
        />
      )}

      {activeOrgId && (
        <>
          <AccountsList
            orgId={activeOrgId}
            orgName={activeOrg?.name}
            userToken={userToken}
            userEmail={user?.email ?? undefined}
            isAdmin={isOrgAdmin}
            isPaid={isActiveOrgPaid}
            trialAvailable={isTrialAvailable}
            onAccountChanged={() => setBalanceRefreshKey((k) => k + 1)}
            requestedDomain={requestedDomain}
          />
          <CustomDomainsSection
            orgId={activeOrgId}
            userToken={userToken}
            isAdmin={isOrgAdmin}
            onCreateMailbox={(name) =>
              setRequestedDomain((prev) => ({
                name,
                nonce: (prev?.nonce ?? 0) + 1,
              }))}
            onTopup={handleCustomDomainTopup}
            topupLoading={customDomainTopupLoading}
            topupError={customDomainTopupError}
            onDismissTopupError={() => setCustomDomainTopupError(null)}
          />
          <BillingSection
            orgId={activeOrgId}
            userToken={userToken}
            isPaid={isActiveOrgPaid}
            trialAvailable={isTrialAvailable}
            refreshTrigger={balanceRefreshKey}
          />

          <div>
            <h2 class="text-lg font-semibold text-white mb-4">Admin</h2>
            <div class="space-y-6">
              <MembersSection
                orgId={activeOrgId}
                userToken={userToken}
                currentUserId={user?.id ?? ""}
              />
              <ApiKeySection orgId={activeOrgId} userToken={userToken} />
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export { Dashboard };
