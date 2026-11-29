import { assert, assertEquals } from "@std/assert";
import {
  checkSmsSendRateLimits,
  smsSendGlobalHourLimit,
  smsSendIpHourLimit,
  smsSendPhoneDayLimit,
  smsSendUserHourLimit,
} from "../src/handlers/phoneVerification.ts";

Deno.env.set("DENO_ENV", "test");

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

  const usedSoFar = smsSendUserHourLimit + smsSendPhoneDayLimit +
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
