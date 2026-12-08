import { db, id } from "./db.ts";
import { emailDomain } from "./services/resend.ts";
import { uploadFile } from "./services/storage.ts";

const defaultMockInboundSecret = "mock-inbound-secret";

const sha256Hex = async (raw: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

export type LocalMockSeed = {
  readonly orgId: string;
  readonly accountId: string;
  readonly address: string;
  readonly messageId: string;
  readonly attachmentId: string;
  readonly orgKey: string;
  readonly accountKey: string;
  readonly readOnlyKey: string;
  readonly inboundSecret: string;
};

export const seedLocalMockState = async (): Promise<LocalMockSeed> => {
  const inboundSecret = Deno.env.get("INBOUND_WEBHOOK_SECRET") ||
    defaultMockInboundSecret;
  if (!Deno.env.get("INBOUND_WEBHOOK_SECRET")) {
    Deno.env.set("INBOUND_WEBHOOK_SECRET", inboundSecret);
  }

  const now = Date.now();
  const orgId = id();
  const accountId = id();
  const messageId = id();
  const attachmentId = id();
  const address = `agent@${emailDomain}`;
  const orgKey = "am_mock_org_00000000000000000000000000000001";
  const accountKey = "am_mock_rw_00000000000000000000000000000002";
  const readOnlyKey = "am_mock_ro_00000000000000000000000000000003";
  const storageKey = `${orgId}/${accountId}/${attachmentId}/welcome.txt`;
  const sampleBytes = new TextEncoder().encode(
    "Hello from AgentMail local mock mode!\n",
  );

  await uploadFile(storageKey, sampleBytes, "text/plain");

  const [orgHash, rwHash, roHash] = await Promise.all([
    sha256Hex(orgKey),
    sha256Hex(accountKey),
    sha256Hex(readOnlyKey),
  ]);

  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: "Local Mock Org",
      createdAt: now,
      admin: true,
      balance: 100,
      trialUsed: true,
    }),
    db.tx.accounts[accountId]!.update({
      address,
      displayName: "Local Mock Agent",
      createdAt: now,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      isFrozen: false,
      sendsThisMonth: 0,
      sendPeriodStart: now,
    }),
    db.tx.accounts[accountId]!.link({ organization: orgId }),
    db.tx.apiKeys[id()]!.update({
      keyHash: orgHash,
      prefix: orgKey.slice(0, 10),
      name: "Local Mock Org Key",
      scope: "read_write",
      createdAt: now,
    }),
    db.tx.apiKeys[id()]!.update({
      keyHash: rwHash,
      prefix: accountKey.slice(0, 10),
      name: "Local Mock Account Key (read_write)",
      scope: "read_write",
      createdAt: now,
    }),
    db.tx.apiKeys[id()]!.update({
      keyHash: roHash,
      prefix: readOnlyKey.slice(0, 10),
      name: "Local Mock Account Key (read)",
      scope: "read",
      createdAt: now,
    }),
    db.tx.messages[messageId]!.update({
      from: "welcome@example.com",
      to: [address],
      subject: "Welcome to AgentMail local mock mode",
      bodyText:
        "Zero external services required. Try GET /v1/messages, POST /mcp, or POST /inbound.",
      bodyHtml:
        "<p>Zero external services required. Try <code>GET /v1/messages</code>, <code>POST /mcp</code>, or <code>POST /inbound</code>.</p>",
      direction: "inbound",
      status: "received",
      timestamp: now,
      externalId: `<mock-welcome-${messageId}@example.com>`,
    }),
    db.tx.messages[messageId]!.link({ account: accountId }),
    db.tx.attachments[attachmentId]!.update({
      filename: "welcome.txt",
      contentType: "text/plain",
      size: sampleBytes.byteLength,
      storageKey,
      createdAt: now,
    }),
    db.tx.attachments[attachmentId]!.link({ message: messageId }),
  ]);

  const { apiKeys } = await db.query({ apiKeys: {} });
  const keyLinks = apiKeys.flatMap((k) =>
    k.keyHash === orgHash
      ? [db.tx.apiKeys[k.id]!.link({ organization: orgId })]
      : k.keyHash === rwHash || k.keyHash === roHash
      ? [db.tx.apiKeys[k.id]!.link({ organization: orgId, account: accountId })]
      : []
  );
  if (keyLinks.length > 0) {
    await db.transact(keyLinks);
  }

  return {
    orgId,
    accountId,
    address,
    messageId,
    attachmentId,
    orgKey,
    accountKey,
    readOnlyKey,
    inboundSecret,
  };
};

export const printLocalMockBanner = (
  seed: LocalMockSeed,
  port: number,
): void => {
  const base = `http://localhost:${port}`;
  console.log(`
AgentMail local mock mode running on ${base}
(in-memory InstantDB + in-memory attachments + mock Resend — zero external credentials needed)

Seeded mailbox: ${seed.address} (accountId: ${seed.accountId})
  Org key (read_write):     ${seed.orgKey}
  Account key (read_write): ${seed.accountKey}
  Account key (read-only):  ${seed.readOnlyKey}
  INBOUND_WEBHOOK_SECRET:   ${seed.inboundSecret}

Quick checks:
  # List messages (read-only key)
  curl -H "Authorization: Bearer ${seed.readOnlyKey}" ${base}/v1/messages

  # MCP tools/list (read-only key — omits send_email)
  curl -X POST ${base}/mcp -H "Authorization: Bearer ${seed.readOnlyKey}" \\
    -H "Content-Type: application/json" \\
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
`);
};
