import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { createOnboardingCheckout } from "../src/handlers/billing.ts";
import { createOrganization } from "../src/handlers/organizations.ts";
import {
  sendPhoneCode,
  setTokenVerifierForTests,
  verifyPhoneCode,
} from "../src/handlers/phoneVerification.ts";
import { isAllowedSignupEmail } from "../src/security.ts";
import {
  extractEmailDomain,
  isBlockedSignupDomain,
  isOwnSignupDomain,
  validateSignupEmail,
} from "../src/signupEmail.ts";
import { getStripe } from "../src/services/stripe.ts";
import {
  setSmsPriceResolverForTests,
  setStartVerificationForTests,
} from "../src/services/twilio.ts";

Deno.env.set("DENO_ENV", "test");

const withDenoEnv = (
  value: string | undefined,
  fn: () => void,
): void => {
  const prev = Deno.env.get("DENO_ENV");
  if (value === undefined) Deno.env.delete("DENO_ENV");
  else Deno.env.set("DENO_ENV", value);
  try {
    fn();
  } finally {
    if (prev === undefined) Deno.env.delete("DENO_ENV");
    else Deno.env.set("DENO_ENV", prev);
  }
};

Deno.test("isAllowedSignupEmail and validateSignupEmail allow work, subdomain, and consumer emails", () => {
  const allowed = [
    "alice@acme.io",
    "dev@sub.company.co.uk",
    "user@gmail.com",
    "founder@startup.dev",
    "  Alice@ACME.IO  ",
  ];
  allowed.forEach((email) => {
    assertEquals(isAllowedSignupEmail(email), true, `expected ${email} allowed`);
    assertEquals(
      validateSignupEmail(email),
      null,
      `expected ${email} to pass frontend validation`,
    );
  });
});

Deno.test("isAllowedSignupEmail and validateSignupEmail reject disposable, subdomain disposable, own, reserved, and malformed emails", () => {
  const alwaysBlocked = [
    "a@mailinator.com",
    "a@sub.yopmail.com",
    "a@deep.sub.guerrillamail.com",
    "a@theagentmail.net",
    "a@sub.theagentmail.net",
    "a@example.org",
    "a@example.net",
    "a@sub.example.com",
    "",
    "not-an-email",
    "user@localhost",
    "user@foo..com",
    "user@.com",
  ];
  alwaysBlocked.forEach((email) => {
    assertEquals(
      isAllowedSignupEmail(email),
      false,
      `expected ${email} rejected`,
    );
    assert(
      typeof validateSignupEmail(email) === "string",
      `expected ${email} to fail frontend validation`,
    );
  });

  assertEquals(isOwnSignupDomain(extractEmailDomain("a@theagentmail.net")), true);
  assertEquals(
    isOwnSignupDomain(extractEmailDomain("a@sub.theagentmail.net")),
    true,
  );
  assertEquals(
    isBlockedSignupDomain(extractEmailDomain("a@sub.yopmail.com")),
    true,
  );
  assertEquals(
    isBlockedSignupDomain(extractEmailDomain("alice@acme.io")),
    false,
  );
});

Deno.test("isAllowedSignupEmail allows example.com only when DENO_ENV is test", () => {
  withDenoEnv("test", () => {
    assertEquals(isAllowedSignupEmail("qa@example.com"), true);
    assertEquals(isAllowedSignupEmail("qa@sub.example.com"), false);
  });
  withDenoEnv("production", () => {
    assertEquals(isAllowedSignupEmail("qa@example.com"), false);
  });
  withDenoEnv(undefined, () => {
    assertEquals(isAllowedSignupEmail("qa@example.com"), false);
  });
});

const withMockVerifyToken = async (
  tokens: Record<string, string>,
  fn: () => Promise<void>,
): Promise<void> => {
  const authObj = db.auth as unknown as {
    verifyToken: (token: string) => Promise<{ id: string } | null>;
  };
  const original = authObj.verifyToken;
  authObj.verifyToken = (token: string) =>
    Promise.resolve(tokens[token] ? { id: tokens[token] } : null);
  try {
    await fn();
  } finally {
    authObj.verifyToken = original;
  }
};

Deno.test("sendPhoneCode and verifyPhoneCode allow work emails and reject disposable/own domains", async () => {
  const workUserId = id();
  const subWorkUserId = id();
  const disposableUserId = id();
  const subDisposableUserId = id();
  const ownDomainUserId = id();

  await db.transact([
    db.tx.$users[workUserId]!.update({
      email: "alice@acme.io",
      phoneVerified: false,
    }),
    db.tx.$users[subWorkUserId]!.update({
      email: "dev@sub.company.co.uk",
      phoneVerified: false,
    }),
    db.tx.$users[disposableUserId]!.update({
      email: "a@mailinator.com",
      phoneVerified: false,
    }),
    db.tx.$users[subDisposableUserId]!.update({
      email: "a@sub.yopmail.com",
      phoneVerified: false,
    }),
    db.tx.$users[ownDomainUserId]!.update({
      email: "a@sub.theagentmail.net",
      phoneVerified: false,
    }),
  ]);

  const tokens: Record<string, string> = {
    [`tok-${workUserId}`]: workUserId,
    [`tok-${subWorkUserId}`]: subWorkUserId,
    [`tok-${disposableUserId}`]: disposableUserId,
    [`tok-${subDisposableUserId}`]: subDisposableUserId,
    [`tok-${ownDomainUserId}`]: ownDomainUserId,
  };

  setTokenVerifierForTests((t) => Promise.resolve(tokens[t] ?? null));
  setStartVerificationForTests(() => Promise.resolve(true));
  setSmsPriceResolverForTests(() =>
    Promise.resolve({ pricePerSegmentUsd: 0.0083, isoCountry: "US" })
  );

  try {
    const sendWorkRes = await sendPhoneCode(
      new Request("https://api.theagentmail.net/v1/phone/send-code", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer tok-${workUserId}`,
          "cf-connecting-ip": "198.51.100.11",
        },
        body: JSON.stringify({ phone: "+14155550111" }),
      }),
    );
    assertEquals(sendWorkRes.status, 200);

    const verifyWorkRes = await verifyPhoneCode(
      new Request("https://api.theagentmail.net/v1/phone/verify-code", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer tok-${subWorkUserId}`,
        },
        body: JSON.stringify({ phone: "+14155550112", code: "123456" }),
      }),
    );
    assertEquals(verifyWorkRes.status, 200);

    const blockedTokens = [
      `tok-${disposableUserId}`,
      `tok-${subDisposableUserId}`,
      `tok-${ownDomainUserId}`,
    ];
    await Promise.all(
      blockedTokens.map(async (tok) => {
        const sendRes = await sendPhoneCode(
          new Request("https://api.theagentmail.net/v1/phone/send-code", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${tok}`,
            },
            body: JSON.stringify({ phone: "+14155550113" }),
          }),
        );
        assertEquals(sendRes.status, 403);
        const sendBody = await sendRes.json();
        assertEquals(sendBody.code, "EMAIL_PROVIDER_NOT_ALLOWED");

        const verifyRes = await verifyPhoneCode(
          new Request("https://api.theagentmail.net/v1/phone/verify-code", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${tok}`,
            },
            body: JSON.stringify({ phone: "+14155550113", code: "123456" }),
          }),
        );
        assertEquals(verifyRes.status, 403);
        const verifyBody = await verifyRes.json();
        assertEquals(verifyBody.code, "EMAIL_PROVIDER_NOT_ALLOWED");
      }),
    );
  } finally {
    setTokenVerifierForTests(null);
    setSmsPriceResolverForTests(null);
    setStartVerificationForTests(null);
  }
});

Deno.test("createOrganization and createOnboardingCheckout allow work emails and reject disposable/own domains", async () => {
  const workUserId = id();
  const disposableUserId = id();
  const subDisposableUserId = id();
  const ownDomainUserId = id();

  await db.transact([
    db.tx.$users[workUserId]!.update({
      email: "alice@acme.io",
      phoneVerified: true,
    }),
    db.tx.$users[disposableUserId]!.update({
      email: "a@mailinator.com",
      phoneVerified: true,
    }),
    db.tx.$users[subDisposableUserId]!.update({
      email: "a@sub.yopmail.com",
      phoneVerified: true,
    }),
    db.tx.$users[ownDomainUserId]!.update({
      email: "a@sub.theagentmail.net",
      phoneVerified: true,
    }),
  ]);

  const tokens: Record<string, string> = {
    [`org-tok-${workUserId}`]: workUserId,
    [`org-tok-${disposableUserId}`]: disposableUserId,
    [`org-tok-${subDisposableUserId}`]: subDisposableUserId,
    [`org-tok-${ownDomainUserId}`]: ownDomainUserId,
  };

  const stripeClient = getStripe();
  const sessionsObj = stripeClient.checkout.sessions as unknown as {
    create: (params: unknown) => Promise<{ url: string }>;
  };
  const originalCreate = sessionsObj.create;
  sessionsObj.create = () =>
    Promise.resolve({ url: "https://checkout.stripe.test/session_work" });

  try {
    await withMockVerifyToken(tokens, async () => {
      const orgRes = await createOrganization(
        new Request("https://api.theagentmail.net/v1/organizations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer org-tok-${workUserId}`,
          },
          body: JSON.stringify({ name: "Acme Corp" }),
        }),
        {},
        "",
      );
      assertEquals(orgRes.status, 200);

      const checkoutRes = await createOnboardingCheckout(
        new Request("https://api.theagentmail.net/v1/billing/onboarding-checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer org-tok-${workUserId}`,
          },
          body: JSON.stringify({}),
        }),
        {},
        "",
      );
      assertEquals(checkoutRes.status, 200);
      const checkoutBody = await checkoutRes.json();
      assertEquals(
        checkoutBody.data.checkoutUrl,
        "https://checkout.stripe.test/session_work",
      );

      const blockedTokens = [
        `org-tok-${disposableUserId}`,
        `org-tok-${subDisposableUserId}`,
        `org-tok-${ownDomainUserId}`,
      ];
      await Promise.all(
        blockedTokens.map(async (tok) => {
          const blockedOrgRes = await createOrganization(
            new Request("https://api.theagentmail.net/v1/organizations", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${tok}`,
              },
              body: JSON.stringify({ name: "Blocked Org" }),
            }),
            {},
            "",
          );
          assertEquals(blockedOrgRes.status, 403);
          const blockedOrgBody = await blockedOrgRes.json();
          assertEquals(blockedOrgBody.code, "EMAIL_PROVIDER_NOT_ALLOWED");

          const blockedCheckoutRes = await createOnboardingCheckout(
            new Request(
              "https://api.theagentmail.net/v1/billing/onboarding-checkout",
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${tok}`,
                },
                body: JSON.stringify({}),
              },
            ),
            {},
            "",
          );
          assertEquals(blockedCheckoutRes.status, 403);
          const blockedCheckoutBody = await blockedCheckoutRes.json();
          assertEquals(blockedCheckoutBody.code, "EMAIL_PROVIDER_NOT_ALLOWED");
        }),
      );
    });
  } finally {
    sessionsObj.create = originalCreate;
  }
});
