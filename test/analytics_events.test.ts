import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { createAccount } from "../src/handlers/accounts.ts";
import { createAccountApiKey, createApiKey } from "../src/handlers/apiKeys.ts";
import { deliverInboundToAccount } from "../src/handlers/inbound.ts";
import {
  captureOrgEvent,
  setCaptureEventForTests,
} from "../src/services/posthog.ts";
import { safePhoneErrorCode } from "../web/src/PhoneVerification.tsx";

Deno.env.set("DENO_ENV", "test");

type CapturedEvent = {
  distinctId: string;
  event: string;
  properties: Record<string, unknown>;
};

Deno.test("mailbox and inbound analytics include only organization and mailbox ids", async () => {
  const events: CapturedEvent[] = [];
  const orgId = id();
  const trialOrgId = id();
  const trialMailboxId = id();
  const trialMessageId = id();
  const mailboxIds: string[] = [];
  const apiKeyIds: string[] = [];
  setCaptureEventForTests((distinctId, event, properties) => {
    events.push({ distinctId, event, properties });
  });

  try {
    await db.transact([
      db.tx.organizations[orgId]!.update({
        name: "Synthetic Analytics Org",
        createdAt: Date.now(),
        balance: 5,
        admin: true,
      }),
    ]);
    const response = await createAccount(
      new Request("http://localhost/v1/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: `synthetic-${id()}@theagentmail.net` }),
      }),
      {},
      orgId,
    );
    assertEquals(response.status, 201);
    const created = await response.json();
    const mailboxId: string = created.data.id;
    mailboxIds.push(mailboxId);
    const expectedProperties = {
      org_id: orgId,
      mailbox_id: mailboxId,
      $groups: { organization: orgId },
    };
    assertEquals(
      events.find((event) => event.event === "mailbox_created")?.properties,
      expectedProperties,
    );
    assertEquals(
      events.find((event) => event.event === "account_created")?.properties,
      {
        accountId: mailboxId,
        isTrial: false,
        $groups: { organization: orgId },
      },
    );

    const keyResponse = await createAccountApiKey(
      new Request(`http://localhost/v1/accounts/${mailboxId}/api-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "read_write" }),
      }),
      { accountId: mailboxId },
      orgId,
    );
    assertEquals(keyResponse.status, 200);
    const keyData = await keyResponse.json();
    apiKeyIds.push(keyData.data.id);
    const orgKeyResponse = await createApiKey(
      new Request("http://localhost/v1/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "read" }),
      }),
      {},
      orgId,
    );
    assertEquals(orgKeyResponse.status, 200);
    const orgKeyData = await orgKeyResponse.json();
    apiKeyIds.push(orgKeyData.data.id);
    assertEquals(
      events.filter((event) => event.event === "api_key_created").map((e) =>
        e.properties
      ),
      [
        {
          org_id: orgId,
          mailbox_id: mailboxId,
          scope: "read_write",
          $groups: { organization: orgId },
        },
        {
          org_id: orgId,
          scope: "read",
          $groups: { organization: orgId },
        },
      ],
    );

    const account = {
      id: mailboxId,
      address: created.data.address,
      organization: { id: orgId, admin: true },
    };
    const email = {
      from: "sender@example.test",
      to: [account.address],
      subject: "Synthetic inbound message",
      text: "Synthetic message body",
      messageId: id(),
    };
    const deliver = () =>
      deliverInboundToAccount({
        account,
        email,
        scanResult: { allowed: true, isVerification: false },
      });
    assertEquals((await deliver()).delivered, true);
    assertEquals((await deliver()).delivered, false);
    assertEquals(
      events.filter((event) => event.event === "email_received").map((e) =>
        e.properties
      ),
      [expectedProperties],
    );

    await db.transact([
      db.tx.organizations[trialOrgId]!.update({
        name: "Synthetic Trial Org",
        createdAt: Date.now(),
        balance: 0,
        trialUsed: true,
        admin: false,
      }),
      db.tx.accounts[trialMailboxId]!.update({
        address: `trial-${trialMailboxId}@theagentmail.net`,
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        isFrozen: false,
      }),
      db.tx.accounts[trialMailboxId]!.link({ organization: trialOrgId }),
    ]);
    const trialAccount = {
      id: trialMailboxId,
      address: `trial-${trialMailboxId}@theagentmail.net`,
      expiresAt: Date.now() + 60_000,
      isFrozen: false,
      organization: {
        id: trialOrgId,
        balance: 0,
        trialUsed: true,
        admin: false,
      },
    };
    const blockedEmail = {
      from: "synthetic-sender@example.test",
      to: [trialAccount.address],
      subject: "Synthetic verification message",
      text: "Synthetic verification code",
      messageId: trialMessageId,
    };
    const block = () =>
      deliverInboundToAccount({
        account: trialAccount,
        email: blockedEmail,
        scanResult: { allowed: true, isVerification: true },
      });
    assertEquals((await block()).delivered, true);
    assertEquals((await block()).delivered, false);
    assertEquals(
      events.filter((event) => event.event === "trial_email_blocked").map((e) =>
        e.properties
      ),
      [
        {
          org_id: trialOrgId,
          mailbox_id: trialMailboxId,
          $groups: { organization: trialOrgId },
        },
      ],
    );
    assertEquals(
      events.filter((event) => event.event === "trial_verification_blocked")
        .map((e) => e.properties),
      [
        {
          org_id: trialOrgId,
          mailbox_id: trialMailboxId,
          accountId: trialMailboxId,
          $groups: { organization: trialOrgId },
        },
      ],
    );
    mailboxIds.push(trialMailboxId);

    const dashboardSource = await Deno.readTextFile(
      "web/src/AccountMessagesList.tsx",
    );
    assert(dashboardSource.includes('posthog.capture("blocked_email_opened"'));
    assert(dashboardSource.includes("org_id: orgId"));
    assert(dashboardSource.includes("mailbox_id: accountId"));
    const dashboardPageSource = await Deno.readTextFile(
      "web/src/dashboard.tsx",
    );
    assert(
      dashboardPageSource.includes('posthog.capture("inbox_address_copied"'),
    );
    assert(dashboardPageSource.includes('source: "ready_panel"'));
    assert(
      dashboardPageSource.includes('posthog.capture("inbox_mailto_clicked"'),
    );
    assert(dashboardPageSource.includes('"api_key_copied"'));
    assert(dashboardPageSource.includes('"mcp_config_copied"'));
    assert(dashboardPageSource.includes('"mcp_test_prompt_copied"'));
    assert(dashboardPageSource.includes('"agent_prompt_copied"'));
    assert(dashboardPageSource.includes('"curl_snippet_copied"'));
    assert(dashboardPageSource.includes('"topup_cta_clicked"'));
    assert(dashboardPageSource.includes('"zero_mailbox_hero_viewed"'));
    assert(dashboardPageSource.includes('"zero_mailbox_hero_create_clicked"'));
    assert(dashboardPageSource.includes('"checkout_cancelled"'));
    assert(dashboardPageSource.includes('source: "topup"'));
    assert(
      dashboardPageSource.includes('posthog.group("organization", activeOrgId)'),
    );
    assert(dashboardPageSource.includes('"self_test_email_clicked"'));
    assert(dashboardPageSource.includes('"self_test_email_failed"'));
    assert(dashboardPageSource.includes('source: "empty_messages"'));
    assert(dashboardPageSource.includes("Create your first inbox"));
    assert(
      dashboardPageSource.includes(
        "Free 30-day trial · ready to receive email in 1 second",
      ),
    );
    const phoneVerificationSource = await Deno.readTextFile(
      "web/src/PhoneVerification.tsx",
    );
    assert(phoneVerificationSource.includes('"phone_verification_viewed"'));
    assert(phoneVerificationSource.includes('"skip_sms_clicked"'));
    assert(phoneVerificationSource.includes('"checkout_cancelled"'));
    assert(phoneVerificationSource.includes('source: "skip_sms"'));
    assert(phoneVerificationSource.includes('"phone_input_rejected"'));
    assert(phoneVerificationSource.includes('"phone_code_failed"'));
    assert(phoneVerificationSource.includes('"phone_verify_failed"'));
    assert(phoneVerificationSource.includes('"blocked_region"'));
    assert(phoneVerificationSource.includes('"error_banner"'));
    assert(phoneVerificationSource.includes('"secondary_link"'));
    assert(
      phoneVerificationSource.includes(
        "Continue with $5 prepaid deposit (skip SMS)",
      ),
    );
    const pricingSource = await Deno.readTextFile("web/src/pricing.tsx");
    assert(pricingSource.includes('"pricing_cta_clicked"'));
    const compareFiles = [
      "web/src/compareResend.tsx",
      "web/src/compareMailosaur.tsx",
      "web/src/compareMailSlurp.tsx",
      "web/src/compareAgentmailTo.tsx",
    ];
    const compareSources = await Promise.all(
      compareFiles.map((file) => Deno.readTextFile(file)),
    );
    compareSources.forEach((src, i) =>
      assert(
        src.includes('"compare_cta_clicked"'),
        `${compareFiles[i]} should track compare_cta_clicked`,
      )
    );
    const guideFiles = [
      "web/src/guideE2eTesting.tsx",
      "web/src/guidePython.tsx",
      "web/src/guideHermesOpenclaw.tsx",
      "web/src/guideCustomDomains.tsx",
    ];
    const guideSources = await Promise.all(
      guideFiles.map((file) => Deno.readTextFile(file)),
    );
    guideSources.forEach((src, i) =>
      assert(
        src.includes('"guide_cta_clicked"'),
        `${guideFiles[i]} should track guide_cta_clicked`,
      )
    );
    assert(dashboardSource.includes('posthog.capture("inbox_address_copied"'));
    assert(dashboardSource.includes('posthog.capture("inbox_mailto_clicked"'));
    assert(dashboardSource.includes('source: "empty_messages"'));
    assert(
      dashboardSource.includes(
        'posthog.capture("empty_messages_guidance_shown"',
      ),
    );
    const loginSource = await Deno.readTextFile("web/src/login.tsx");
    assert(loginSource.includes('"login_code_sent"'));
    assert(loginSource.includes('"login_code_resent"'));
    assert(loginSource.includes('posthog.capture("login_verified")'));
    const posthogSource = await Deno.readTextFile("web/src/posthog.ts");
    assert(posthogSource.includes('persistence: "sessionStorage"'));
    assert(posthogSource.includes("capture_pageview: false"));
  } finally {
    setCaptureEventForTests();
    const messageResults = await Promise.all(
      mailboxIds.map((mailboxId) =>
        db.query({
          messages: {
            $: { where: { "account.id": mailboxId }, fields: ["id"] },
          },
        })
      ),
    );
    const messages = messageResults.flatMap((result) => result.messages);
    await db.transact([
      ...messages.map((message) => db.tx.messages[message.id]!.delete()),
      ...apiKeyIds.map((apiKeyId) => db.tx.apiKeys[apiKeyId]!.delete()),
      ...mailboxIds.map((mailboxId) => db.tx.accounts[mailboxId]!.delete()),
      db.tx.organizations[orgId]!.delete(),
      db.tx.organizations[trialOrgId]!.delete(),
    ]);
  }
});

Deno.test("captureOrgEvent attaches organization $groups and safePhoneErrorCode strips non-codes", async () => {
  const captured: CapturedEvent[] = [];
  setCaptureEventForTests((distinctId, event, properties) => {
    captured.push({ distinctId, event, properties });
  });
  try {
    await captureOrgEvent("org_synthetic_1", "checkout_started", {
      amount: 5,
      user_id: "user_synthetic_1",
    });
    assertEquals(captured, [
      {
        distinctId: "org_synthetic_1",
        event: "checkout_started",
        properties: {
          amount: 5,
          user_id: "user_synthetic_1",
          $groups: { organization: "org_synthetic_1" },
        },
      },
    ]);
    assertEquals(
      safePhoneErrorCode("HIGH_COST_SMS_REGION", "SEND_FAILED"),
      "HIGH_COST_SMS_REGION",
    );
    assertEquals(
      safePhoneErrorCode("+14155550199", "SEND_FAILED"),
      "SEND_FAILED",
    );
    assertEquals(
      safePhoneErrorCode("Failed for +14155550199", "VERIFY_FAILED"),
      "VERIFY_FAILED",
    );
    assertEquals(safePhoneErrorCode(undefined, "SEND_FAILED"), "SEND_FAILED");
  } finally {
    setCaptureEventForTests();
  }
});
