import Stripe from "stripe";
import { db } from "../db.ts";
import { isAllowedSignupEmail } from "../security.ts";
import { captureEvent, captureOrgEvent } from "../services/posthog.ts";
import {
  applyCheckoutSession,
  createTopupCheckoutSession,
  getStripe,
} from "../services/stripe.ts";

const resolveUserId = async (req: Request): Promise<string | null> => {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  try {
    const user = await db.auth.verifyToken(authHeader.slice(7));
    return user?.id ?? null;
  } catch {
    return null;
  }
};

const createCheckout = async (
  req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const body = (await req.json().catch(() => ({}))) as {
    successUrl?: string;
    cancelUrl?: string;
  };

  const { organizations } = await db.query({
    organizations: {
      $: { where: { id: orgId } },
      billingUser: {},
    },
  });
  const org = organizations[0];
  const userEmail = org?.billingUser?.email;
  const userId = (await resolveUserId(req)) ?? org?.billingUser?.id;

  const checkoutUrl = await createTopupCheckoutSession({
    orgId,
    userId,
    userEmail,
    successUrl: body.successUrl,
    cancelUrl: body.cancelUrl,
  });

  captureOrgEvent(orgId, "checkout_started", {
    amount: 5,
    ...(userId ? { user_id: userId } : {}),
  });

  return Response.json({ data: { checkoutUrl } });
};

const validCheckoutSessionIdPattern = /^cs_(?:live|test)_[a-zA-Z0-9]+$/;

const syncCheckout = async (
  req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const { sessionId } = (await req.json().catch(() => ({}))) as {
    sessionId?: string;
  };
  if (
    typeof sessionId !== "string" ||
    !validCheckoutSessionIdPattern.test(sessionId)
  ) {
    return Response.json(
      { error: "Valid sessionId is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }

  const result = await applyCheckoutSession(sessionId, orgId);
  if (result.pending) {
    return Response.json({ data: { pending: true } }, { status: 202 });
  }
  if (!result.success) {
    return Response.json(
      {
        error: "Checkout session not completed or invalid",
        code: "PAYMENT_NOT_FOUND",
      },
      { status: 400 },
    );
  }

  const { organizations } = await db.query({
    organizations: { $: { where: { id: orgId } } },
  });
  const org = organizations[0];

  return Response.json({
    data: {
      success: true,
      balance: org?.balance ?? 0,
      alreadyApplied: result.alreadyApplied,
    },
  });
};

const getBillingBalance = async (
  _req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const { organizations } = await db.query({
    organizations: {
      $: { where: { id: orgId } },
      billingUser: {},
    },
  });
  const org = organizations[0];
  if (!org) {
    return Response.json(
      { error: "Organization not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }

  const isAdmin = Boolean(org.admin);

  return Response.json({
    data: {
      balance: org.balance ?? 0,
      admin: isAdmin,
      trialUsed: Boolean(org.trialUsed),
    },
  });
};

const handleStripeWebhook = async (req: Request): Promise<Response> => {
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!sig || !webhookSecret) {
    return Response.json(
      { error: "Missing stripe-signature or webhook secret" },
      { status: 400 },
    );
  }

  try {
    const event = await getStripe().webhooks.constructEventAsync(
      body,
      sig,
      webhookSecret,
    );
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      await applyCheckoutSession(session.id);
    }
    return Response.json({ received: true });
  } catch (err: unknown) {
    console.error("[stripe-webhook] Error verifying webhook:", err);
    return Response.json(
      { error: "Webhook signature verification failed" },
      { status: 400 },
    );
  }
};

const createOnboardingCheckout = async (
  req: Request,
  _params: Record<string, string>,
  _orgId: string,
): Promise<Response> => {
  const userId = await resolveUserId(req);
  if (!userId) {
    return Response.json(
      { error: "Invalid or missing authorization", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }

  const { $users: users } = await db.query({
    $users: { $: { where: { id: userId } } },
  });
  const userRecord = users[0];
  if (!userRecord || !isAllowedSignupEmail(userRecord.email ?? "")) {
    return Response.json(
      {
        error:
          "Disposable or reserved email domains are not allowed. Please sign in with a valid work or personal email.",
        code: "EMAIL_PROVIDER_NOT_ALLOWED",
      },
      { status: 403 },
    );
  }

  const { organizations: existing } = await db.query({
    organizations: { $: { where: { "members.id": userId } } },
  });
  const existingOrgId = existing[0]?.id;
  const body = (await req.json().catch(() => ({}))) as {
    successUrl?: string;
    cancelUrl?: string;
  };

  const checkoutUrl = await createTopupCheckoutSession({
    orgId: existingOrgId,
    userId,
    userEmail: userRecord.email,
    successUrl: body.successUrl,
    cancelUrl: body.cancelUrl,
  });

  const checkoutProps = {
    amount: 5,
    source: "skip_phone_verification",
    user_id: userId,
  };
  existingOrgId
    ? captureOrgEvent(existingOrgId, "checkout_started", checkoutProps)
    : captureEvent(userId, "checkout_started", checkoutProps);

  return Response.json({ data: { checkoutUrl } });
};

const syncOnboardingCheckout = async (
  req: Request,
  _params: Record<string, string>,
  _orgId: string,
): Promise<Response> => {
  const userId = await resolveUserId(req);
  if (!userId) {
    return Response.json(
      { error: "Invalid or missing authorization", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }

  const { sessionId } = (await req.json().catch(() => ({}))) as {
    sessionId?: string;
  };
  if (
    typeof sessionId !== "string" ||
    !validCheckoutSessionIdPattern.test(sessionId)
  ) {
    return Response.json(
      { error: "Valid sessionId is required", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }

  const result = await applyCheckoutSession(sessionId, undefined, userId);
  if (result.pending) {
    return Response.json({ data: { pending: true } }, { status: 202 });
  }
  if (!result.success || !result.orgId) {
    return Response.json(
      {
        error: "Checkout session not completed or invalid",
        code: "PAYMENT_NOT_FOUND",
      },
      { status: 400 },
    );
  }

  return Response.json({
    data: {
      success: true,
      orgId: result.orgId,
      balance: result.newBalance ?? 0,
      alreadyApplied: result.alreadyApplied,
    },
  });
};

export {
  createCheckout,
  createOnboardingCheckout,
  getBillingBalance,
  handleStripeWebhook,
  syncCheckout,
  syncOnboardingCheckout,
};
