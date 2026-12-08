import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { seedLocalMockState } from "../src/localMock.ts";
import { handleRequest } from "../src/main.ts";
import { hmacSha256Hex } from "../src/security.ts";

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

const mcpPost = (token: string, body: unknown) =>
  handleRequest(
    new Request("https://api.theagentmail.net/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );

Deno.test("Read-only API key scope: enforces read-only server-side across REST and MCP", async () => {
  const orgId = id();
  const accId = id();
  const msgId = id();
  const orgKey = `am_org_rw_${id()}`;
  const orgReadKey = `am_org_ro_${id()}`;
  const now = Date.now();

  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: "ReadOnly Scope Org",
      createdAt: now,
      balance: 10,
      trialUsed: true,
    }),
    db.tx.accounts[accId]!.update({
      address: `ro-${accId}@theagentmail.net`,
      createdAt: now,
      expiresAt: now + 30 * 86_400_000,
    }),
    db.tx.accounts[accId]!.link({ organization: orgId }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(orgKey),
        prefix: orgKey.slice(0, 10),
        name: "Org RW",
        scope: "read_write",
        createdAt: now,
      })
      .link({ organization: orgId }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(orgReadKey),
        prefix: orgReadKey.slice(0, 10),
        name: "Org RO",
        scope: "read",
        createdAt: now,
      })
      .link({ organization: orgId }),
    db.tx.messages[msgId]!
      .update({
        from: "alerts@example.com",
        to: [`ro-${accId}@theagentmail.net`],
        subject: "Read-only test alert",
        bodyText: "All systems nominal",
        direction: "inbound",
        status: "received",
        timestamp: now,
      })
      .link({ account: accId }),
  ]);

  // Invalid scope is rejected with 400
  const invalidScopeRes = await handleRequest(
    new Request(`https://api.theagentmail.net/v1/accounts/${accId}/api-keys`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${orgKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Bad", scope: "admin" }),
    }),
  );
  assertEquals(invalidScopeRes.status, 400);

  // Mint account-scoped read-only key via API
  const createKeyRes = await handleRequest(
    new Request(`https://api.theagentmail.net/v1/accounts/${accId}/api-keys`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${orgKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Reader", scope: "read" }),
    }),
  );
  assertEquals(createKeyRes.status, 200);
  const { data: keyData } = await createKeyRes.json();
  assertEquals(keyData.scope, "read");
  const roAccKey: string = keyData.key;

  // Read-only account key CAN read account, messages, message detail, and webhooks
  for (
    const path of [
      "/v1/account",
      "/v1/messages",
      `/v1/messages/${msgId}`,
      "/v1/webhooks",
    ]
  ) {
    const res = await handleRequest(
      new Request(`https://api.theagentmail.net${path}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${roAccKey}` },
      }),
    );
    assertEquals(res.status, 200, `Expected 200 on GET ${path}`);
  }

  // Read-only account key CANNOT send email, create/delete webhooks, or delete mailbox
  for (
    const [method, path, body] of [
      [
        "POST",
        "/v1/messages",
        { to: ["x@example.com"], subject: "Hi", text: "Blocked" },
      ],
      [
        "POST",
        `/v1/accounts/${accId}/messages`,
        { to: ["x@example.com"], subject: "Hi", text: "Blocked" },
      ],
      ["POST", "/v1/webhooks", { url: "https://example.com/hook" }],
      ["DELETE", "/v1/webhooks/wh_123", undefined],
      ["DELETE", "/v1/account", undefined],
    ] as const
  ) {
    const res = await handleRequest(
      new Request(`https://api.theagentmail.net${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${roAccKey}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
    assertEquals(res.status, 403, `Expected 403 on ${method} ${path}`);
    const err = await res.json();
    assertEquals(err.code, "FORBIDDEN");
  }

  // Read-only org key CAN list accounts and balance, CANNOT create accounts or mint keys
  assertEquals(
    (await handleRequest(
      new Request("https://api.theagentmail.net/v1/accounts", {
        headers: { Authorization: `Bearer ${orgReadKey}` },
      }),
    )).status,
    200,
  );
  assertEquals(
    (await handleRequest(
      new Request("https://api.theagentmail.net/v1/accounts", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${orgReadKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ address: "blocked-box" }),
      }),
    )).status,
    403,
  );

  // MCP tools/list for read-only account key omits send_email and write tools
  const roToolsRes = await mcpPost(roAccKey, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
  });
  const roTools = (await roToolsRes.json()).result.tools.map(
    (t: { name: string }) => t.name,
  );
  assert(roTools.includes("get_mailbox"));
  assert(roTools.includes("list_messages"));
  assert(roTools.includes("get_message"));
  assert(roTools.includes("get_attachment_url"));
  assert(roTools.includes("list_webhooks"));
  assert(!roTools.includes("send_email"));
  assert(!roTools.includes("create_webhook"));
  assert(!roTools.includes("delete_webhook"));

  // MCP tools/call with read-only account key allows list_messages and blocks send_email
  const roListRes = await mcpPost(roAccKey, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "list_messages", arguments: {} },
  });
  const roListJson = await roListRes.json();
  assertEquals(roListJson.result.isError, false);
  assert(roListJson.result.content[0].text.includes("Read-only test alert"));

  const roSendRes = await mcpPost(roAccKey, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "send_email",
      arguments: { to: ["x@example.com"], subject: "No", text: "Blocked" },
    },
  });
  const roSendJson = await roSendRes.json();
  assertEquals(roSendJson.result.isError, true);
  assert(roSendJson.result.content[0].text.includes("FORBIDDEN"));

  // MCP tools/list & tools/call for read-only org key omits all write tools
  const orgRoToolsRes = await mcpPost(orgReadKey, {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/list",
  });
  const orgRoTools = (await orgRoToolsRes.json()).result.tools.map(
    (t: { name: string }) => t.name,
  );
  assert(orgRoTools.includes("list_mailboxes"));
  assert(orgRoTools.includes("get_balance"));
  assert(!orgRoTools.includes("create_mailbox"));
  assert(!orgRoTools.includes("send_email"));
  assert(!orgRoTools.includes("create_webhook"));
  assert(!orgRoTools.includes("delete_webhook"));

  const orgRoCreateRes = await mcpPost(orgReadKey, {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "create_mailbox", arguments: { address: "nope" } },
  });
  const orgRoCreateJson = await orgRoCreateRes.json();
  assertEquals(orgRoCreateJson.result.isError, true);
  assert(orgRoCreateJson.result.content[0].text.includes("FORBIDDEN"));
});

Deno.test("Local mock mode: seeds inbox, read-only key, attachment download, and signed inbound without external services", async () => {
  const prevMock = Deno.env.get("AGENTMAIL_MOCK");
  const prevGcp = Deno.env.get("GCP_SERVICE_ACCOUNT_KEY");
  const prevResend = Deno.env.get("RESEND_API_KEY");
  Deno.env.set("AGENTMAIL_MOCK", "1");
  Deno.env.delete("GCP_SERVICE_ACCOUNT_KEY");
  Deno.env.delete("RESEND_API_KEY");

  try {
    const seed = await seedLocalMockState();

    // Read-only key can list seeded messages and fetch signed mock attachment URL
    const listRes = await handleRequest(
      new Request("http://localhost:8000/v1/messages", {
        headers: { Authorization: `Bearer ${seed.readOnlyKey}` },
      }),
    );
    assertEquals(listRes.status, 200);
    const { data: msgs } = await listRes.json();
    assert(msgs.some((m: { id: string }) => m.id === seed.messageId));

    const attUrlRes = await handleRequest(
      new Request(
        `http://localhost:8000/v1/messages/${seed.messageId}/attachments/${seed.attachmentId}`,
        { headers: { Authorization: `Bearer ${seed.readOnlyKey}` } },
      ),
    );
    assertEquals(attUrlRes.status, 200);
    const { data: attData } = await attUrlRes.json();
    assert(attData.url.includes("/v1/mock/attachments/"));

    const dlRes = await handleRequest(new Request(attData.url));
    assertEquals(dlRes.status, 200);
    assertEquals(
      await dlRes.text(),
      "Hello from AgentMail local mock mode!\n",
    );

    // Signed inbound email works locally with zero Resend/InstantDB/GCS credentials
    const inboundBody = JSON.stringify({
      from: "sender@example.com",
      to: [seed.address],
      subject: "Local mock inbound",
      text: "Works offline!",
    });
    const sig = await hmacSha256Hex(seed.inboundSecret, inboundBody);
    const inboundRes = await handleRequest(
      new Request("http://localhost:8000/inbound", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-signature": sig,
        },
        body: inboundBody,
      }),
    );
    assertEquals(inboundRes.status, 200);
    assertEquals((await inboundRes.json()).matched, 1);

    // Read-write key can send mock outbound email without Resend API key
    const sendRes = await handleRequest(
      new Request("http://localhost:8000/v1/messages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${seed.accountKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to: ["human@example.com"],
          subject: "Mock outbound",
          text: "Sent locally without Resend",
        }),
      }),
    );
    assertEquals(sendRes.status, 201);
  } finally {
    if (prevMock === undefined) Deno.env.delete("AGENTMAIL_MOCK");
    else Deno.env.set("AGENTMAIL_MOCK", prevMock);
    if (prevGcp !== undefined) Deno.env.set("GCP_SERVICE_ACCOUNT_KEY", prevGcp);
    if (prevResend !== undefined) Deno.env.set("RESEND_API_KEY", prevResend);
  }
});
