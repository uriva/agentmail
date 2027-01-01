import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import {
  handleLookupMailbox,
  handleLookupUser,
} from "../src/handlers/supportBot.ts";
import { hmacSha256Hex } from "../src/security.ts";
import {
  buildConnectSnippet,
  connectInboxTabs,
} from "../web/src/ConnectInboxPanel.tsx";

Deno.env.set("DENO_ENV", "test");

const supportSecret = "test-support-enrichment-secret";

const signedSupportRequest = async (
  path: string,
  params: Record<string, unknown>,
): Promise<Request> => {
  const payload = {
    meta: { timestamp: String(Date.now()), nonce: crypto.randomUUID() },
    params,
  };
  const signature = await hmacSha256Hex(supportSecret, JSON.stringify(payload));
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload, signature }),
  });
};

Deno.test("ConnectInboxPanel builds all 5 quickstart tabs with live key and $AGENTMAIL_API_KEY fallback", () => {
  const address = "qa-agent@theagentmail.net";
  const liveKey = "am_live_test_1234567890";

  assertEquals(
    connectInboxTabs.map((t) => t.id),
    ["claude_mcp", "cursor_mcp", "playwright_otp", "python", "curl"],
  );

  connectInboxTabs.forEach((tab) => {
    const withLive = buildConnectSnippet({
      tab: tab.id,
      address,
      apiKey: liveKey,
    });
    assert(
      withLive.includes(liveKey),
      `${tab.id} live snippet must embed newly minted key`,
    );
    assert(
      !withLive.includes("$AGENTMAIL_API_KEY"),
      `${tab.id} live snippet must not fall back to $AGENTMAIL_API_KEY`,
    );

    const afterDismiss = buildConnectSnippet({
      tab: tab.id,
      address,
      apiKey: null,
    });
    assert(
      afterDismiss.includes("$AGENTMAIL_API_KEY"),
      `${tab.id} dismissed snippet must fall back to $AGENTMAIL_API_KEY`,
    );
    assert(!afterDismiss.includes("null"));
    assert(!afterDismiss.includes("undefined"));
  });

  const cursorLive = JSON.parse(
    buildConnectSnippet({ tab: "cursor_mcp", address, apiKey: liveKey }),
  );
  assertEquals(
    cursorLive.mcpServers.agentmail.url,
    "https://api.theagentmail.net/mcp",
  );
  assertEquals(
    cursorLive.mcpServers.agentmail.headers.Authorization,
    `Bearer ${liveKey}`,
  );

  const cursorFallback = JSON.parse(
    buildConnectSnippet({ tab: "cursor_mcp", address, apiKey: undefined }),
  );
  assertEquals(
    cursorFallback.mcpServers.agentmail.headers.Authorization,
    "Bearer $AGENTMAIL_API_KEY",
  );

  const playwrightSnippet = buildConnectSnippet({
    tab: "playwright_otp",
    address,
    apiKey: null,
  });
  assert(playwrightSnippet.includes(address));
  assert(playwrightSnippet.includes("waitForOtp"));
  assert(playwrightSnippet.includes('m.status === "blocked"'));
  assert(
    playwrightSnippet.includes("https://theagentmail.net/app?intent=paid"),
  );

  const pythonSnippet = buildConnectSnippet({
    tab: "python",
    address,
    apiKey: null,
  });
  assert(pythonSnippet.includes(address));
  assert(pythonSnippet.includes("/v1/messages"));

  const curlFallback = buildConnectSnippet({
    tab: "curl",
    address,
    apiKey: null,
  });
  assert(curlFallback.includes(address));
  assert(
    curlFallback.includes('-H "Authorization: Bearer $AGENTMAIL_API_KEY"'),
  );
  assert(
    curlFallback.includes("-X POST https://api.theagentmail.net/v1/messages"),
  );
});

Deno.test("ConnectInboxPanel and Org API key scope UI include telemetry, OTP note, and read-only controls", async () => {
  const [panelSource, dashboardSource] = await Promise.all([
    Deno.readTextFile("web/src/ConnectInboxPanel.tsx"),
    Deno.readTextFile("web/src/dashboard.tsx"),
  ]);

  assert(panelSource.includes('posthog.capture("quickstart_snippet_copied"'));
  assert(panelSource.includes("has_live_key: hasLiveKey"));
  assert(panelSource.includes("tab,"));
  assert(
    panelSource.includes(
      "Receiving OTP/verification codes unlocks immediately with the $5",
    ),
  );

  assert(dashboardSource.includes("<ConnectInboxPanel"));
  assert(dashboardSource.includes('aria-label="Org API key scope"'));
  assert(dashboardSource.includes("Full access"));
  assert(dashboardSource.includes("Read-only (list &amp; read messages)"));
  assert(
    dashboardSource.includes(
      "body: JSON.stringify({ name, scope: selectedScope })",
    ),
  );
});

Deno.test("handleLookupUser returns isPaying, customDomains, and blockedOtpCount accurately", async () => {
  const prevSecret = Deno.env.get("SUPPORT_BOT_SECRET");
  Deno.env.set("SUPPORT_BOT_SECRET", supportSecret);

  const now = Date.now();
  const trialUserId = id();
  const trialOrgId = id();
  const trialAcc1Id = id();
  const trialAcc2Id = id();
  const blockedMsg1Id = id();
  const blockedMsg2Id = id();
  const normalMsgId = id();

  const paidUserId = id();
  const paidOrgId = id();
  const paidAccId = id();
  const verifiedDomainId = id();
  const pendingDomainId = id();

  const trialEmail = `trial-${trialUserId}@example.test`;
  const paidEmail = `paid-${paidUserId}@example.test`;

  try {
    await db.transact([
      db.tx.$users[trialUserId]!.update({
        email: trialEmail,
        phoneVerified: true,
      }),
      db.tx.organizations[trialOrgId]!.update({
        name: "Synthetic Trial Org",
        createdAt: now,
        balance: 0,
        trialUsed: true,
        admin: false,
      }),
      db.tx.$users[trialUserId]!.link({ organizations: trialOrgId }),
      db.tx.accounts[trialAcc1Id]!.update({
        address: `trial-a-${trialAcc1Id}@theagentmail.net`,
        createdAt: now,
      }),
      db.tx.accounts[trialAcc1Id]!.link({ organization: trialOrgId }),
      db.tx.accounts[trialAcc2Id]!.update({
        address: `trial-b-${trialAcc2Id}@theagentmail.net`,
        createdAt: now,
      }),
      db.tx.accounts[trialAcc2Id]!.link({ organization: trialOrgId }),
      db.tx.messages[blockedMsg1Id]!.update({
        from: "auth@service.test",
        to: [`trial-a-${trialAcc1Id}@theagentmail.net`],
        subject: "[Verification email blocked on free trial]",
        bodyText: "Blocked notice",
        direction: "inbound",
        status: "blocked",
        timestamp: now,
      }),
      db.tx.messages[blockedMsg1Id]!.link({ account: trialAcc1Id }),
      db.tx.messages[blockedMsg2Id]!.update({
        from: "auth@other.test",
        to: [`trial-b-${trialAcc2Id}@theagentmail.net`],
        subject: "[Verification email blocked on free trial]",
        bodyText: "Blocked notice",
        direction: "inbound",
        status: "blocked",
        timestamp: now + 1,
      }),
      db.tx.messages[blockedMsg2Id]!.link({ account: trialAcc2Id }),
      db.tx.messages[normalMsgId]!.update({
        from: "friend@example.test",
        to: [`trial-a-${trialAcc1Id}@theagentmail.net`],
        subject: "Regular message",
        bodyText: "Hello!",
        direction: "inbound",
        status: "received",
        timestamp: now + 2,
      }),
      db.tx.messages[normalMsgId]!.link({ account: trialAcc1Id }),

      // Paid org whose balance was spent down to $0, with 2 custom domains
      db.tx.$users[paidUserId]!.update({
        email: paidEmail,
        phoneVerified: true,
      }),
      db.tx.organizations[paidOrgId]!.update({
        name: "Synthetic Paid Org",
        createdAt: now,
        balance: 0,
        trialUsed: true,
        admin: false,
        processedCheckoutSessions: ["cs_test_paid_session"],
      }),
      db.tx.$users[paidUserId]!.link({ organizations: paidOrgId }),
      db.tx.accounts[paidAccId]!.update({
        address: `bot-${paidAccId}@agents.example.test`,
        createdAt: now,
      }),
      db.tx.accounts[paidAccId]!.link({ organization: paidOrgId }),
      db.tx.domains[verifiedDomainId]!.update({
        name: `agents-${verifiedDomainId}.example.test`,
        resendDomainId: `re_secret_${verifiedDomainId}`,
        status: "verified",
        records: [{ type: "TXT", value: "dkim-secret" }],
        createdAt: now,
        verifiedAt: now,
        expiresAt: now + 30 * 86_400_000,
        isFrozen: false,
      }),
      db.tx.domains[verifiedDomainId]!.link({ organization: paidOrgId }),
      db.tx.domains[pendingDomainId]!.update({
        name: `mail-${pendingDomainId}.example.test`,
        resendDomainId: `re_secret_${pendingDomainId}`,
        status: "pending",
        createdAt: now,
        isFrozen: true,
      }),
      db.tx.domains[pendingDomainId]!.link({ organization: paidOrgId }),
    ]);

    const trialRes = await handleLookupUser(
      await signedSupportRequest("/v1/support/tools/lookup-user", {
        email: trialEmail,
      }),
    );
    assertEquals(trialRes.status, 200);
    const trialData = await trialRes.json();
    assertEquals(trialData.found, true);
    assertEquals(trialData.isPaying, false);
    assertEquals(trialData.organization.isPaying, false);
    assertEquals(trialData.blockedOtpCount, 2);
    assertEquals(trialData.customDomains, []);
    assertEquals(trialData.mailboxes.length, 2);
    assertEquals(
      trialData.mailboxes.reduce(
        (sum: number, m: { blockedOtpCount: number }) =>
          sum + m.blockedOtpCount,
        0,
      ),
      2,
    );

    const paidRes = await handleLookupUser(
      await signedSupportRequest("/v1/support/tools/lookup-user", {
        email: paidEmail,
      }),
    );
    assertEquals(paidRes.status, 200);
    const paidData = await paidRes.json();
    assertEquals(paidData.found, true);
    assertEquals(paidData.isPaying, true);
    assertEquals(paidData.organization.isPaying, true);
    assertEquals(paidData.blockedOtpCount, 0);
    assertEquals(paidData.customDomains.length, 2);

    const verifiedEntry = paidData.customDomains.find(
      (d: { id: string }) => d.id === verifiedDomainId,
    );
    assertEquals(verifiedEntry.status, "verified");
    assertEquals(verifiedEntry.isFrozen, false);
    assertEquals(typeof verifiedEntry.expiresAt, "string");
    assertEquals("resendDomainId" in verifiedEntry, false);
    assertEquals("records" in verifiedEntry, false);

    const pendingEntry = paidData.customDomains.find(
      (d: { id: string }) => d.id === pendingDomainId,
    );
    assertEquals(pendingEntry.status, "pending");
    assertEquals(pendingEntry.isFrozen, true);
    assertEquals(pendingEntry.expiresAt, null);

    const mailboxRes = await handleLookupMailbox(
      await signedSupportRequest("/v1/support/tools/lookup-mailbox", {
        address: `bot-${paidAccId}@agents.example.test`,
      }),
    );
    assertEquals(mailboxRes.status, 200);
    const mailboxData = await mailboxRes.json();
    assertEquals(mailboxData.organization.isPaying, true);
  } finally {
    if (prevSecret === undefined) Deno.env.delete("SUPPORT_BOT_SECRET");
    else Deno.env.set("SUPPORT_BOT_SECRET", prevSecret);
    await db.transact([
      db.tx.messages[blockedMsg1Id]!.delete(),
      db.tx.messages[blockedMsg2Id]!.delete(),
      db.tx.messages[normalMsgId]!.delete(),
      db.tx.domains[verifiedDomainId]!.delete(),
      db.tx.domains[pendingDomainId]!.delete(),
      db.tx.accounts[trialAcc1Id]!.delete(),
      db.tx.accounts[trialAcc2Id]!.delete(),
      db.tx.accounts[paidAccId]!.delete(),
      db.tx.organizations[trialOrgId]!.delete(),
      db.tx.organizations[paidOrgId]!.delete(),
      db.tx.$users[trialUserId]!.delete(),
      db.tx.$users[paidUserId]!.delete(),
    ]);
  }
});
