import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { handleRequest } from "../src/main.ts";
import { generateSupportPrompt } from "../src/planData.ts";
import { isNoIndexAssetPath } from "../src/worker.ts";

Deno.env.set("DENO_ENV", "test");

const sha256Hex = async (raw: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

Deno.test("GET /v1/messages returns messages sorted newest-first by timestamp", async () => {
  const orgId = id();
  const accountId = id();
  const accountKeyId = id();
  const orgKeyId = id();
  const accountKey = `am_${id()}`;
  const orgKey = `am_${id()}`;
  const oldestId = id();
  const newestId = id();
  const middleId = id();
  const now = Date.now();

  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: "Sort Test Org",
      createdAt: now,
      balance: 5,
      trialUsed: true,
    }),
    db.tx.accounts[accountId]!.update({
      address: `sort-${accountId}@theagentmail.net`,
      createdAt: now,
    }),
    db.tx.accounts[accountId]!.link({ organization: orgId }),
    db.tx.apiKeys[accountKeyId]!
      .update({
        keyHash: await sha256Hex(accountKey),
        prefix: accountKey.slice(0, 10),
        name: "Account Sort Key",
        scope: "read_write",
        createdAt: now,
      })
      .link({ organization: orgId, account: accountId }),
    db.tx.apiKeys[orgKeyId]!
      .update({
        keyHash: await sha256Hex(orgKey),
        prefix: orgKey.slice(0, 10),
        name: "Org Sort Key",
        scope: "read_write",
        createdAt: now,
      })
      .link({ organization: orgId }),
    db.tx.messages[oldestId]!
      .update({
        from: "sender@example.test",
        to: [`sort-${accountId}@theagentmail.net`],
        subject: "Oldest message",
        bodyText: "first",
        direction: "inbound",
        status: "received",
        timestamp: 1000,
      })
      .link({ account: accountId }),
    db.tx.messages[newestId]!
      .update({
        from: `sort-${accountId}@theagentmail.net`,
        to: ["recipient@example.test"],
        subject: "Newest message",
        bodyText: "third",
        direction: "outbound",
        status: "sent",
        timestamp: 3000,
      })
      .link({ account: accountId }),
    db.tx.messages[middleId]!
      .update({
        from: "sender@example.test",
        to: [`sort-${accountId}@theagentmail.net`],
        subject: "Middle message",
        bodyText: "second",
        direction: "inbound",
        status: "received",
        timestamp: 2000,
      })
      .link({ account: accountId }),
  ]);

  try {
    const shortcutRes = await handleRequest(
      new Request("https://api.theagentmail.net/v1/messages", {
        headers: { Authorization: `Bearer ${accountKey}` },
      }),
    );
    assertEquals(shortcutRes.status, 200);
    const shortcutJson = await shortcutRes.json();
    assertEquals(
      shortcutJson.data.map((m: { id: string; timestamp: number }) => [
        m.id,
        m.timestamp,
      ]),
      [
        [newestId, 3000],
        [middleId, 2000],
        [oldestId, 1000],
      ],
    );

    const orgRes = await handleRequest(
      new Request(
        `https://api.theagentmail.net/v1/accounts/${accountId}/messages`,
        {
          headers: { Authorization: `Bearer ${orgKey}` },
        },
      ),
    );
    assertEquals(orgRes.status, 200);
    const orgJson = await orgRes.json();
    assertEquals(
      orgJson.data.map((m: { id: string }) => m.id),
      [newestId, middleId, oldestId],
    );
  } finally {
    await db.transact([
      db.tx.messages[oldestId]!.delete(),
      db.tx.messages[newestId]!.delete(),
      db.tx.messages[middleId]!.delete(),
      db.tx.apiKeys[accountKeyId]!.delete(),
      db.tx.apiKeys[orgKeyId]!.delete(),
      db.tx.accounts[accountId]!.delete(),
      db.tx.organizations[orgId]!.delete(),
    ]);
  }
});

Deno.test("UI, docs, and SEO regression guards stay aligned", async () => {
  const [
    docsTsx,
    landingTsx,
    dashboardTsx,
    messagesListTsx,
    llmsTxt,
    skillMd,
  ] = await Promise.all([
    Deno.readTextFile("web/src/docs.tsx"),
    Deno.readTextFile("web/src/landing.tsx"),
    Deno.readTextFile("web/src/dashboard.tsx"),
    Deno.readTextFile("web/src/AccountMessagesList.tsx"),
    Deno.readTextFile("web/public/llms.txt"),
    Deno.readTextFile("skills/theagentmail/SKILL.md"),
  ]);
  const supportPrompt = generateSupportPrompt();

  // Docs & support prompt drift checks
  assert(docsTsx.includes('"bodyText":'));
  assert(docsTsx.includes('"bodyHtml":'));
  assert(docsTsx.includes('"status": "sent"'));
  assert(!docsTsx.includes('"status": "queued"'));
  assert(
    docsTsx.includes(
      "https://theagentmail.net/app?checkout=success&session_id={CHECKOUT_SESSION_ID}",
    ),
  );
  assert(!docsTsx.includes("my-app.example.com"));
  assert(
    docsTsx.includes("npx skills add uriva/agentmail --skill theagentmail"),
  );
  assert(!docsTsx.includes("opencode skill install"));
  assert(!docsTsx.includes("am_org_"));
  assert(!landingTsx.includes("am_live_"));
  assert(!llmsTxt.includes("am_org_"));
  assert(!skillMd.includes("am_org_"));
  assert(!supportPrompt.includes("am_org_"));
  assert(supportPrompt.includes("POST /v1/api-keys"));

  // AccountMessagesList outbound To & PostHog helper checks
  assert(!messagesListTsx.includes('import("posthog-js")'));
  assert(!messagesListTsx.includes("To: ${accountAddress}"));
  assert(messagesListTsx.includes("To: ${toDisplay}"));

  // Dashboard trial quota & CustomDomainsSection topup state checks
  assert(dashboardTsx.includes("const isPaid = isAdmin || Boolean(propIsPaid) || currentBalance > 0;"));
  assert(
    dashboardTsx.includes(
      "const limits = isPaid ? planDetails.limits.paid : planDetails.limits.trial;",
    ),
  );
  assert(dashboardTsx.includes("topupLoading={customDomainTopupLoading}"));
  assert(dashboardTsx.includes("topupError={customDomainTopupError}"));

  // Landing hero disambiguation & worker noindex path checks
  assert(landingTsx.includes("Open-source MIT"));
  assert(
    landingTsx.indexOf("vs agentmail.to") <
      landingTsx.indexOf("01 — How it works"),
  );
  assert(
    landingTsx.indexOf("vs Resend") < landingTsx.indexOf("01 — How it works"),
  );
  assertEquals(isNoIndexAssetPath("/login"), true);
  assertEquals(isNoIndexAssetPath("/login/"), true);
  assertEquals(isNoIndexAssetPath("/app"), true);
  assertEquals(isNoIndexAssetPath("/"), false);
  assertEquals(isNoIndexAssetPath("/pricing"), false);
});
