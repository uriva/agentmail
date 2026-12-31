import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { deliverInboundToAccount } from "../src/handlers/inbound.ts";
import { buildBlockEmail } from "../src/services/blockNotifier.ts";

Deno.env.set("DENO_ENV", "test");

Deno.test("blocked trial verification emails send a safe email.blocked webhook", async () => {
  let webhookBody = "";
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0 },
    async (req) => {
      webhookBody = await req.text();
      return new Response("ok");
    },
  );
  const orgId = id();
  const accountId = id();
  const accountAddress = `blocked-${accountId}@theagentmail.net`;
  const now = Date.now();

  try {
    await db.transact([
      db.tx.organizations[orgId]!.update({
        name: "Synthetic Trial Organization",
        createdAt: now,
        balance: 0,
        trialUsed: true,
      }),
      db.tx.accounts[accountId]!.update({
        address: accountAddress,
        createdAt: now,
        expiresAt: now + 30 * 24 * 60 * 60 * 1000,
        isFrozen: false,
      }),
      db.tx.accounts[accountId]!.link({ organization: orgId }),
    ]);

    const outcome = await deliverInboundToAccount({
      account: {
        id: accountId,
        address: accountAddress,
        isFrozen: false,
        expiresAt: now + 30 * 24 * 60 * 60 * 1000,
        webhooks: [{
          url: `http://127.0.0.1:${server.addr.port}/blocked`,
          secret: "synthetic-webhook-secret",
          active: true,
        }],
        organization: { id: orgId, admin: false, balance: 0, trialUsed: true },
      },
      email: {
        from: "sender@example.test",
        to: [accountAddress],
        subject: "Synthetic verification code 123456",
        text: "Synthetic private body with code 123456",
        html: "<p>Synthetic private body with code 123456</p>",
      },
      scanResult: { allowed: true, isVerification: true },
    });

    assertEquals(outcome.delivered, true);
    const payload = JSON.parse(webhookBody);
    assertEquals(payload.event, "email.blocked");
    assertEquals(payload.data.reason, "trial_verification");
    assertEquals(payload.data.mailbox, accountAddress);
    assertEquals(payload.data.account_address, accountAddress);
    assertEquals(payload.data.unlockUrl, "https://theagentmail.net/app");
    assertEquals(
      payload.data.nextStep,
      "Add a one-time $5 prepaid balance, then click Resend in your app.",
    );
    assertEquals("from" in payload.data, false);
    assertEquals("subject" in payload.data, false);
    assertEquals("text" in payload.data, false);
    assertEquals("html" in payload.data, false);
    assertEquals(webhookBody.includes("123456"), false);

    const { messages } = await db.query({
      messages: { $: { where: { "account.id": accountId } } },
    });
    await db.transact([
      ...messages.map((message) => db.tx.messages[message.id]!.delete()),
      db.tx.accounts[accountId]!.delete(),
      db.tx.organizations[orgId]!.delete(),
    ]);
  } finally {
    await server.shutdown();
  }
});

Deno.test("trial verification block notification email links directly to /app?intent=paid", () => {
  const email = buildBlockEmail({
    accountAddress: "bot@theagentmail.net",
    blockReason: "trial_verification",
    detail: "noreply@example.test",
  });
  assert(
    email.text.includes("https://theagentmail.net/app?intent=paid"),
    "Trial verification block email should deep-link to /app?intent=paid",
  );
});
