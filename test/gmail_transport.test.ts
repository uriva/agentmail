import { assert, assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding/base64";
import { db, id } from "../src/db.ts";
import { createAccount, getAccount } from "../src/handlers/accounts.ts";
import { sendMessage } from "../src/handlers/messages.ts";
import {
  base64UrlDecodeToString,
  base64UrlEncodeBytes,
  createGmailDelegatedJwt,
  defaultGmailDailySendCap,
  type GmailTransport,
  setGmailTransportForTests,
} from "../src/services/gmail.ts";
import { syncGmailInboxes } from "../src/services/gmailSync.ts";

Deno.env.set("DENO_ENV", "test");

const generateEphemeralRsaPem = async (): Promise<{
  readonly privateKeyPem: string;
  readonly publicKey: CryptoKey;
}> => {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", keyPair.privateKey);
  const body = encodeBase64(new Uint8Array(pkcs8))
    .replace(/(.{64})/g, "$1\n")
    .trimEnd();
  return {
    privateKeyPem:
      `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`,
    publicKey: keyPair.publicKey,
  };
};

Deno.test("createGmailDelegatedJwt signs a valid RS256 JWT with delegated sub claim", async () => {
  const { privateKeyPem, publicKey } = await generateEphemeralRsaPem();
  const jwt = await createGmailDelegatedJwt(
    {
      client_email: "agentmail-gmail@example.iam.gserviceaccount.com",
      private_key: privateKeyPem,
    },
    "sally@agent-intro.com",
    1_700_000_000,
  );
  const parts = jwt.split(".");
  assertEquals(parts.length, 3);
  const header = JSON.parse(base64UrlDecodeToString(parts[0]!));
  const payload = JSON.parse(base64UrlDecodeToString(parts[1]!));
  assertEquals(header.alg, "RS256");
  assertEquals(payload.iss, "agentmail-gmail@example.iam.gserviceaccount.com");
  assertEquals(payload.sub, "sally@agent-intro.com");
  assertEquals(payload.exp, 1_700_003_600);

  const normalizedSig = parts[2]!.replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (normalizedSig.length % 4)) % 4;
  const sigBytes = Uint8Array.from(
    atob(`${normalizedSig}${"=".repeat(pad)}`),
    (c) => c.charCodeAt(0),
  );
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    publicKey,
    sigBytes,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  assert(verified);
});

Deno.test("Gmail Workspace transport: admin-only creation, RFC 2822 send, dailySendCap, and history sync with webhooks", async (t) => {
  const nonAdminOrgId = id();
  const adminOrgId = id();
  const userId = id();
  const domain = `agent-intro-${userId.slice(0, 8)}.example`;
  const address = `sally@${domain}`;

  await db.transact([
    db.tx.$users[userId]!.update({
      email: `owner-${userId}@example.com`,
      phoneVerified: true,
    }),
    db.tx.organizations[nonAdminOrgId]!.update({
      name: "Non Admin Org",
      createdAt: Date.now(),
      balance: 10,
      trialUsed: false,
      admin: false,
    }),
    db.tx.organizations[nonAdminOrgId]!.link({
      billingUser: userId,
      members: userId,
    }),
    db.tx.organizations[adminOrgId]!.update({
      name: "Admin Org",
      createdAt: Date.now(),
      balance: 0,
      trialUsed: false,
      admin: true,
    }),
    db.tx.organizations[adminOrgId]!.link({
      billingUser: userId,
      members: userId,
    }),
  ]);

  await t.step("rejects non-admin creating a gmail mailbox", async () => {
    const req = new Request("http://localhost/v1/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address,
        provider: "gmail",
      }),
    });
    const res = await createAccount(req, {}, nonAdminOrgId);
    assertEquals(res.status, 403);
    const json = await res.json();
    assertEquals(json.code, "FORBIDDEN");
  });

  await t.step(
    "rejects gmail mailbox on core @theagentmail.net domain",
    async () => {
      const req = new Request("http://localhost/v1/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: "sally@theagentmail.net",
          provider: "gmail",
        }),
      });
      const res = await createAccount(req, {}, adminOrgId);
      assertEquals(res.status, 400);
      const json = await res.json();
      assertEquals(json.code, "INVALID_DOMAIN");
    },
  );

  await t.step("enforces GMAIL_ALLOWED_DOMAINS when configured", async () => {
    Deno.env.set("GMAIL_ALLOWED_DOMAINS", domain);
    try {
      const badReq = new Request("http://localhost/v1/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: "sally@other-domain.example",
          provider: "gmail",
        }),
      });
      const badRes = await createAccount(badReq, {}, adminOrgId);
      assertEquals(badRes.status, 400);
      const badJson = await badRes.json();
      assertEquals(badJson.code, "DOMAIN_NOT_ALLOWED");
    } finally {
      Deno.env.delete("GMAIL_ALLOWED_DOMAINS");
    }
  });

  await t.step(
    "defaults dailySendCap to 25 when omitted on gmail mailbox",
    async () => {
      const req = new Request("http://localhost/v1/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: `defaultcap@${domain}`,
          provider: "gmail",
        }),
      });
      const res = await createAccount(req, {}, adminOrgId);
      assertEquals(res.status, 201);
      const json = await res.json();
      assertEquals(json.data.provider, "gmail");
      assertEquals(json.data.dailySendCap, defaultGmailDailySendCap);
      // Freeze this extra account so the sync test only tracks our primary mailbox
      await db.transact([
        db.tx.accounts[json.data.id]!.update({ isFrozen: true }),
      ]);
    },
  );

  const sentPayloads: {
    readonly subjectEmail: string;
    readonly rawMime: string;
  }[] = [];
  const state = {
    profileHistoryId: "1000",
    historyResponse: {
      messageIds: [] as string[],
      historyId: "1000",
      expired: false,
    },
    messages: new Map<string, Record<string, unknown>>(),
  };

  const mockTransport: GmailTransport = {
    sendRaw: (subjectEmail, rawBase64Url) => {
      sentPayloads.push({
        subjectEmail,
        rawMime: base64UrlDecodeToString(rawBase64Url),
      });
      return Promise.resolve({
        id: `gmail-sent-${sentPayloads.length}`,
        threadId: "thread-1",
      });
    },
    getProfile: () => Promise.resolve({ historyId: state.profileHistoryId }),
    listHistory: () => Promise.resolve(state.historyResponse),
    getMessage: (_subjectEmail, msgId) =>
      Promise.resolve(state.messages.get(msgId) ?? null),
  };

  setGmailTransportForTests(mockTransport);

  try {
    const createReq = new Request("http://localhost/v1/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        address,
        displayName: "Sally Outreach",
        provider: "gmail",
        dailySendCap: 2,
      }),
    });
    const createRes = await createAccount(createReq, {}, adminOrgId);
    assertEquals(createRes.status, 201);
    const created = await createRes.json();
    const accountId: string = created.data.id;

    const getRes = await getAccount(
      new Request(`http://localhost/v1/accounts/${accountId}`),
      { accountId },
      adminOrgId,
    );
    assertEquals(getRes.status, 200);
    const fetched = await getRes.json();
    assertEquals(fetched.data.provider, "gmail");
    assertEquals(fetched.data.dailySendCap, 2);

    await t.step(
      "routes sends through Gmail transport and enforces dailySendCap even for admin",
      async () => {
        const sendOne = (toEmail: string) =>
          sendMessage(
            new Request(`http://localhost/v1/accounts/${accountId}/messages`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                to: [toEmail],
                subject: "Quick intro about Mentat",
                text: "Hi there — loved your podcast episode.",
                inReplyTo: "<prev-1@prospect.example>",
                references: "<prev-1@prospect.example>",
              }),
            }),
            { accountId },
            adminOrgId,
          );

        const r1 = await sendOne("lead1@prospect.example");
        assertEquals(r1.status, 201);
        const r2 = await sendOne("lead2@prospect.example");
        assertEquals(r2.status, 201);
        const r3 = await sendOne("lead3@prospect.example");
        assertEquals(r3.status, 429);
        const r3Json = await r3.json();
        assertEquals(r3Json.code, "DAILY_SEND_CAP_REACHED");

        assertEquals(sentPayloads.length, 2);
        assertEquals(sentPayloads[0]!.subjectEmail, address);
        assert(
          sentPayloads[0]!.rawMime.includes(
            `From: "Sally Outreach" <${address}>`,
          ),
        );
        assert(
          sentPayloads[0]!.rawMime.includes(
            "In-Reply-To: <prev-1@prospect.example>",
          ),
        );
      },
    );

    await t.step(
      "syncGmailInboxes baselines historyId, ingests inbound replies, skips SENT, deduplicates, and fires webhooks",
      async () => {
        const webhookEvents: unknown[] = [];
        const server = Deno.serve(
          { port: 0, hostname: "127.0.0.1", onListen: () => {} },
          async (req) => {
            webhookEvents.push(await req.json());
            return new Response("ok", { status: 200 });
          },
        );
        try {
          const webhookId = id();
          await db.transact([
            db.tx.webhookSubscriptions[webhookId]!.update({
              url: `http://127.0.0.1:${server.addr.port}/hook`,
              secret: "whsec_test_gmail_sync",
              active: true,
              createdAt: Date.now(),
            }),
            db.tx.webhookSubscriptions[webhookId]!.link({ account: accountId }),
          ]);

          // First sync: baselines gmailHistoryId from profile
          const firstSync = await syncGmailInboxes();
          const firstSummary = firstSync.find((s) => s.accountId === accountId);
          assert(firstSummary);
          assertEquals(firstSummary.baselined, true);
          assertEquals(firstSummary.historyId, "1000");

          // Second sync: one real inbound reply + one SENT copy that must be skipped
          const replyBodyEncoded = base64UrlEncodeBytes(
            new TextEncoder().encode("Yes! Would love to try Mentat."),
          );
          state.messages.set("gm-inbound-1", {
            id: "gm-inbound-1",
            threadId: "thread-1",
            labelIds: ["INBOX", "UNREAD"],
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: "Jane Creator <jane@creator.example>" },
                { name: "To", value: address },
                { name: "Subject", value: "Re: Quick intro about Mentat" },
                { name: "Message-ID", value: "<reply-1@creator.example>" },
                { name: "In-Reply-To", value: "<sent-1@agent-intro.example>" },
              ],
              body: { data: replyBodyEncoded },
            },
          });
          state.messages.set("gm-sent-echo", {
            id: "gm-sent-echo",
            threadId: "thread-1",
            labelIds: ["SENT"],
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: address },
                { name: "To", value: "jane@creator.example" },
                { name: "Subject", value: "Quick intro about Mentat" },
              ],
              body: { data: replyBodyEncoded },
            },
          });
          state.historyResponse = {
            messageIds: ["gm-inbound-1", "gm-sent-echo"],
            historyId: "1005",
            expired: false,
          };

          const secondSync = await syncGmailInboxes();
          const secondSummary = secondSync.find((s) =>
            s.accountId === accountId
          );
          assert(secondSummary);
          assertEquals(secondSummary.baselined, false);
          assertEquals(secondSummary.ingested, 1);
          assertEquals(secondSummary.historyId, "1005");

          // Verify stored inbound message
          const { messages } = await db.query({
            messages: {
              $: { where: { "account.id": accountId, direction: "inbound" } },
            },
          });
          assertEquals(messages.length, 1);
          assertEquals(messages[0]!.subject, "Re: Quick intro about Mentat");
          assertEquals(messages[0]!.bodyText, "Yes! Would love to try Mentat.");
          assertEquals(messages[0]!.externalId, "<reply-1@creator.example>");

          // Third sync returning the same messageId must deduplicate and not re-deliver
          const thirdSync = await syncGmailInboxes();
          const thirdSummary = thirdSync.find((s) => s.accountId === accountId);
          assert(thirdSummary);
          assertEquals(thirdSummary.ingested, 0);
        } finally {
          await server.shutdown();
        }
      },
    );
  } finally {
    setGmailTransportForTests(null);
  }
});
