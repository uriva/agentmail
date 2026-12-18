import { db } from "../db.ts";
import { isPayingOrg } from "../planData.ts";
import {
  checkSlidingWindowLimit,
  isAllowedSignupEmail,
  normalizeE164Phone,
} from "../security.ts";
import { captureEvent } from "../services/posthog.ts";
import {
  checkTwilioVerification,
  maxSmsOtpPricePerSegmentUsd,
  resolveTwilioSmsSegmentPrice,
  startTwilioVerification,
} from "../services/twilio.ts";

type TokenVerifier = (token: string) => Promise<string | null>;

const tokenVerifierForTestsCell: Array<TokenVerifier | null> = [null];

export const setTokenVerifierForTests = (
  verifier: TokenVerifier | null,
): void => {
  tokenVerifierForTestsCell[0] = verifier;
};

const getUserIdFromToken = async (req: Request): Promise<string | null> => {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  const testVerifier = tokenVerifierForTestsCell[0];
  if (testVerifier) return await testVerifier(token);
  try {
    const user = await db.auth.verifyToken(token);
    return user?.id ?? null;
  } catch {
    return null;
  }
};

const isPhoneUsedByAnotherUser = async (
  normalizedPhone: string,
  currentUserId: string,
): Promise<boolean> => {
  const { $users: matchingUsers } = await db.query({
    $users: { $: { where: { phone: normalizedPhone, phoneVerified: true } } },
  });
  return matchingUsers.some((u) => u.id !== currentUserId);
};

const hourMs = 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;

export const smsSendUserHourLimit = 2;
export const smsSendUserDayLimit = 3;
export const smsSendPhoneDayLimit = 3;
export const smsSendIpHourLimit = 3;
export const smsSendIpDayLimit = 5;
export const smsSendGlobalHourLimit = 15;
export const smsSendGlobalDayLimit = 40;

const clientIpFromRequest = (req: Request): string | null => {
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || null;
};

export const highCostSmsRegionError =
  "SMS verification is not available for this region. Use the $5 prepaid deposit option below to skip SMS verification and unlock your inbox right away.";

type SmsOtpAuthResult =
  | { ok: true }
  | {
    ok: false;
    status: number;
    code: string;
    error: string;
  };

const checkSmsSendActorRateLimits = async ({
  userId,
  normalizedPhone,
  clientIp,
}: {
  userId: string;
  normalizedPhone: string;
  clientIp: string | null;
}): Promise<string | null> => {
  if (
    !await checkSlidingWindowLimit({
      key: `sms-send:${userId}`,
      maxRequests: smsSendUserHourLimit,
      windowMs: hourMs,
    }) ||
    !await checkSlidingWindowLimit({
      key: `sms-send:day:${userId}`,
      maxRequests: smsSendUserDayLimit,
      windowMs: dayMs,
    })
  ) {
    return "Too many verification SMS requests for this account. Please try again later.";
  }

  if (
    !await checkSlidingWindowLimit({
      key: `sms-send:phone:${normalizedPhone}`,
      maxRequests: smsSendPhoneDayLimit,
      windowMs: dayMs,
    })
  ) {
    return "Too many verification SMS requests for this phone number. Please try again in 24 hours.";
  }

  if (
    clientIp &&
    (!await checkSlidingWindowLimit({
      key: `sms-send:ip:hour:${clientIp}`,
      maxRequests: smsSendIpHourLimit,
      windowMs: hourMs,
    }) ||
      !await checkSlidingWindowLimit({
        key: `sms-send:ip:day:${clientIp}`,
        maxRequests: smsSendIpDayLimit,
        windowMs: dayMs,
      }))
  ) {
    return "Too many verification SMS requests from this network. Please try again later.";
  }

  return null;
};

const checkSmsSendGlobalRateLimit = async (): Promise<string | null> => {
  if (
    !await checkSlidingWindowLimit({
      key: "sms-send:global:hour",
      maxRequests: smsSendGlobalHourLimit,
      windowMs: hourMs,
    }) ||
    !await checkSlidingWindowLimit({
      key: "sms-send:global:day",
      maxRequests: smsSendGlobalDayLimit,
      windowMs: dayMs,
    })
  ) {
    return "SMS verification is temporarily unavailable. Please try again later.";
  }

  return null;
};

const checkSmsSendRateLimits = async ({
  userId,
  normalizedPhone,
  clientIp,
}: {
  userId: string;
  normalizedPhone: string;
  clientIp: string | null;
}): Promise<string | null> => {
  const actorError = await checkSmsSendActorRateLimits({
    userId,
    normalizedPhone,
    clientIp,
  });
  if (actorError) return actorError;
  return await checkSmsSendGlobalRateLimit();
};

const checkSmsOtpDestinationPrice = async ({
  userId,
  normalizedPhone,
}: {
  userId: string;
  normalizedPhone: string;
}): Promise<SmsOtpAuthResult> => {
  const pricing = await resolveTwilioSmsSegmentPrice(normalizedPhone);
  if (!pricing || pricing.pricePerSegmentUsd > maxSmsOtpPricePerSegmentUsd) {
    captureEvent(userId, "phone_code_blocked", {
      reason: "high_cost_sms_region",
      isoCountry: pricing?.isoCountry ?? null,
      pricePerSegmentUsd: pricing?.pricePerSegmentUsd ?? null,
    });
    return {
      ok: false,
      status: 403,
      code: "HIGH_COST_SMS_REGION",
      error: highCostSmsRegionError,
    };
  }
  return { ok: true };
};

const authorizeSmsOtpSend = async ({
  userId,
  normalizedPhone,
  clientIp,
}: {
  userId: string;
  normalizedPhone: string;
  clientIp: string | null;
}): Promise<SmsOtpAuthResult> => {
  const actorError = await checkSmsSendActorRateLimits({
    userId,
    normalizedPhone,
    clientIp,
  });
  if (actorError) {
    return {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      error: actorError,
    };
  }

  const priceCheck = await checkSmsOtpDestinationPrice({
    userId,
    normalizedPhone,
  });
  if (!priceCheck.ok) return priceCheck;

  const globalError = await checkSmsSendGlobalRateLimit();
  if (globalError) {
    return {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      error: globalError,
    };
  }

  return { ok: true };
};

const sendPhoneCode = async (req: Request): Promise<Response> => {
  const userId = await getUserIdFromToken(req);
  if (!userId) {
    return Response.json(
      { error: "Unauthorized", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }

  const { $users: callerRows } = await db.query({
    $users: { $: { where: { id: userId } } },
  });
  const caller = callerRows[0];
  const callerEmail = caller?.email ?? "";
  if (!isAllowedSignupEmail(callerEmail)) {
    return Response.json(
      {
        error:
          "Disposable or reserved email domains are not allowed. Please sign in with a valid work or personal email before verifying a phone number.",
        code: "EMAIL_PROVIDER_NOT_ALLOWED",
      },
      { status: 403 },
    );
  }

  if (caller?.phoneVerified) {
    return Response.json(
      {
        error: "Your account is already phone verified.",
        code: "ALREADY_VERIFIED",
      },
      { status: 409 },
    );
  }

  const body: { phone?: unknown } = await req.json();
  const normalizedPhone = typeof body.phone === "string"
    ? normalizeE164Phone(body.phone)
    : null;
  if (!normalizedPhone) {
    return Response.json(
      {
        error: "Valid international phone number (E.164) is required",
        code: "BAD_REQUEST",
      },
      { status: 400 },
    );
  }

  if (await isPhoneUsedByAnotherUser(normalizedPhone, userId)) {
    return Response.json(
      {
        error: "This phone number is already linked to another account",
        code: "PHONE_ALREADY_USED",
      },
      { status: 400 },
    );
  }

  const smsAuth = await authorizeSmsOtpSend({
    userId,
    normalizedPhone,
    clientIp: clientIpFromRequest(req),
  });
  if (!smsAuth.ok) {
    return Response.json(
      { error: smsAuth.error, code: smsAuth.code },
      { status: smsAuth.status },
    );
  }

  await startTwilioVerification(normalizedPhone);
  captureEvent(userId, "phone_code_sent", {});

  return Response.json({
    data: { success: true, message: "Verification code sent" },
  });
};

const verifyPhoneCode = async (req: Request): Promise<Response> => {
  const userId = await getUserIdFromToken(req);
  if (!userId) {
    return Response.json(
      { error: "Unauthorized", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }

  const { $users: callerRows } = await db.query({
    $users: { $: { where: { id: userId } } },
  });
  const caller = callerRows[0];
  if (!isAllowedSignupEmail(caller?.email ?? "")) {
    return Response.json(
      {
        error:
          "Disposable or reserved email domains are not allowed. Please sign in with a valid work or personal email before verifying a phone number.",
        code: "EMAIL_PROVIDER_NOT_ALLOWED",
      },
      { status: 403 },
    );
  }

  if (caller?.phoneVerified) {
    return Response.json(
      {
        error: "Your account is already phone verified.",
        code: "ALREADY_VERIFIED",
      },
      { status: 409 },
    );
  }

  if (
    !await checkSlidingWindowLimit({
      key: `sms-verify:${userId}`,
      maxRequests: 5,
      windowMs: 15 * 60 * 1000,
    })
  ) {
    return Response.json(
      {
        error: "Too many verification attempts. Please wait 15 minutes.",
        code: "RATE_LIMITED",
      },
      { status: 429 },
    );
  }

  const { phone, code } = (await req.json()) as {
    phone?: string;
    code?: string;
  };
  const normalizedPhone = typeof phone === "string"
    ? normalizeE164Phone(phone)
    : null;
  const trimmedCode = typeof code === "string" ? code.trim() : "";

  if (!normalizedPhone || !/^\d{4,10}$/.test(trimmedCode)) {
    return Response.json(
      {
        error: "Valid phone number and verification code are required",
        code: "BAD_REQUEST",
      },
      { status: 400 },
    );
  }

  if (await isPhoneUsedByAnotherUser(normalizedPhone, userId)) {
    return Response.json(
      {
        error: "This phone number is already linked to another account",
        code: "PHONE_ALREADY_USED",
      },
      { status: 400 },
    );
  }

  const isApproved = await checkTwilioVerification(
    normalizedPhone,
    trimmedCode,
  );
  if (!isApproved) {
    return Response.json(
      { error: "Invalid or expired verification code", code: "INVALID_CODE" },
      { status: 400 },
    );
  }

  await db.transact([
    db.tx.$users[userId]!.update({
      phone: normalizedPhone,
      phoneVerified: true,
    }),
  ]);

  captureEvent(userId, "phone_verified", {});

  return Response.json({
    data: { success: true, phoneVerified: true, phone: normalizedPhone },
  });
};

const getPhoneStatus = async (req: Request): Promise<Response> => {
  const userId = await getUserIdFromToken(req);
  if (!userId) {
    return Response.json(
      { error: "Unauthorized", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }

  const [{ $users: users }, { organizations }] = await Promise.all([
    db.query({ $users: { $: { where: { id: userId } } } }),
    db.query({ organizations: { $: { where: { "members.id": userId } } } }),
  ]);
  const user = users[0];
  const hasPaidOrg = organizations.some(
    (org) => Boolean(org.admin) || isPayingOrg(org),
  );

  return Response.json({
    data: {
      phone: user?.phone || null,
      phoneVerified: Boolean(user?.phoneVerified),
      hasPaidOrg,
    },
  });
};

export {
  authorizeSmsOtpSend,
  checkSmsSendRateLimits,
  getPhoneStatus,
  sendPhoneCode,
  verifyPhoneCode,
};
