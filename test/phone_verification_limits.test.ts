import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import {
  authorizeSmsOtpSend,
  checkSmsSendRateLimits,
  highCostSmsRegionError,
  sendPhoneCode,
  setTokenVerifierForTests,
  smsSendGlobalHourLimit,
  smsSendIpHourLimit,
  smsSendPhoneDayLimit,
  smsSendUserHourLimit,
} from "../src/handlers/phoneVerification.ts";
import {
  setSmsPriceResolverForTests,
  setStartVerificationForTests,
} from "../src/services/twilio.ts";

Deno.env.set("DENO_ENV", "test");

Deno.test("sendPhoneCode blocks high-cost SMS regions fail-closed without calling Twilio Verify or consuming global quota", async () => {
  const userId = id();
  await db.transact([
    db.tx.$users[userId]!.update({
      email: `verify-test-${userId}@gmail.com`,
      phoneVerified: false,
    }),
  ]);
  const token = `test-token-${userId}`;

  const sentTo: string[] = [];
  setTokenVerifierForTests((t) => Promise.resolve(t === token ? userId : null));
  setStartVerificationForTests((to) => {
    sentTo.push(to);
    return Promise.resolve(true);
  });
  setSmsPriceResolverForTests((to) => {
    if (to.startsWith("+234")) {
      return Promise.resolve({ pricePerSegmentUsd: 0.3868, isoCountry: "NG" });
    }
    if (to.startsWith("+7")) {
      return Promise.resolve(null);
    }
    if (to.startsWith("+972")) {
      return Promise.resolve({ pricePerSegmentUsd: 0.2575, isoCountry: "IL" });
    }
    return Promise.resolve({ pricePerSegmentUsd: 0.0083, isoCountry: "US" });
  });

  try {
    const highCostRes = await sendPhoneCode(
      new Request("https://api.theagentmail.net/v1/phone/send-code", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "cf-connecting-ip": "198.51.100.201",
        },
        body: JSON.stringify({ phone: "+2348000000001" }),
      }),
    );
    assertEquals(highCostRes.status, 403);
    const highCostBody = await highCostRes.json();
    assertEquals(highCostBody.code, "HIGH_COST_SMS_REGION");
    assertEquals(highCostBody.error, highCostSmsRegionError);
    assertEquals(sentTo.length, 0);

    const lookupFailResult = await authorizeSmsOtpSend({
      userId: "user-pricing-fail",
      normalizedPhone: "+79000000001",
      clientIp: "198.51.100.202",
    });
    assertEquals(lookupFailResult.ok, false);
    if (!lookupFailResult.ok) {
      assertEquals(lookupFailResult.status, 403);
      assertEquals(lookupFailResult.code, "HIGH_COST_SMS_REGION");
    }

    const allowedRes = await sendPhoneCode(
      new Request("https://api.theagentmail.net/v1/phone/send-code", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "cf-connecting-ip": "198.51.100.203",
        },
        body: JSON.stringify({ phone: "+972500000000" }),
      }),
    );
    assertEquals(allowedRes.status, 200);
    assertEquals(sentTo, ["+972500000000"]);
  } finally {
    setTokenVerifierForTests(null);
    setSmsPriceResolverForTests(null);
    setStartVerificationForTests(null);
  }
});

Deno.test("checkSmsSendRateLimits enforces per-user, per-phone, per-IP, and global limits", async () => {
  const runSeq = <T>(items: number[], fn: (idx: number) => Promise<T>) =>
    items.reduce(
      async (accP, idx) => [...(await accP), await fn(idx)],
      Promise.resolve([] as T[]),
    );

  const userResults = await runSeq(
    Array.from({ length: smsSendUserHourLimit + 1 }, (_, i) => i),
    (i) =>
      checkSmsSendRateLimits({
        userId: "user-rotating-ip",
        normalizedPhone: `+141555501${String(10 + i).padStart(2, "0")}`,
        clientIp: `198.51.100.${10 + i}`,
      }),
  );
  assertEquals(
    userResults.slice(0, smsSendUserHourLimit).every((r) => r === null),
    true,
  );
  assert(typeof userResults[smsSendUserHourLimit] === "string");

  const phoneResults = await runSeq(
    Array.from({ length: smsSendPhoneDayLimit + 1 }, (_, i) => i),
    (i) =>
      checkSmsSendRateLimits({
        userId: `user-phone-${i}`,
        normalizedPhone: "+14155550199",
        clientIp: `198.51.100.${30 + i}`,
      }),
  );
  assertEquals(
    phoneResults.slice(0, smsSendPhoneDayLimit).every((r) => r === null),
    true,
  );
  assert(typeof phoneResults[smsSendPhoneDayLimit] === "string");

  const ipResults = await runSeq(
    Array.from({ length: smsSendIpHourLimit + 1 }, (_, i) => i),
    (i) =>
      checkSmsSendRateLimits({
        userId: `user-ip-${i}`,
        normalizedPhone: `+141555502${String(10 + i).padStart(2, "0")}`,
        clientIp: "203.0.113.77",
      }),
  );
  assertEquals(
    ipResults.slice(0, smsSendIpHourLimit).every((r) => r === null),
    true,
  );
  assert(typeof ipResults[smsSendIpHourLimit] === "string");

  // 1 slot was legitimately consumed by the allowed IL send in the prior test,
  // while the 2 blocked high-cost / fail-closed attempts consumed 0 global slots.
  const usedSoFar = 1 + smsSendUserHourLimit + smsSendPhoneDayLimit +
    smsSendIpHourLimit;
  const remaining = smsSendGlobalHourLimit - usedSoFar;
  const globalResults = await runSeq(
    Array.from({ length: remaining + 1 }, (_, i) => i),
    (i) =>
      checkSmsSendRateLimits({
        userId: `user-global-${i}`,
        normalizedPhone: `+141555503${String(10 + i).padStart(2, "0")}`,
        clientIp: `203.0.113.${100 + i}`,
      }),
  );
  assertEquals(
    globalResults.slice(0, remaining).every((r) => r === null),
    true,
  );
  assert(typeof globalResults[remaining] === "string");
});
