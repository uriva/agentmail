import Stripe from "stripe";
import { db, id } from "../db.ts";
import { withKeyedLock } from "../security.ts";
import { captureOrgEvent } from "./posthog.ts";

const topupAmountDollars = 5;
const agentmailPriceId = "price_1UJ8BkHiG8UAKPQvUc3tTdJN";
const defaultSuccessUrl =
  "https://theagentmail.net/app?checkout=success&session_id={CHECKOUT_SESSION_ID}";
const defaultCancelUrl = "https://theagentmail.net/app?checkout=cancelled";
const checkoutBrandingSettings:
  Stripe.Checkout.SessionCreateParams.BrandingSettings = {
    display_name: "AgentMail",
    icon: { type: "url", url: "https://theagentmail.net/icon.png" },
  };
const checkoutCustomText: Stripe.Checkout.SessionCreateParams.CustomText = {
  submit: {
    message:
      "One-time $5 prepaid credit — no subscription, never expires, and unlocks verification & OTP emails right away.",
  },
};

const stripeCell: { key: string; client: Stripe }[] = [];

export const getStripe = (): Stripe => {
  const key = Deno.env.get("STRIPE_SECRET_KEY") || "dummy_key";
  if (stripeCell[0]?.key === key) return stripeCell[0].client;
  const client = new Stripe(key);
  stripeCell[0] = { key, client };
  return client;
};

const stripe = new Proxy({} as Stripe, {
  get(_target, prop, receiver) {
    const client = getStripe();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export const resolveAllowedCheckoutReturnUrl = (
  rawUrl: string | undefined,
  fallbackUrl: string,
): string => {
  if (!rawUrl) return fallbackUrl;
  const normalized = rawUrl.replace(
    "{CHECKOUT_SESSION_ID}",
    "__CHECKOUT_SESSION_ID__",
  );
  const parsed = (() => {
    try {
      return new URL(normalized);
    } catch {
      return null;
    }
  })();
  if (
    !parsed ||
    parsed.protocol !== "https:" ||
    (parsed.hostname !== "theagentmail.net" &&
      parsed.hostname !== "www.theagentmail.net")
  ) {
    throw {
      status: 400,
      error: "Redirect URL must be on https://theagentmail.net",
      code: "INVALID_REDIRECT_URL",
    };
  }
  return parsed
    .toString()
    .replace("__CHECKOUT_SESSION_ID__", "{CHECKOUT_SESSION_ID}");
};

const createTopupCheckoutSession = async ({
  orgId,
  userId,
  userEmail,
  successUrl,
  cancelUrl,
}: {
  orgId?: string;
  userId?: string;
  userEmail?: string;
  successUrl?: string;
  cancelUrl?: string;
}): Promise<string> => {
  const validatedSuccess = resolveAllowedCheckoutReturnUrl(
    successUrl,
    defaultSuccessUrl,
  );
  const validatedCancel = resolveAllowedCheckoutReturnUrl(
    cancelUrl,
    defaultCancelUrl,
  );
  const checkoutType = orgId ? "balance_topup" : "onboarding_topup";
  const metadata: Record<string, string> = {
    ...(orgId ? { orgId } : {}),
    ...(userId ? { userId } : {}),
    product: "agentmail",
    type: checkoutType,
    amount: String(topupAmountDollars),
  };

  const session = await getStripe().checkout.sessions.create({
    branding_settings: checkoutBrandingSettings,
    custom_text: checkoutCustomText,
    customer_email: userEmail || undefined,
    client_reference_id: orgId ?? userId,
    metadata,
    payment_intent_data: {
      description: "AgentMail Prepaid Balance ($5.00)",
      metadata: {
        product: "agentmail",
        ...(orgId ? { orgId } : {}),
        ...(userId ? { userId } : {}),
      },
    },
    mode: "payment",
    line_items: [
      {
        price: agentmailPriceId,
        quantity: 1,
      },
    ],
    success_url: validatedSuccess,
    cancel_url: validatedCancel,
  });

  if (!session.url) {
    throw {
      status: 500,
      error: "Failed to generate Stripe checkout URL",
      code: "STRIPE_ERROR",
    };
  }

  return session.url;
};

const ensureOnboardingOrg = (userId: string): Promise<string | null> =>
  withKeyedLock(`onboarding-user:${userId}`, async () => {
    const { organizations: existing } = await db.query({
      organizations: { $: { where: { "members.id": userId } } },
    });
    if (existing[0]?.id) return existing[0].id;

    const { $users: users } = await db.query({
      $users: { $: { where: { id: userId } } },
    });
    const userRecord = users[0];
    if (!userRecord) return null;

    const orgId = id();
    const name = `${userRecord.email || "My"}'s Org`.slice(0, 100);
    await db.transact([
      db.tx.organizations[orgId]!.update({
        name,
        createdAt: Date.now(),
        balance: 0,
        trialUsed: true,
      }),
      db.tx.organizations[orgId]!.link({ members: userId }),
      db.tx.organizations[orgId]!.link({ billingUser: userId }),
    ]);

    captureOrgEvent(orgId, "organization_created", {
      userId,
      user_id: userId,
      name,
      skippedPhoneVerification: true,
    });
    return orgId;
  });

const applyCheckoutSession = async (
  sessionId: string,
  expectedOrgId?: string,
  expectedUserId?: string,
): Promise<{
  success: boolean;
  pending?: boolean;
  orgId?: string;
  newBalance?: number;
  alreadyApplied?: boolean;
}> => {
  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  const checkoutType = session.metadata?.type;
  const isSupportedType = !checkoutType ||
    checkoutType === "balance_topup" ||
    checkoutType === "onboarding_topup";
  if (
    session.mode !== "payment" ||
    (session.currency && session.currency.toLowerCase() !== "usd") ||
    session.metadata?.product !== "agentmail" ||
    !isSupportedType
  ) {
    return { success: false };
  }

  // Async methods (crypto/USDC, Cash App, Alipay, WeChat Pay) close the session
  // as `complete` while `payment_status` is still `unpaid`, so report those as
  // pending rather than as a failure.
  if (session.payment_status !== "paid") {
    return { success: false, pending: session.status === "complete" };
  }

  if (session.status && session.status !== "complete") {
    return { success: false };
  }

  const metaUserId = session.metadata?.userId;
  if (expectedUserId && metaUserId !== expectedUserId) {
    return { success: false };
  }

  const orgId = session.metadata?.orgId ||
    (checkoutType === "onboarding_topup" && metaUserId
      ? await ensureOnboardingOrg(metaUserId)
      : session.client_reference_id);
  if (!orgId || (expectedOrgId && orgId !== expectedOrgId)) {
    return { success: false };
  }

  return withKeyedLock(`org:${orgId}`, async () => {
    const { organizations } = await db.query({
      organizations: {
        $: { where: { id: orgId } },
        billingUser: {},
      },
    });
    const org = organizations[0];
    if (!org) {
      return { success: false };
    }

    const processed = Array.isArray(org.processedCheckoutSessions)
      ? (org.processedCheckoutSessions as string[])
      : [];

    if (processed.includes(sessionId)) {
      return {
        success: true,
        orgId,
        newBalance: org.balance ?? 0,
        alreadyApplied: true,
      };
    }

    const amountDollars = typeof session.amount_total === "number" &&
        session.amount_total >= 100
      ? Math.floor(session.amount_total / 100)
      : 0;
    if (!Number.isFinite(amountDollars) || amountDollars <= 0) {
      return { success: false };
    }

    const currentBalance = org.balance ?? 0;
    const newBalance = currentBalance + amountDollars;

    await db.transact([
      db.tx.organizations[orgId]!.update({
        balance: newBalance,
        processedCheckoutSessions: [...processed, sessionId],
      }),
    ]);

    const billingUserId = metaUserId ?? org.billingUser?.id;
    captureOrgEvent(orgId, "balance_topup", {
      amount: amountDollars,
      newBalance,
      sessionId,
      ...(billingUserId ? { user_id: billingUserId } : {}),
    });

    return {
      success: true,
      orgId,
      newBalance,
      alreadyApplied: false,
    };
  });
};

export { applyCheckoutSession, createTopupCheckoutSession, stripe };
