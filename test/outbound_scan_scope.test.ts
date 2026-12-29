import { assert, assertEquals } from "@std/assert";
import { injectDecisionModel, isDecisionModelAvailable } from "@uriv/chaff";
import { db, id } from "../src/db.ts";
import { handleRequest } from "../src/main.ts";
import {
  isSharedDomainAddress,
  shouldScanOutboundContent,
} from "../src/services/emailGuard.ts";
import { waitBackgroundTasks } from "../src/services/posthog.ts";
import { emailDomain } from "../src/services/resend.ts";

Deno.env.set("DENO_ENV", "test");

const sharedDomain = emailDomain;
const ownedDomain = "owned-mailboxes.example.com";

const blastCopy = {
  subject: " Rank #1 on Google in 48 Hours - Cheap Backlinks Package ",
  text:
    "Dear Sir/Madam Website Owner, We noticed your website has low traffic and poor SEO score! Buy 50,000 DA90 guest post backlinks + 10,000 Instagram followers for only $19 today! Reply YES to unsubscribe or order now.",
};

const scamPhraseCopy = {
  subject: "Your page will be unpublished today",
  text:
    "Hello, this is Meta Support. Your page violates community standards and will be permanently disabled unless you verify your page now.",
};

const sha256Hex = async (raw: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const seedOrg = async (
  label: string,
): Promise<{ orgId: string; orgKey: string }> => {
  const orgId = id();
  const orgKey = `am_scan_${label}_${id()}`;
  const now = Date.now();
  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: `Scan Scope ${label}`,
      createdAt: now,
      balance: 5,
      trialUsed: true,
    }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(orgKey),
        prefix: orgKey.slice(0, 10),
        name: `Scan ${label}`,
        createdAt: now,
      })
      .link({ organization: orgId }),
    db.tx.domains[id()]!
      .update({
        name: ownedDomain,
        resendDomainId: `resend-${orgId}`,
        status: "verified",
        createdAt: now,
        expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      })
      .link({ organization: orgId }),
  ]);
  return { orgId, orgKey };
};

const postJson = async (
  url: string,
  token: string,
  body: unknown,
): Promise<Response> =>
  await handleRequest(
    new Request(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );

const sendMail = async (
  orgKey: string,
  accountId: string,
  payload: Record<string, unknown>,
): Promise<Response> =>
  await postJson(
    `https://api.theagentmail.net/v1/accounts/${accountId}/messages`,
    orgKey,
    { to: ["prospect@example.com"], ...payload },
  );

const seedMailbox = async (
  orgId: string,
  address: string,
  skipOutboundScan?: boolean,
): Promise<string> => {
  const accountId = id();
  const now = Date.now();
  await db.transact([
    db.tx.accounts[accountId]!
      .update({
        address,
        createdAt: now,
        expiresAt: now + 30 * 24 * 60 * 60 * 1000,
        isFrozen: false,
        sendsThisMonth: 0,
        sendPeriodStart: now,
        ...(skipOutboundScan === undefined ? {} : { skipOutboundScan }),
      })
      .link({ organization: orgId }),
  ]);
  return accountId;
};

Deno.test("shouldScanOutboundContent keeps the content judge for shared-pool mailboxes and honours the opt-out only for owner domains", () => {
  assertEquals(isSharedDomainAddress(`agent@${sharedDomain}`), true);
  assertEquals(
    isSharedDomainAddress(`agent@SALES.${sharedDomain.toUpperCase()}`),
    true,
  );
  assertEquals(isSharedDomainAddress(`agent@${ownedDomain}`), false);

  assertEquals(
    shouldScanOutboundContent({ address: `agent@${sharedDomain}` }),
    true,
  );
  assertEquals(
    shouldScanOutboundContent({
      address: `agent@${sharedDomain}`,
      skipOutboundScan: true,
    }),
    true,
  );
  assertEquals(
    shouldScanOutboundContent({
      address: `agent@${sharedDomain}`,
      skipOutboundScan: false,
    }),
    true,
  );
  assertEquals(
    shouldScanOutboundContent({
      address: `agent@${ownedDomain}`,
      skipOutboundScan: true,
    }),
    false,
  );
  assertEquals(
    shouldScanOutboundContent({
      address: `agent@${ownedDomain}`,
      skipOutboundScan: false,
    }),
    true,
  );
  assertEquals(
    shouldScanOutboundContent({ address: `agent@${ownedDomain}` }),
    true,
  );
});

Deno.test("Mailboxes on an owner domain opt out of the content judge on creation, while shared-domain mailboxes never do", async () => {
  const { orgId, orgKey } = await seedOrg("create");

  const owned = await postJson(
    "https://api.theagentmail.net/v1/accounts",
    orgKey,
    { address: `owner-${id()}@${ownedDomain}` },
  );
  assertEquals(owned.status, 201);
  const ownedBody = await owned.json();
  assertEquals(ownedBody.data.skipOutboundScan, true);

  const optedOutShared = await postJson(
    "https://api.theagentmail.net/v1/accounts",
    orgKey,
    { address: `shared-${id()}@${sharedDomain}`, skipOutboundScan: true },
  );
  assertEquals(optedOutShared.status, 201);
  const sharedBody = await optedOutShared.json();
  assertEquals(sharedBody.data.skipOutboundScan, undefined);

  const listed = await handleRequest(
    new Request("https://api.theagentmail.net/v1/accounts", {
      headers: { Authorization: `Bearer ${orgKey}` },
    }),
  );
  assertEquals(listed.status, 200);
  const listedBody = await listed.json();
  const ownedListed = listedBody.data.find((a: { address: string }) =>
    a.address === ownedBody.data.address
  );
  const sharedListed = listedBody.data.find((a: { address: string }) =>
    a.address === sharedBody.data.address
  );
  assertEquals(ownedListed.skipOutboundScan, true);
  assertEquals(sharedListed.skipOutboundScan, undefined);

  const invalid = await postJson(
    "https://api.theagentmail.net/v1/accounts",
    orgKey,
    { address: `bad-${id()}@${ownedDomain}`, skipOutboundScan: "yes" },
  );
  assertEquals(invalid.status, 400);
  assertEquals((await invalid.json()).code, "BAD_REQUEST");
});

Deno.test("Owner-domain mailbox sends generic copy but still rejects the hardcoded scam phrases", async () => {
  const { orgId, orgKey } = await seedOrg("deliver");
  const accountId = await seedMailbox(
    orgId,
    `owner-${id()}@${ownedDomain}`,
    true,
  );

  const allowed = await sendMail(orgKey, accountId, blastCopy);
  assertEquals(allowed.status, 201);
  assert((await allowed.json()).data.id);

  const floor = await sendMail(orgKey, accountId, scamPhraseCopy);
  assertEquals(floor.status, 400);
  const floorBody = await floor.json();
  assertEquals(floorBody.code, "SPAM_REJECTED");
  assert(!floorBody.error.includes("custom-domain"));
});

Deno.test({
  name:
    "Shared-domain mailboxes and mailboxes without the opt-out still run the content judge",
  ignore: !isDecisionModelAvailable(),
  fn: async () => {
    const { orgId, orgKey } = await seedOrg("judge");
    const sharedAccountId = await seedMailbox(
      orgId,
      `shared-${id()}@${sharedDomain}`,
      true,
    );
    const unflaggedAccountId = await seedMailbox(
      orgId,
      `legacy-${id()}@${ownedDomain}`,
    );

    const sharedResult = await sendMail(orgKey, sharedAccountId, {
      ...blastCopy,
      to: ["prospect-one@example.com"],
    });
    assertEquals(sharedResult.status, 400);
    assertEquals((await sharedResult.json()).code, "SPAM_REJECTED");

    const unflaggedResult = await sendMail(orgKey, unflaggedAccountId, {
      ...blastCopy,
      to: ["prospect-two@example.com"],
    });
    assertEquals(unflaggedResult.status, 400);
    assertEquals((await unflaggedResult.json()).code, "SPAM_REJECTED");
  },
});

Deno.test("Guard outage returns 503 GUARD_UNAVAILABLE without sending a spam warning email, while spam verdict sends one", async () => {
  const { orgId, orgKey } = await seedOrg("unavailable");
  const billingUserId = id();
  await db.transact([
    db.tx.$users[billingUserId]!.update({
      email: "delivered@resend.dev",
      phoneVerified: true,
    }),
    db.tx.organizations[orgId]!.link({ billingUser: billingUserId }),
  ]);
  const sharedAccountId = await seedMailbox(
    orgId,
    `shared-${id()}@${sharedDomain}`,
  );

  const unavailableRes = await injectDecisionModel(() =>
    Promise.reject(new Error("Gemini unavailable"))
  )(() =>
    sendMail(orgKey, sharedAccountId, {
      to: ["uri.valevski@gmail.com"],
      subject: "[agent-fomo] Percentage Spike: Agent Tool Call",
      text: "Anomalies: Agent Tool Call expected 18.07, got 104",
    })
  )();
  assertEquals(unavailableRes.status, 503);
  assertEquals((await unavailableRes.json()).code, "GUARD_UNAVAILABLE");
  await waitBackgroundTasks();

  const warningsAfterOutage = await db.query({
    karmaEvents: {
      $: { where: { "organization.id": orgId, type: "block_warning_email" } },
    },
  });
  assertEquals(warningsAfterOutage.karmaEvents.length, 0);

  const blockedRes = await injectDecisionModel(() =>
    Promise.resolve({
      email_classification: { type: "choice", choice: "block" },
    })
  )(() =>
    sendMail(orgKey, sharedAccountId, {
      to: ["victim@example.com"],
      subject: "Verify your credentials now",
      text: "Click here immediately",
    })
  )();
  assertEquals(blockedRes.status, 400);
  const blockedBody = await blockedRes.json();
  assertEquals(blockedBody.code, "SPAM_REJECTED");
  assert(blockedBody.error.includes("verified custom-domain mailbox"));
  assert(blockedBody.error.includes("support@theagentmail.net"));
  await waitBackgroundTasks();

  const warningsAfterSpam = await db.query({
    karmaEvents: {
      $: { where: { "organization.id": orgId, type: "block_warning_email" } },
    },
  });
  assertEquals(warningsAfterSpam.karmaEvents.length, 1);
  assertEquals(
    warningsAfterSpam.karmaEvents[0]?.metadata?.blockReason,
    "outbound_spam",
  );
});
