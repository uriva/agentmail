import { assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { hmacSha256Hex } from "../src/security.ts";
import { runBillingRenewalCheck } from "../src/services/billingCron.ts";
import { setResendEmailTransportForTests } from "../src/services/resend.ts";
import { createAccount } from "../src/handlers/accounts.ts";
import { sendMessage } from "../src/handlers/messages.ts";
import {
  handleLookupMailbox,
  handleLookupUser,
  handleSupportPrompt,
} from "../src/handlers/supportBot.ts";
import {
  forwardInboundWith,
  handleInbound,
  resolveForwardTarget,
} from "../src/handlers/inbound.ts";
import { notifyQuotaExceeded } from "../src/services/quotaNotifier.ts";
import { notifyMessageBlocked } from "../src/services/blockNotifier.ts";
import { handleStripeWebhook } from "../src/handlers/billing.ts";
import {
  applyCheckoutSession,
  createTopupCheckoutSession,
  getStripe,
  stripe,
} from "../src/services/stripe.ts";
import type Stripe from "stripe";

Deno.env.set("DENO_ENV", "test");

Deno.test("Billing & account expiration flow", async (t) => {
  const testUserId = id();
  const testOrgId = id();
  const testAccountId = id();

  // Setup test user and organization
  await db.transact([
    db.tx.$users[testUserId]!.update({
      email: `test-${testUserId}@example.com`,
      phoneVerified: false,
    }),
    db.tx.organizations[testOrgId]!.update({
      name: "Test Billing Org",
      createdAt: Date.now(),
      balance: 0,
      trialUsed: false,
      admin: false,
    }),
    db.tx.organizations[testOrgId]!.link({
      billingUser: testUserId,
      members: testUserId,
    }),
  ]);

  await t.step(
    "Account creation rejects unverified phone for free trial",
    async () => {
      const req = new Request("http://localhost/v1/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: `bot-${testUserId}` }),
      });

      const res = await createAccount(req, {}, testOrgId);
      assertEquals(res.status, 403);
      const json = await res.json();
      assertEquals(json.code, "PHONE_VERIFICATION_REQUIRED");
    },
  );

  await t.step("Non-admin cannot create reserved address", async () => {
    const req = new Request("http://localhost/v1/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: `support-${testUserId}` }),
    });

    const res = await createAccount(req, {}, testOrgId);
    assertEquals(res.status, 400);
    const json = await res.json();
    assertEquals(json.code, "RESERVED_ADDRESS");
  });

  await t.step("Admin can create reserved address", async () => {
    await db.transact([
      db.tx.organizations[testOrgId]!.update({ admin: true }),
    ]);

    const req = new Request("http://localhost/v1/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: `support-test-${testUserId}` }),
    });

    const res = await createAccount(req, {}, testOrgId);
    assertEquals(res.status, 201);
    const json = await res.json();
    assertEquals(
      json.data.address,
      `support-test-${testUserId}@theagentmail.net`,
    );

    // Reset admin status for subsequent tests
    await db.transact([
      db.tx.organizations[testOrgId]!.update({ admin: false }),
    ]);
  });

  await t.step("Account creation succeeds once phone is verified", async () => {
    await db.transact([
      db.tx.$users[testUserId]!.update({ phoneVerified: true }),
    ]);

    const req = new Request("http://localhost/v1/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: `bot-${testUserId}` }),
    });

    const res = await createAccount(req, {}, testOrgId);
    assertEquals(res.status, 201);
    const json = await res.json();
    assertEquals(json.data.address, `bot-${testUserId}@theagentmail.net`);
    assertEquals(Boolean(json.data.expiresAt), true);

    const { organizations } = await db.query({
      organizations: { $: { where: { id: testOrgId } } },
    });
    assertEquals(organizations[0].trialUsed, true);
  });

  await t.step("Second account creation requires $1 balance", async () => {
    const req = new Request("http://localhost/v1/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: `bot2-${testUserId}` }),
    });

    const res = await createAccount(req, {}, testOrgId);
    assertEquals(res.status, 402);
    const json = await res.json();
    assertEquals(json.code, "INSUFFICIENT_BALANCE");
    assertEquals(json.topUpUrl, "https://theagentmail.net/app");
    assertEquals(
      json.error.includes(
        "Add a one-time $5.00 prepaid balance at https://theagentmail.net/app",
      ),
      true,
    );
  });

  await t.step(
    "Renewal cron freezes expired mailbox when balance is 0",
    async () => {
      const expiredTimestamp = Date.now() - 1000;
      await db.transact([
        db.tx.accounts[testAccountId]!.update({
          address: `test-${testAccountId}@theagentmail.net`,
          displayName: "Expired Bot",
          createdAt: Date.now() - 31 * 24 * 60 * 60 * 1000,
          expiresAt: expiredTimestamp,
          isFrozen: false,
          sendsThisMonth: 10,
          sendPeriodStart: Date.now() - 31 * 24 * 60 * 60 * 1000,
        }),
        db.tx.accounts[testAccountId]!.link({ organization: testOrgId }),
      ]);

      // Run cron
      await runBillingRenewalCheck();

      const { accounts } = await db.query({
        accounts: { $: { where: { id: testAccountId } } },
      });
      assertEquals(accounts[0].isFrozen, true);
    },
  );

  await t.step("Frozen account cannot send emails", async () => {
    const req = new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: ["someone@example.com"],
        subject: "Hello",
        text: "Test body",
      }),
    });

    const res = await sendMessage(req, { accountId: testAccountId }, testOrgId);
    assertEquals(res.status, 402);
    const json = await res.json();
    assertEquals(json.code, "ACCOUNT_EXPIRED");
    assertEquals(json.topUpUrl, "https://theagentmail.net/app");
    assertEquals(
      json.error.includes(
        "Add a one-time $5.00 prepaid balance at https://theagentmail.net/app",
      ),
      true,
    );
  });

  await t.step(
    "Renewal cron revives a frozen mailbox and it accepts inbound mail",
    async () => {
      // Add $5 to org balance
      await db.transact([
        db.tx.organizations[testOrgId]!.update({ balance: 5 }),
      ]);

      // Run cron
      await runBillingRenewalCheck();

      const { accounts, organizations } = await db.query({
        accounts: { $: { where: { id: testAccountId } } },
        organizations: { $: { where: { id: testOrgId } } },
      });

      assertEquals(organizations[0].balance, 4); // Deducted $1
      assertEquals(accounts[0].isFrozen, false); // Unfrozen
      assertEquals(accounts[0].sendsThisMonth, 0); // Reset sends
      assertEquals(accounts[0].expiresAt! > Date.now(), true); // Extended

      Deno.env.set("INBOUND_WEBHOOK_SECRET", "synthetic-revival-secret");
      const inboundBody = JSON.stringify({
        from: "sender@example.com",
        to: [`test-${testAccountId}@theagentmail.net`],
        subject: "Synthetic message after renewal",
        text: "The renewed mailbox receives mail.",
      });
      const inboundSignature = await hmacSha256Hex(
        "synthetic-revival-secret",
        inboundBody,
      );
      const inboundRes = await handleInbound(
        new Request("http://localhost/v1/inbound", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-signature": inboundSignature,
          },
          body: inboundBody,
        }),
        {},
        testOrgId,
      );
      assertEquals(inboundRes.status, 200);
      assertEquals((await inboundRes.json()).matched, 1);

      const { messages: revivedMessages } = await db.query({
        messages: {
          $: {
            where: {
              "account.id": testAccountId,
              direction: "inbound",
            },
          },
        },
      });
      assertEquals(revivedMessages.length, 1);
    },
  );

  await t.step("Support bot prompt returns dynamic prompt text", async () => {
    Deno.env.set("SUPPORT_BOT_SECRET", "test-support-secret-12345");
    const payload = {
      meta: { timestamp: String(Date.now()), nonce: crypto.randomUUID() },
      params: {},
    };
    const signature = await hmacSha256Hex(
      "test-support-secret-12345",
      JSON.stringify(payload),
    );
    const req = new Request("http://localhost/v1/support/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload, signature }),
    });
    const res = await handleSupportPrompt(req);
    assertEquals(res.status, 200);
    const text = await res.text();
    assertEquals(text.includes("support@theagentmail.net"), true);
    assertEquals(text.includes("https://theagentmail.net/self-host"), true);
    assertEquals(text.includes("https://api.theagentmail.net/mcp"), true);
    assertEquals(text.includes("hermes plugins install theagentmail"), true);
    assertEquals(text.includes("USDC"), true);
    assertEquals(
      text.includes("SYSTEM UPDATE") &&
        text.includes("do NOT send a redundant follow-up email"),
      true,
    );
    assertEquals(
      text.includes("**both** account-scoped") &&
        text.includes("org-scoped"),
      true,
    );
    assertEquals(
      text.includes("verify technical scope, API, or pricing claims"),
      true,
    );
  });

  await t.step(
    "Support bot tools lookup user and mailbox information",
    async () => {
      Deno.env.set("SUPPORT_BOT_SECRET", "test-support-secret-12345");
      const userPayload = {
        meta: { timestamp: String(Date.now()), nonce: crypto.randomUUID() },
        params: { email: `test-${testUserId}@example.com` },
      };
      const userSig = await hmacSha256Hex(
        "test-support-secret-12345",
        JSON.stringify(userPayload),
      );
      const userReq = new Request(
        "http://localhost/v1/support/tools/lookup-user",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payload: userPayload,
            signature: userSig,
          }),
        },
      );
      const userRes = await handleLookupUser(userReq);
      assertEquals(userRes.status, 200);
      const userData = await userRes.json();
      assertEquals(userData.found, true);
      assertEquals(userData.organization.balanceDollars, 4);

      const boxPayload = {
        meta: { timestamp: String(Date.now()), nonce: crypto.randomUUID() },
        params: { address: `bot-${testUserId}@theagentmail.net` },
      };
      const boxSig = await hmacSha256Hex(
        "test-support-secret-12345",
        JSON.stringify(boxPayload),
      );
      const boxReq = new Request(
        "http://localhost/v1/support/tools/lookup-mailbox",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payload: boxPayload,
            signature: boxSig,
          }),
        },
      );
      const boxRes = await handleLookupMailbox(boxReq);
      assertEquals(boxRes.status, 200);
      const boxData = await boxRes.json();
      assertEquals(boxData.found, true);
      assertEquals(boxData.isFrozen, false);
    },
  );

  await t.step("Daily send limit enforcement for trial account", async () => {
    const trialOrgId = id();
    const trialAccountId = id();
    // deno-lint-ignore no-explicit-any
    const txOps: any[] = [
      db.tx.organizations[trialOrgId]!.update({
        name: "Trial Limits Org",
        createdAt: Date.now(),
        balance: 0,
        trialUsed: true,
        admin: false,
      }),
      db.tx.accounts[trialAccountId]!.update({
        address: `trial-${trialAccountId}@theagentmail.net`,
        displayName: "Trial Bot",
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        isFrozen: false,
        sendsThisMonth: 20,
        sendPeriodStart: Date.now(),
      }),
      db.tx.accounts[trialAccountId]!.link({ organization: trialOrgId }),
    ];

    // Seed 20 outbound messages today
    const msgIds: string[] = [];
    for (let i = 0; i < 20; i++) {
      const mId = id();
      msgIds.push(mId);
      txOps.push(
        db.tx.messages[mId]!.update({
          from: `trial-${trialAccountId}@theagentmail.net`,
          to: ["dest@example.com"],
          subject: `Msg ${i}`,
          direction: "outbound",
          status: "sent",
          timestamp: Date.now(),
        }),
        db.tx.messages[mId]!.link({ account: trialAccountId }),
      );
    }
    await db.transact(txOps);

    const req = new Request("http://localhost/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: ["someone@example.com"],
        subject: "Over daily limit",
        text: "Test",
      }),
    });

    const res = await sendMessage(
      req,
      { accountId: trialAccountId },
      trialOrgId,
    );
    assertEquals(res.status, 429);
    const json = await res.json();
    assertEquals(json.code, "DAILY_SEND_LIMIT_REACHED");

    // Clean up
    // deno-lint-ignore no-explicit-any
    const deleteOps: any[] = msgIds.map((mId) => db.tx.messages[mId]!.delete());
    deleteOps.push(
      db.tx.accounts[trialAccountId]!.delete(),
      db.tx.organizations[trialOrgId]!.delete(),
    );
    await db.transact(deleteOps);
  });

  await t.step("Inbound drops emails for frozen mailbox", async () => {
    const frozenAccountId = id();
    const frozenOrgId = id();
    await db.transact([
      db.tx.organizations[frozenOrgId]!.update({
        name: "Frozen Inbound Org",
        createdAt: Date.now(),
        balance: 0,
        trialUsed: true,
        admin: false,
      }),
      db.tx.accounts[frozenAccountId]!.update({
        address: `frozen-${frozenAccountId}@theagentmail.net`,
        createdAt: Date.now(),
        expiresAt: Date.now() - 1000,
        isFrozen: true,
      }),
      db.tx.accounts[frozenAccountId]!.link({ organization: frozenOrgId }),
    ]);

    Deno.env.set("INBOUND_WEBHOOK_SECRET", "test-inbound-secret-xyz");
    const frozenBody = JSON.stringify({
      from: "sender@example.com",
      to: [`frozen-${frozenAccountId}@theagentmail.net`],
      subject: "Hello frozen account",
      text: "Should be dropped",
    });
    const frozenSig = await hmacSha256Hex(
      "test-inbound-secret-xyz",
      frozenBody,
    );
    const inboundReq = new Request("http://localhost/v1/inbound", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-signature": frozenSig,
      },
      body: frozenBody,
    });

    const inboundRes = await handleInbound(inboundReq, {}, frozenOrgId);
    assertEquals(inboundRes.status, 200);

    const { messages } = await db.query({
      messages: {
        $: { where: { "account.id": frozenAccountId } },
      },
    });
    assertEquals(messages.length, 0);

    await db.transact([
      db.tx.accounts[frozenAccountId]!.delete(),
      db.tx.organizations[frozenOrgId]!.delete(),
    ]);
  });

  await t.step("Inbound daily limit drops emails when exceeded", async () => {
    const cappedAccountId = id();
    const cappedOrgId = id();
    // deno-lint-ignore no-explicit-any
    const txOps: any[] = [
      db.tx.organizations[cappedOrgId]!.update({
        name: "Capped Inbound Org",
        createdAt: Date.now(),
        balance: 0,
        trialUsed: true,
        admin: false,
      }),
      db.tx.accounts[cappedAccountId]!.update({
        address: `capped-${cappedAccountId}@theagentmail.net`,
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        isFrozen: false,
      }),
      db.tx.accounts[cappedAccountId]!.link({ organization: cappedOrgId }),
    ];

    // Seed 50 inbound messages today
    const msgIds: string[] = [];
    for (let i = 0; i < 50; i++) {
      const mId = id();
      msgIds.push(mId);
      txOps.push(
        db.tx.messages[mId]!.update({
          from: "sender@example.com",
          to: [`capped-${cappedAccountId}@theagentmail.net`],
          subject: `Inbound Msg ${i}`,
          direction: "inbound",
          status: "received",
          timestamp: Date.now(),
        }),
        db.tx.messages[mId]!.link({ account: cappedAccountId }),
      );
    }
    await db.transact(txOps);

    Deno.env.set("INBOUND_WEBHOOK_SECRET", "test-inbound-secret-xyz");
    const cappedBody = JSON.stringify({
      from: "sender@example.com",
      to: [`capped-${cappedAccountId}@theagentmail.net`],
      subject: "Hello capped account",
      text: "Should be dropped due to daily limit",
    });
    const cappedSig = await hmacSha256Hex(
      "test-inbound-secret-xyz",
      cappedBody,
    );
    const inboundReq = new Request("http://localhost/v1/inbound", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-signature": cappedSig,
      },
      body: cappedBody,
    });

    const inboundRes = await handleInbound(inboundReq, {}, cappedOrgId);
    assertEquals(inboundRes.status, 200);

    // Should only have the initial 50 messages, the 51st was dropped
    const { messages } = await db.query({
      messages: {
        $: { where: { "account.id": cappedAccountId } },
      },
    });
    assertEquals(messages.length, 50);

    // deno-lint-ignore no-explicit-any
    const deleteOps: any[] = msgIds.map((mId) => db.tx.messages[mId]!.delete());
    deleteOps.push(
      db.tx.accounts[cappedAccountId]!.delete(),
      db.tx.organizations[cappedOrgId]!.delete(),
    );
    await db.transact(deleteOps);
  });

  await t.step(
    "Quota notification sends at most 1 email per period",
    async () => {
      const notifyOrgId = id();
      const notifyAccountId = id();
      await db.transact([
        db.tx.organizations[notifyOrgId]!.update({
          name: "Notify Org",
          createdAt: Date.now(),
          balance: 0,
          trialUsed: true,
        }),
      ]);

      const first = await notifyQuotaExceeded({
        orgId: notifyOrgId,
        accountAddress: `notify-${notifyAccountId}@theagentmail.net`,
        accountId: notifyAccountId,
        quotaType: "daily_receive",
        limit: 50,
        billingEmail: "delivered@resend.dev",
        isPaying: false,
      });
      assertEquals(first, true);

      const second = await notifyQuotaExceeded({
        orgId: notifyOrgId,
        accountAddress: `notify-${notifyAccountId}@theagentmail.net`,
        accountId: notifyAccountId,
        quotaType: "daily_receive",
        limit: 50,
        billingEmail: "delivered@resend.dev",
        isPaying: false,
      });
      assertEquals(second, false);

      const { karmaEvents } = await db.query({
        karmaEvents: {
          $: { where: { "organization.id": notifyOrgId } },
        },
      });
      // deno-lint-ignore no-explicit-any
      const deleteOps: any[] = karmaEvents.map((e) =>
        db.tx.karmaEvents[e.id]!.delete()
      );
      deleteOps.push(db.tx.organizations[notifyOrgId]!.delete());
      await db.transact(deleteOps);
    },
  );

  await t.step(
    "Stripe webhook constructs event asynchronously in Deno",
    async () => {
      const testSecret = "whsec_test_secret_for_deno_webhook";
      const previousSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
      Deno.env.set("STRIPE_WEBHOOK_SECRET", testSecret);

      const payload = JSON.stringify({
        id: "evt_test_event",
        type: "customer.subscription.updated",
        data: { object: {} },
      });
      const validSignature = await stripe.webhooks
        .generateTestHeaderStringAsync({
          payload,
          secret: testSecret,
        });

      const validReq = new Request("http://localhost/stripe-webhook", {
        method: "POST",
        headers: {
          "stripe-signature": validSignature,
          "content-type": "application/json",
        },
        body: payload,
      });
      const validRes = await handleStripeWebhook(validReq);
      assertEquals(validRes.status, 200);
      const validJson = await validRes.json();
      assertEquals(validJson, { received: true });

      const invalidReq = new Request("http://localhost/stripe-webhook", {
        method: "POST",
        headers: {
          "stripe-signature": "t=1,v1=invalidsig",
          "content-type": "application/json",
        },
        body: payload,
      });
      const invalidRes = await handleStripeWebhook(invalidReq);
      assertEquals(invalidRes.status, 400);

      if (previousSecret) {
        Deno.env.set("STRIPE_WEBHOOK_SECRET", previousSecret);
      } else {
        Deno.env.delete("STRIPE_WEBHOOK_SECRET");
      }
    },
  );

  await t.step(
    "Inbound preserves exact header subject, threading headers, and deduplicates recipients",
    async () => {
      const rtlAccountId = id();
      const rtlOrgId = id();
      const rtlAddress = `rtl-${rtlAccountId}@theagentmail.net`;
      await db.transact([
        db.tx.organizations[rtlOrgId]!.update({
          name: "RTL Inbound Org",
          createdAt: Date.now(),
          balance: 0,
          trialUsed: true,
          admin: false,
        }),
        db.tx.accounts[rtlAccountId]!.update({
          address: rtlAddress,
          createdAt: Date.now(),
          expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
          isFrozen: false,
        }),
        db.tx.accounts[rtlAccountId]!.link({ organization: rtlOrgId }),
      ]);

      Deno.env.set("INBOUND_WEBHOOK_SECRET", "test-inbound-secret-xyz");
      const exactSubject = "Re: \u200f \u200f Project Intro";
      const rtlBody = JSON.stringify({
        from: "sender@example.com",
        to: [rtlAddress],
        received_for: rtlAddress,
        subject: "Re:   Project Intro",
        text: "What does this mean?",
        headers: {
          subject: exactSubject,
          "message-id": "<msg-123@mail.gmail.com>",
          "in-reply-to": "<parent-456@outlook.com>",
          references: '["<root-000@example.com>","<parent-456@outlook.com>"]',
        },
      });
      const rtlSig = await hmacSha256Hex("test-inbound-secret-xyz", rtlBody);
      const inboundReq = new Request("http://localhost/v1/inbound", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-signature": rtlSig,
        },
        body: rtlBody,
      });

      const inboundRes = await handleInbound(inboundReq, {}, rtlOrgId);
      assertEquals(inboundRes.status, 200);

      const { messages } = await db.query({
        messages: {
          $: { where: { "account.id": rtlAccountId } },
        },
      });
      assertEquals(messages.length, 1);
      assertEquals(messages[0]!.subject, exactSubject);
      assertEquals(messages[0]!.inReplyTo, "<parent-456@outlook.com>");
      assertEquals(
        messages[0]!.references,
        "<root-000@example.com> <parent-456@outlook.com>",
      );

      await db.transact([
        db.tx.messages[messages[0]!.id]!.delete(),
        db.tx.accounts[rtlAccountId]!.delete(),
        db.tx.organizations[rtlOrgId]!.delete(),
      ]);
    },
  );

  await t.step(
    "Inbound blocks and redacts verification emails on free trial orgs but delivers them to paying orgs",
    async () => {
      const trialOrgId = id();
      const trialAccountId = id();
      const trialAddress = `trial-otp-${trialAccountId}@theagentmail.net`;
      const paidOrgId = id();
      const paidAccountId = id();
      const paidAddress = `paid-otp-${paidAccountId}@theagentmail.net`;

      await db.transact([
        db.tx.organizations[trialOrgId]!.update({
          name: "Trial OTP Org",
          createdAt: Date.now(),
          balance: 0,
          trialUsed: true,
          admin: false,
        }),
        db.tx.accounts[trialAccountId]!.update({
          address: trialAddress,
          createdAt: Date.now(),
          expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
          isFrozen: false,
        }),
        db.tx.accounts[trialAccountId]!.link({ organization: trialOrgId }),
        db.tx.organizations[paidOrgId]!.update({
          name: "Paid OTP Org",
          createdAt: Date.now(),
          balance: 5,
          trialUsed: true,
          admin: false,
        }),
        db.tx.accounts[paidAccountId]!.update({
          address: paidAddress,
          createdAt: Date.now(),
          expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
          isFrozen: false,
        }),
        db.tx.accounts[paidAccountId]!.link({ organization: paidOrgId }),
      ]);

      Deno.env.set("INBOUND_WEBHOOK_SECRET", "test-inbound-secret-xyz");

      const makeSignedInbound = async (toAddress: string) => {
        const body = JSON.stringify({
          from: "support@apollo.io",
          to: [toAddress],
          subject: "Activate Your Apollo Account — code 918273",
          text: "Your verification code is 918273. Activate at https://app.apollo.io/activate?t=secret",
          html: "<p>Click <a href='https://app.apollo.io/activate?t=secret'>activate</a></p>",
          headers: { subject: "Activate Your Apollo Account — code 918273" },
        });
        const sig = await hmacSha256Hex("test-inbound-secret-xyz", body);
        return new Request("http://localhost/v1/inbound", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-signature": sig,
          },
          body,
        });
      };

      const trialRes = await handleInbound(
        await makeSignedInbound(trialAddress),
        {},
        trialOrgId,
      );
      assertEquals(trialRes.status, 200);

      const paidRes = await handleInbound(
        await makeSignedInbound(paidAddress),
        {},
        paidOrgId,
      );
      assertEquals(paidRes.status, 200);

      const { messages: trialMessages } = await db.query({
        messages: { $: { where: { "account.id": trialAccountId } } },
      });
      assertEquals(trialMessages.length, 1);
      assertEquals(trialMessages[0]!.status, "blocked");
      assertEquals(
        trialMessages[0]!.subject,
        "[Verification email blocked on free trial]",
      );
      assertEquals(trialMessages[0]!.bodyText?.includes("918273"), false);
      assertEquals(
        trialMessages[0]!.bodyText?.includes("does not reset the free trial"),
        true,
      );
      assertEquals(
        trialMessages[0]!.bodyText?.includes("one-time $5 prepaid balance"),
        true,
      );
      assertEquals(trialMessages[0]!.bodyHtml, "");
      assertEquals(trialMessages[0]!.headers, {});

      const { messages: paidMessages } = await db.query({
        messages: { $: { where: { "account.id": paidAccountId } } },
      });
      assertEquals(paidMessages.length, 1);
      assertEquals(paidMessages[0]!.status, "received");
      assertEquals(paidMessages[0]!.bodyText?.includes("918273"), true);

      await db.transact([
        db.tx.messages[trialMessages[0]!.id]!.delete(),
        db.tx.messages[paidMessages[0]!.id]!.delete(),
        db.tx.accounts[trialAccountId]!.delete(),
        db.tx.accounts[paidAccountId]!.delete(),
        db.tx.organizations[trialOrgId]!.delete(),
        db.tx.organizations[paidOrgId]!.delete(),
      ]);
    },
  );

  await t.step(
    "Block notification sends at most 1 email per 24h per mailbox and block reason",
    async () => {
      const notifyOrgId = id();
      const notifyAccountId = id();
      await db.transact([
        db.tx.organizations[notifyOrgId]!.update({
          name: "Block Notify Org",
          createdAt: Date.now(),
          balance: 0,
          trialUsed: true,
        }),
      ]);

      const firstTrial = await notifyMessageBlocked({
        orgId: notifyOrgId,
        accountAddress: `notify-${notifyAccountId}@theagentmail.net`,
        accountId: notifyAccountId,
        blockReason: "trial_verification",
        billingEmail: "delivered@resend.dev",
        detail: "support@apollo.io",
      });
      assertEquals(firstTrial, true);

      const secondTrial = await notifyMessageBlocked({
        orgId: notifyOrgId,
        accountAddress: `notify-${notifyAccountId}@theagentmail.net`,
        accountId: notifyAccountId,
        blockReason: "trial_verification",
        billingEmail: "delivered@resend.dev",
        detail: "support@apollo.io",
      });
      assertEquals(secondTrial, false);

      const firstSpam = await notifyMessageBlocked({
        orgId: notifyOrgId,
        accountAddress: `notify-${notifyAccountId}@theagentmail.net`,
        accountId: notifyAccountId,
        blockReason: "outbound_spam",
        billingEmail: "delivered@resend.dev",
        detail: "Suspicious subject",
      });
      assertEquals(firstSpam, true);

      const { karmaEvents } = await db.query({
        karmaEvents: {
          $: { where: { "organization.id": notifyOrgId } },
        },
      });
      // deno-lint-ignore no-explicit-any
      const deleteOps: any[] = karmaEvents.map((e) =>
        db.tx.karmaEvents[e.id]!.delete()
      );
      deleteOps.push(db.tx.organizations[notifyOrgId]!.delete());
      await db.transact(deleteOps);
    },
  );

  await t.step(
    "Stripe top-up checkout session includes submit reassurance copy and payment mode",
    async () => {
      const stripeClient = getStripe();
      const originalCreate = stripeClient.checkout.sessions.create;
      const capturedParams: Stripe.Checkout.SessionCreateParams[] = [];

      // deno-lint-ignore no-explicit-any
      (stripeClient.checkout.sessions as any).create = (
        params: Stripe.Checkout.SessionCreateParams,
      ) => {
        capturedParams.push(params);
        return Promise.resolve({
          id: "cs_test_topup_copy",
          url: "https://checkout.stripe.com/c/pay/cs_test_topup_copy",
        });
      };

      try {
        const url = await createTopupCheckoutSession({
          orgId: testOrgId,
          userId: testUserId,
          userEmail: `test-${testUserId}@example.com`,
        });
        assertEquals(
          url,
          "https://checkout.stripe.com/c/pay/cs_test_topup_copy",
        );
        assertEquals(capturedParams.length, 1);
        const params = capturedParams[0]!;
        assertEquals(params.mode, "payment");
        const submit = params.custom_text?.submit;
        const submitMessage = submit && typeof submit === "object"
          ? submit.message
          : "";
        assertEquals(
          submitMessage,
          "One-time $5 prepaid credit — no subscription, never expires, and unlocks verification & OTP emails right away.",
        );
        assertEquals(submitMessage.length <= 1200, true);
        assertEquals(params.metadata?.type, "balance_topup");
        assertEquals(params.metadata?.orgId, testOrgId);
      } finally {
        stripeClient.checkout.sessions.create = originalCreate;
      }
    },
  );

  await t.step(
    "Unverified user skipping SMS via $5 onboarding deposit gets a funded org and can create mailboxes",
    async () => {
      const skipUserId = id();
      const skipEmail = `skip-sms-${skipUserId}@protonmail.com`;
      const fakeSessionId = `cs_test_onboarding_${skipUserId.replaceAll("-", "")}`;

      await db.transact([
        db.tx.$users[skipUserId]!.update({
          email: skipEmail,
          phoneVerified: false,
        }),
      ]);

      const stripeClient = getStripe();
      const originalRetrieve = stripeClient.checkout.sessions.retrieve;
      // deno-lint-ignore no-explicit-any
      (stripeClient.checkout.sessions as any).retrieve = async () => ({
        id: fakeSessionId,
        payment_status: "paid",
        mode: "payment",
        status: "complete",
        currency: "usd",
        amount_total: 500,
        client_reference_id: skipUserId,
        metadata: {
          product: "agentmail",
          type: "onboarding_topup",
          userId: skipUserId,
          amount: "5",
        },
      });

      try {
        const firstApply = await applyCheckoutSession(
          fakeSessionId,
          undefined,
          skipUserId,
        );
        assertEquals(firstApply.success, true);
        assertEquals(firstApply.newBalance, 5);
        assertEquals(firstApply.alreadyApplied, false);
        const createdOrgId = firstApply.orgId!;

        // Replay must be idempotent and never double-credit or create a second org
        const secondApply = await applyCheckoutSession(
          fakeSessionId,
          undefined,
          skipUserId,
        );
        assertEquals(secondApply.success, true);
        assertEquals(secondApply.orgId, createdOrgId);
        assertEquals(secondApply.newBalance, 5);
        assertEquals(secondApply.alreadyApplied, true);

        // Unverified user with $5 balance can immediately create a paid mailbox ($1 deducted)
        const createRes = await createAccount(
          new Request("http://localhost/v1/accounts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ address: `paid-nosms-${skipUserId.slice(0, 8)}` }),
          }),
          {},
          createdOrgId,
        );
        assertEquals(createRes.status, 201);

        const { organizations: updatedOrgs } = await db.query({
          organizations: {
            $: { where: { id: createdOrgId } },
            accounts: {},
          },
        });
        assertEquals(updatedOrgs[0]?.balance, 4);
        assertEquals(updatedOrgs[0]?.accounts?.length, 1);

        // Cleanup
        const cleanupOps = [
          ...(updatedOrgs[0]?.accounts ?? []).map((a) =>
            db.tx.accounts[a.id]!.delete()
          ),
          db.tx.organizations[createdOrgId]!.delete(),
          db.tx.$users[skipUserId]!.delete(),
        ];
        await db.transact(cleanupOps);
      } finally {
        stripeClient.checkout.sessions.retrieve = originalRetrieve;
      }
    },
  );

  await t.step(
    "Async payment methods report a pending checkout instead of crediting early",
    async () => {
      const pendingUserId = id();
      const pendingSessionId = `cs_test_async_${pendingUserId.replaceAll("-", "")}`;

      await db.transact([
        db.tx.$users[pendingUserId]!.update({
          email: `async-pay-${pendingUserId}@example.com`,
          phoneVerified: false,
        }),
      ]);

      const stripeClient = getStripe();
      const originalRetrieve = stripeClient.checkout.sessions.retrieve;
      const mockSession = (status: string, paymentStatus: string) => () =>
        Promise.resolve({
          id: pendingSessionId,
          payment_status: paymentStatus,
          mode: "payment",
          status,
          currency: "usd",
          amount_total: 500,
          client_reference_id: pendingUserId,
          metadata: {
            product: "agentmail",
            type: "onboarding_topup",
            userId: pendingUserId,
            amount: "5",
          },
        });

      try {
        // Crypto/USDC and Cash App close the session as `complete` but unpaid.
        // deno-lint-ignore no-explicit-any
        (stripeClient.checkout.sessions as any).retrieve = mockSession(
          "complete",
          "unpaid",
        );
        const settling = await applyCheckoutSession(
          pendingSessionId,
          undefined,
          pendingUserId,
        );
        assertEquals(settling.success, false);
        assertEquals(settling.pending, true);
        assertEquals(settling.orgId, undefined);

        // An abandoned (still open) session is not pending, it is simply unpaid.
        // deno-lint-ignore no-explicit-any
        (stripeClient.checkout.sessions as any).retrieve = mockSession(
          "open",
          "unpaid",
        );
        const abandoned = await applyCheckoutSession(
          pendingSessionId,
          undefined,
          pendingUserId,
        );
        assertEquals(abandoned.success, false);
        assertEquals(abandoned.pending, false);
      } finally {
        stripeClient.checkout.sessions.retrieve = originalRetrieve;
        await db.transact([db.tx.$users[pendingUserId]!.delete()]);
      }
    },
  );

  await t.step(
    "INBOUND_FORWARD_MAP forwards inbound mail with Reply-To and blocks forwarding loops",
    async () => {
      const rawMap = JSON.stringify({
        "URI@theagentmail.net": "Founder@Example.com",
      });
      assertEquals(
        resolveForwardTarget("uri@theagentmail.net", rawMap),
        "founder@example.com",
      );
      assertEquals(resolveForwardTarget("other@theagentmail.net", rawMap), null);
      assertEquals(resolveForwardTarget("uri@theagentmail.net", "{bad-json"), null);

      const sent: Array<{
        from: string;
        to: readonly string[];
        replyTo?: string | readonly string[];
        subject: string;
        text?: string;
        html?: string;
      }> = [];
      const forward = forwardInboundWith((params) => {
        sent.push(params);
        return Promise.resolve({ id: "mock-fwd" });
      });

      const ok = await forward({
        accountAddress: "uri@theagentmail.net",
        target: "founder@example.com",
        email: {
          from: "Ronnie <ronnie@example.org>",
          to: ["uri@theagentmail.net"],
          subject: "Re: Custom domains",
          text: "Works great!",
          html: "<p>Works great!</p>",
        },
      });
      assertEquals(ok, true);
      assertEquals(sent.length, 1);
      assertEquals(sent[0]!.to, ["founder@example.com"]);
      assertEquals(sent[0]!.replyTo, "Ronnie <ronnie@example.org>");
      assertEquals(
        sent[0]!.from,
        '"uri@theagentmail.net via AgentMail" <notifications@theagentmail.net>',
      );
      assertEquals(sent[0]!.subject, "Re: Custom domains");
      assertEquals(sent[0]!.text?.includes("Works great!"), true);
      assertEquals(sent[0]!.html?.includes("&lt;ronnie@example.org&gt;"), true);

      // Loop guards block self-originating messages
      assertEquals(
        await forward({
          accountAddress: "uri@theagentmail.net",
          target: "founder@example.com",
          email: {
            from: "founder@example.com",
            to: ["uri@theagentmail.net"],
            subject: "Loop test",
            text: "Should not forward",
          },
        }),
        false,
      );
      assertEquals(
        await forward({
          accountAddress: "uri@theagentmail.net",
          target: "founder@example.com",
          email: {
            from: "notifications@theagentmail.net",
            to: ["uri@theagentmail.net"],
            subject: "Notifier loop",
            text: "Should not forward",
          },
        }),
        false,
      );
      assertEquals(sent.length, 1);
    },
  );

  await t.step(
    "Expiry warnings retry after an email provider failure",
    async () => {
      const provider = { accepting: false };
      const deliveredSubjects: string[] = [];
      setResendEmailTransportForTests((params) => {
        if (!provider.accepting) {
          return Promise.reject({
            status: 502,
            error: "Email delivery provider error",
            code: "EMAIL_PROVIDER_ERROR",
          });
        }
        deliveredSubjects.push(params.subject);
        return Promise.resolve({ id: "synthetic-email" });
      });
      const dayMs = 24 * 60 * 60 * 1000;
      const warningAccountId = id();
      const warningDomainId = id();
      const domainName = `warning-${warningDomainId}.example.com`;
      const expiresAt = Date.now() + 2 * dayMs;
      await db.transact([
        db.tx.organizations[testOrgId]!.update({ balance: 0 }),
        db.tx.accounts[warningAccountId]!.update({
          address: `warning-${warningAccountId}@theagentmail.net`,
          createdAt: Date.now(),
          expiresAt,
          isFrozen: false,
          warningEmailSentAt: 0,
        }),
        db.tx.accounts[warningAccountId]!.link({ organization: testOrgId }),
        db.tx.domains[warningDomainId]!.update({
          name: domainName,
          resendDomainId: `re_dom_${warningDomainId}`,
          status: "verified",
          createdAt: Date.now(),
          expiresAt,
          isFrozen: false,
          warningEmailSentAt: 0,
        }),
        db.tx.domains[warningDomainId]!.link({ organization: testOrgId }),
      ]);

      try {
        await runBillingRenewalCheck();
        const { accounts: failedAccounts } = await db.query({
          accounts: { $: { where: { id: warningAccountId } } },
        });
        const { domains: failedDomains } = await db.query({
          domains: { $: { where: { id: warningDomainId } } },
        });
        assertEquals(failedAccounts[0].warningEmailSentAt, 0);
        assertEquals(failedDomains[0].warningEmailSentAt, 0);

        provider.accepting = true;
        await runBillingRenewalCheck();
        const { accounts: sentAccounts } = await db.query({
          accounts: { $: { where: { id: warningAccountId } } },
        });
        const { domains: sentDomains } = await db.query({
          domains: { $: { where: { id: warningDomainId } } },
        });
        assertEquals(
          sentAccounts[0].warningEmailSentAt! >= expiresAt - 3 * dayMs,
          true,
        );
        assertEquals(sentAccounts[0].warningEmailSentAt! < expiresAt, true);
        assertEquals(
          sentDomains[0].warningEmailSentAt! >= expiresAt - 3 * dayMs,
          true,
        );
        assertEquals(sentDomains[0].warningEmailSentAt! < expiresAt, true);
        assertEquals(
          deliveredSubjects.some((subject) => subject.includes(domainName)),
          true,
        );
      } finally {
        setResendEmailTransportForTests(null);
        await db.transact([db.tx.domains[warningDomainId]!.delete()]);
      }
    },
  );

  // Cleanup test entities
  const { accounts: orgAccounts } = await db.query({
    accounts: { $: { where: { "organization.id": testOrgId } } },
  });
  // deno-lint-ignore no-explicit-any
  const deleteOps: any[] = orgAccounts.map((a) =>
    db.tx.accounts[a.id]!.delete()
  );
  deleteOps.push(db.tx.organizations[testOrgId]!.delete());
  deleteOps.push(db.tx.$users[testUserId]!.delete());
  await db.transact(deleteOps);
});
