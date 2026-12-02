import { normalizeE164Phone } from "../security.ts";

export const maxSmsOtpPricePerSegmentUsd = 0.30;

export type TwilioSmsPriceResult = {
  pricePerSegmentUsd: number;
  isoCountry: string;
};

type CachedEntry<T> = {
  value: T;
  expiresAt: number;
};

const pricingCacheTtlMs = 24 * 60 * 60 * 1000;
const isoCountryByPhoneCache = new Map<string, CachedEntry<string>>();
const smsCountryPriceCache = new Map<string, CachedEntry<number>>();

type SmsPriceResolver = (to: string) => Promise<TwilioSmsPriceResult | null>;
type StartVerificationFn = (to: string) => Promise<boolean>;

const smsPriceResolverForTestsCell: Array<SmsPriceResolver | null> = [null];
const startVerificationForTestsCell: Array<StartVerificationFn | null> = [null];

export const setSmsPriceResolverForTests = (
  resolver: SmsPriceResolver | null,
): void => {
  smsPriceResolverForTestsCell[0] = resolver;
};

export const setStartVerificationForTests = (
  fn: StartVerificationFn | null,
): void => {
  startVerificationForTestsCell[0] = fn;
};

const readCache = <T>(cache: Map<string, CachedEntry<T>>, key: string): T | null => {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
};

const writeCache = <T>(
  cache: Map<string, CachedEntry<T>>,
  key: string,
  value: T,
): void => {
  cache.set(key, { value, expiresAt: Date.now() + pricingCacheTtlMs });
};

const readTwilioConfig = () => {
  const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID") ?? "";
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN") ?? "";
  const apiKeySid = Deno.env.get("TWILIO_API_KEY_SID") || accountSid;
  const apiKeySecret = Deno.env.get("TWILIO_API_KEY_SECRET") || authToken;
  const verifyServiceSid = Deno.env.get("TWILIO_VERIFY_SERVICE_SID") ?? "";
  return {
    apiKeySid,
    apiKeySecret,
    verifyServiceSid,
    configured: Boolean(apiKeySid && apiKeySecret && verifyServiceSid),
    pricingConfigured: Boolean(apiKeySid && apiKeySecret),
  };
};

const twilioAuthHeader = (cfg: { apiKeySid: string; apiKeySecret: string }) =>
  "Basic " + btoa(`${cfg.apiKeySid}:${cfg.apiKeySecret}`);

const isDevOrTestEnv = (): boolean => {
  const env = Deno.env.get("DENO_ENV");
  return env === "development" || env === "test";
};

const lookupPhoneIsoCountry = async (
  formattedTo: string,
  cfg: { apiKeySid: string; apiKeySecret: string },
): Promise<string | null> => {
  const cached = readCache(isoCountryByPhoneCache, formattedTo);
  if (cached) return cached;
  const url = `https://pricing.twilio.com/v2/Voice/Numbers/${
    encodeURIComponent(formattedTo)
  }`;
  const response = await fetch(url, {
    headers: { Authorization: twilioAuthHeader(cfg) },
  });
  if (!response.ok) return null;
  const data: { iso_country?: unknown } = await response.json();
  const isoCountry = typeof data.iso_country === "string"
    ? data.iso_country.trim().toUpperCase()
    : "";
  if (!isoCountry) return null;
  writeCache(isoCountryByPhoneCache, formattedTo, isoCountry);
  return isoCountry;
};

const extractMaxCarrierSmsPrice = (
  outboundSmsPrices: unknown,
): number | null => {
  if (!Array.isArray(outboundSmsPrices)) return null;
  const prices = outboundSmsPrices
    .flatMap((carrier: { prices?: Array<{ current_price?: string }> }) =>
      Array.isArray(carrier?.prices)
        ? carrier.prices.map((p) => Number(p?.current_price))
        : []
    )
    .filter((n) => Number.isFinite(n) && n >= 0);
  return prices.length > 0 ? Math.max(...prices) : null;
};

const lookupSmsCountryMaxPrice = async (
  isoCountry: string,
  cfg: { apiKeySid: string; apiKeySecret: string },
): Promise<number | null> => {
  const normalizedCountry = isoCountry.trim().toUpperCase();
  const cached = readCache(smsCountryPriceCache, normalizedCountry);
  if (cached !== null) return cached;
  const url = `https://pricing.twilio.com/v1/Messaging/Countries/${
    encodeURIComponent(normalizedCountry)
  }`;
  const response = await fetch(url, {
    headers: { Authorization: twilioAuthHeader(cfg) },
  });
  if (!response.ok) return null;
  const data: { outbound_sms_prices?: unknown } = await response.json();
  const maxPrice = extractMaxCarrierSmsPrice(data.outbound_sms_prices);
  if (maxPrice === null) return null;
  writeCache(smsCountryPriceCache, normalizedCountry, maxPrice);
  return maxPrice;
};

const resolveTwilioSmsSegmentPrice = async (
  to: string,
): Promise<TwilioSmsPriceResult | null> => {
  const testResolver = smsPriceResolverForTestsCell[0];
  if (testResolver) return await testResolver(to);

  const formattedTo = normalizeE164Phone(to);
  if (!formattedTo) return null;

  const cfg = readTwilioConfig();
  if (!cfg.pricingConfigured) {
    return isDevOrTestEnv()
      ? { pricePerSegmentUsd: 0.0083, isoCountry: "US" }
      : null;
  }

  try {
    const isoCountry = await lookupPhoneIsoCountry(formattedTo, cfg);
    if (!isoCountry) return null;
    const pricePerSegmentUsd = await lookupSmsCountryMaxPrice(isoCountry, cfg);
    if (pricePerSegmentUsd === null) return null;
    return { pricePerSegmentUsd, isoCountry };
  } catch (err) {
    console.warn(
      `[twilio] SMS pricing lookup failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return null;
  }
};

const startTwilioVerification = async (to: string): Promise<boolean> => {
  const testStarter = startVerificationForTestsCell[0];
  if (testStarter) return await testStarter(to);

  const formattedTo = normalizeE164Phone(to);
  if (!formattedTo) {
    throw {
      status: 400,
      error: "Invalid phone number format",
      code: "BAD_REQUEST",
    };
  }

  const cfg = readTwilioConfig();
  if (!cfg.configured) {
    if (isDevOrTestEnv()) {
      return true;
    }
    throw {
      status: 503,
      error: "Phone verification service is temporarily unavailable",
      code: "SMS_UNAVAILABLE",
    };
  }

  const url =
    `https://verify.twilio.com/v2/Services/${cfg.verifyServiceSid}/Verifications`;
  const headers = new Headers({
    Authorization: twilioAuthHeader(cfg),
    "Content-Type": "application/x-www-form-urlencoded",
  });

  const body = new URLSearchParams({
    To: formattedTo,
    Channel: "sms",
  });

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: body.toString(),
  });

  if (!response.ok) {
    throw {
      status: 400,
      error: "SMS delivery failed. Please verify the phone number.",
      code: "SMS_FAILED",
    };
  }

  return true;
};

const checkTwilioVerification = async (
  to: string,
  code: string,
): Promise<boolean> => {
  const formattedTo = normalizeE164Phone(to);
  if (!formattedTo) return false;

  const cfg = readTwilioConfig();
  if (!cfg.configured) {
    return isDevOrTestEnv() && code === "123456";
  }

  const url =
    `https://verify.twilio.com/v2/Services/${cfg.verifyServiceSid}/VerificationCheck`;
  const headers = new Headers({
    Authorization: twilioAuthHeader(cfg),
    "Content-Type": "application/x-www-form-urlencoded",
  });

  const body = new URLSearchParams({
    To: formattedTo,
    Code: code,
  });

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: body.toString(),
  });

  if (!response.ok) {
    return false;
  }

  const result = (await response.json()) as { status?: string };
  return result?.status === "approved";
};

export {
  checkTwilioVerification,
  resolveTwilioSmsSegmentPrice,
  startTwilioVerification,
};
