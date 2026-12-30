import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { handleRequest } from "../src/main.ts";
import {
  setCaptureEventForTests,
  waitBackgroundTasks,
} from "../src/services/posthog.ts";

Deno.env.set("DENO_ENV", "test");

type CapturedEvent = {
  readonly distinctId: string;
  readonly event: string;
  readonly properties: Record<string, unknown>;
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

const mcpPost = (token: string | null, body: unknown): Promise<Response> =>
  handleRequest(
    new Request("https://api.theagentmail.net/mcp", {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );

Deno.test("MCP initialize/tools/call, api_key_first_used, and api_request_error emit zero-PII telemetry", async () => {
  const events: CapturedEvent[] = [];
  const orgId = id();
  const accId = id();
  const msgId = id();
  const freshAccKeyId = id();
  const usedAccKeyId = id();
  const orgKeyId = id();
  const readOnlyKeyId = id();
  const freshAccKey = `am_fresh_${id()}`;
  const usedAccKey = `am_used_${id()}`;
  const orgKey = `am_org_${id()}`;
  const readOnlyKey = `am_ro_${id()}`;
  const secretSubject = "Confidential OTP 987654";
  const secretBody = "Super secret body payload do not log";
  const secretRecipient = "private-recipient@example.test";
  const mailboxAddress = `telemetry-${accId}@theagentmail.net`;
  const now = Date.now();

  const orgGroup = { organization: orgId };

  setCaptureEventForTests((distinctId, event, properties) => {
    events.push({ distinctId, event, properties });
  });

  try {
    await db.transact([
      db.tx.organizations[orgId]!.update({
        name: "Synthetic Telemetry Org",
        createdAt: now,
        balance: 5,
        trialUsed: true,
      }),
      db.tx.accounts[accId]!
        .update({
          address: mailboxAddress,
          createdAt: now,
          expiresAt: now + 30 * 86_400_000,
        })
        .link({ organization: orgId }),
      db.tx.apiKeys[freshAccKeyId]!
        .update({
          keyHash: await sha256Hex(freshAccKey),
          prefix: freshAccKey.slice(0, 10),
          name: "Fresh Account Key",
          scope: "read_write",
          createdAt: now,
        })
        .link({ organization: orgId, account: accId }),
      db.tx.apiKeys[usedAccKeyId]!
        .update({
          keyHash: await sha256Hex(usedAccKey),
          prefix: usedAccKey.slice(0, 10),
          name: "Already Used Account Key",
          scope: "read_write",
          createdAt: now - 60_000,
          lastUsedAt: now - 10_000,
        })
        .link({ organization: orgId, account: accId }),
      db.tx.apiKeys[orgKeyId]!
        .update({
          keyHash: await sha256Hex(orgKey),
          prefix: orgKey.slice(0, 10),
          name: "Fresh Org Key",
          scope: "read_write",
          createdAt: now,
        })
        .link({ organization: orgId }),
      db.tx.apiKeys[readOnlyKeyId]!
        .update({
          keyHash: await sha256Hex(readOnlyKey),
          prefix: readOnlyKey.slice(0, 10),
          name: "Fresh Read-Only Key",
          scope: "read",
          createdAt: now,
        })
        .link({ organization: orgId, account: accId }),
      db.tx.messages[msgId]!
        .update({
          from: "sender@example.test",
          to: [mailboxAddress],
          subject: secretSubject,
          bodyText: secretBody,
          direction: "inbound",
          status: "received",
          timestamp: now,
        })
        .link({ account: accId }),
    ]);

    // 1. Unauthenticated MCP initialize, tools/list, unknown method, and parse errors emit no telemetry.
    const unauthInit = await mcpPost(null, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "scanner-bot" },
      },
    });
    assertEquals(unauthInit.status, 200);
    const unauthToolsList = await mcpPost(null, {
      jsonrpc: "2.0",
      id: 11,
      method: "tools/list",
    });
    assertEquals(unauthToolsList.status, 200);
    const unauthMethodErr = await mcpPost(null, {
      jsonrpc: "2.0",
      id: 12,
      method: "prompts/list",
    });
    assertEquals(unauthMethodErr.status, 200);
    const unauthParseErr = await handleRequest(
      new Request("https://api.theagentmail.net/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      }),
    );
    assertEquals(unauthParseErr.status, 400);
    await waitBackgroundTasks();
    assertEquals(events.length, 0);

    // 2. First use of freshAccKey via MCP initialize emits api_key_first_used + mcp_initialized.
    const initRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 2,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "claude-code" },
      },
    });
    assertEquals(initRes.status, 200);
    await waitBackgroundTasks();

    const firstUseEvents = events.filter((e) =>
      e.event === "api_key_first_used"
    );
    assertEquals(firstUseEvents.length, 1);
    assertEquals(firstUseEvents[0], {
      distinctId: orgId,
      event: "api_key_first_used",
      properties: {
        org_id: orgId,
        scope: "read_write",
        key_type: "account",
        method: "POST",
        path_pattern: "/mcp",
        $groups: orgGroup,
      },
    });

    const initEvents = events.filter((e) => e.event === "mcp_initialized");
    assertEquals(initEvents.length, 1);
    assertEquals(initEvents[0], {
      distinctId: orgId,
      event: "mcp_initialized",
      properties: {
        org_id: orgId,
        scope: "read_write",
        protocol_version: "2025-06-18",
        client_name: "claude-code",
        $groups: orgGroup,
      },
    });

    // 3. Second call with freshAccKey does NOT re-emit api_key_first_used.
    //    Also verify PII-looking clientInfo.name is stripped.
    const initPiiRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 3,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: secretRecipient },
      },
    });
    assertEquals(initPiiRes.status, 200);
    await waitBackgroundTasks();

    assertEquals(
      events.filter((e) => e.event === "api_key_first_used").length,
      1,
    );
    const secondInitEvent = events.filter((e) =>
      e.event === "mcp_initialized"
    )[1];
    assertEquals(secondInitEvent?.properties, {
      org_id: orgId,
      scope: "read_write",
      protocol_version: "2025-06-18",
      $groups: orgGroup,
    });

    // 4. Already-used key (lastUsedAt pre-set) NEVER emits api_key_first_used.
    const usedKeyRes = await handleRequest(
      new Request("https://api.theagentmail.net/v1/messages", {
        headers: { Authorization: `Bearer ${usedAccKey}` },
      }),
    );
    assertEquals(usedKeyRes.status, 200);
    await waitBackgroundTasks();
    assertEquals(
      events.filter((e) => e.event === "api_key_first_used").length,
      1,
    );

    // 5. MCP tools/call success + error + unknown tool telemetry (zero PII).
    const okToolRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "list_messages", arguments: {} },
    });
    assertEquals(okToolRes.status, 200);

    const errToolRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "create_webhook",
        arguments: { url: "https://evil.example.test/hook" },
      },
    });
    assertEquals(errToolRes.status, 200);

    const badArgsSendRes = await mcpPost(readOnlyKey, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "send_email",
        arguments: {
          to: [secretRecipient],
          subject: secretSubject,
          text: secretBody,
        },
      },
    });
    assertEquals(badArgsSendRes.status, 200);

    const unknownToolRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: secretRecipient, arguments: {} },
    });
    assertEquals(unknownToolRes.status, 200);
    await waitBackgroundTasks();

    const toolEvents = events.filter((e) => e.event === "mcp_tool_called");
    assertEquals(toolEvents, [
      {
        distinctId: orgId,
        event: "mcp_tool_called",
        properties: {
          org_id: orgId,
          scope: "read_write",
          tool: "list_messages",
          ok: true,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_tool_called",
        properties: {
          org_id: orgId,
          scope: "read_write",
          tool: "create_webhook",
          ok: false,
          error_code: "FORBIDDEN",
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_tool_called",
        properties: {
          org_id: orgId,
          scope: "read",
          tool: "send_email",
          ok: false,
          error_code: "FORBIDDEN",
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_tool_called",
        properties: {
          org_id: orgId,
          scope: "read_write",
          tool: "invalid_tool_name",
          ok: false,
          error_code: "UNKNOWN_TOOL",
          $groups: orgGroup,
        },
      },
    ]);

    // 6. Org key first use on parameterized REST path emits normalized path_pattern (no raw IDs).
    const orgRestRes = await handleRequest(
      new Request(
        `https://api.theagentmail.net/v1/accounts/${accId}/messages`,
        { headers: { Authorization: `Bearer ${orgKey}` } },
      ),
    );
    assertEquals(orgRestRes.status, 200);
    await waitBackgroundTasks();

    const orgFirstUse = events.find(
      (e) =>
        e.event === "api_key_first_used" && e.properties.key_type === "org",
    );
    assertEquals(orgFirstUse, {
      distinctId: orgId,
      event: "api_key_first_used",
      properties: {
        org_id: orgId,
        scope: "read_write",
        key_type: "org",
        method: "GET",
        path_pattern: "/v1/accounts/:accountId/messages",
        $groups: orgGroup,
      },
    });

    // 7. Authenticated REST /v1/* 4xx errors emit api_request_error; unauthenticated 401 does not.
    const unauthErrRes = await handleRequest(
      new Request("https://api.theagentmail.net/v1/messages", {
        headers: { Authorization: "Bearer am_invalid_does_not_exist" },
      }),
    );
    assertEquals(unauthErrRes.status, 401);

    const scopeMismatchRes = await handleRequest(
      new Request("https://api.theagentmail.net/v1/accounts", {
        headers: { Authorization: `Bearer ${usedAccKey}` },
      }),
    );
    assertEquals(scopeMismatchRes.status, 403);

    const readOnlyWriteRes = await handleRequest(
      new Request("https://api.theagentmail.net/v1/messages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${readOnlyKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to: [secretRecipient],
          subject: secretSubject,
          text: secretBody,
        }),
      }),
    );
    assertEquals(readOnlyWriteRes.status, 403);

    const missingMsgId = "raw-message-id-should-not-leak";
    const notFoundRes = await handleRequest(
      new Request(
        `https://api.theagentmail.net/v1/messages/${missingMsgId}`,
        { headers: { Authorization: `Bearer ${usedAccKey}` } },
      ),
    );
    assertEquals(notFoundRes.status, 404);

    // 7b. Authenticated MCP tools/list emits mcp_tools_listed with org_id, scope, and tool_count.
    const accToolsListRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 8,
      method: "tools/list",
    });
    assertEquals(accToolsListRes.status, 200);
    const accToolCount = (await accToolsListRes.json()).result.tools.length;

    const roToolsListRes = await mcpPost(readOnlyKey, {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/list",
    });
    assertEquals(roToolsListRes.status, 200);
    const roToolCount = (await roToolsListRes.json()).result.tools.length;

    const orgToolsListRes = await mcpPost(orgKey, {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/list",
    });
    assertEquals(orgToolsListRes.status, 200);
    const orgToolCount = (await orgToolsListRes.json()).result.tools.length;

    // 7c. Authenticated MCP JSON-RPC errors emit mcp_rpc_error (zero PII) and HTTP 4xx emits api_request_error on "/mcp".
    const methodNotFoundRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 11,
      method: "prompts/list",
    });
    assertEquals(methodNotFoundRes.status, 200);

    const piiMethodRes = await mcpPost(freshAccKey, {
      jsonrpc: "2.0",
      id: 12,
      method: secretRecipient,
    });
    assertEquals(piiMethodRes.status, 200);

    const invalidRpcRes = await mcpPost(freshAccKey, {
      id: 13,
    });
    assertEquals(invalidRpcRes.status, 200);

    const mcpParseErrRes = await handleRequest(
      new Request("https://api.theagentmail.net/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${freshAccKey}`,
          "Content-Type": "application/json",
        },
        body: "{broken-json",
      }),
    );
    assertEquals(mcpParseErrRes.status, 400);

    const mcpEmptyBatchRes = await mcpPost(readOnlyKey, []);
    assertEquals(mcpEmptyBatchRes.status, 400);
    await waitBackgroundTasks();

    const toolsListedEvents = events.filter((e) =>
      e.event === "mcp_tools_listed"
    );
    assertEquals(toolsListedEvents, [
      {
        distinctId: orgId,
        event: "mcp_tools_listed",
        properties: {
          org_id: orgId,
          scope: "read_write",
          tool_count: accToolCount,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_tools_listed",
        properties: {
          org_id: orgId,
          scope: "read",
          tool_count: roToolCount,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_tools_listed",
        properties: {
          org_id: orgId,
          scope: "read_write",
          tool_count: orgToolCount,
          $groups: orgGroup,
        },
      },
    ]);

    const rpcErrorEvents = events.filter((e) => e.event === "mcp_rpc_error");
    assertEquals(rpcErrorEvents, [
      {
        distinctId: orgId,
        event: "mcp_rpc_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "tools/call",
          rpc_error_code: -32601,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_rpc_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "prompts/list",
          rpc_error_code: -32601,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_rpc_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "invalid_method",
          rpc_error_code: -32601,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_rpc_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "invalid_method",
          rpc_error_code: -32600,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_rpc_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "parse_error",
          rpc_error_code: -32700,
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "mcp_rpc_error",
        properties: {
          org_id: orgId,
          scope: "read",
          method: "batch",
          rpc_error_code: -32600,
          $groups: orgGroup,
        },
      },
    ]);

    const apiErrorEvents = events.filter((e) =>
      e.event === "api_request_error"
    );
    assertEquals(apiErrorEvents, [
      {
        distinctId: orgId,
        event: "api_request_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "GET",
          path_pattern: "/v1/accounts",
          status: 403,
          error_code: "FORBIDDEN",
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "api_request_error",
        properties: {
          org_id: orgId,
          scope: "read",
          method: "POST",
          path_pattern: "/v1/messages",
          status: 403,
          error_code: "FORBIDDEN",
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "api_request_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "GET",
          path_pattern: "/v1/messages/:messageId",
          status: 404,
          error_code: "NOT_FOUND",
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "api_request_error",
        properties: {
          org_id: orgId,
          scope: "read_write",
          method: "POST",
          path_pattern: "/mcp",
          status: 400,
          error_code: "-32700",
          $groups: orgGroup,
        },
      },
      {
        distinctId: orgId,
        event: "api_request_error",
        properties: {
          org_id: orgId,
          scope: "read",
          method: "POST",
          path_pattern: "/mcp",
          status: 400,
          error_code: "-32600",
          $groups: orgGroup,
        },
      },
    ]);

    // 8. Global PII & secret leak check across ALL captured events.
    const serialized = JSON.stringify(events);
    [
      secretSubject,
      secretBody,
      secretRecipient,
      mailboxAddress,
      freshAccKey,
      usedAccKey,
      orgKey,
      readOnlyKey,
      missingMsgId,
      accId,
      msgId,
    ].forEach((forbidden) => {
      assert(
        !serialized.includes(forbidden),
        `Unexpected sensitive value leaked into telemetry: ${forbidden}`,
      );
    });
  } finally {
    setCaptureEventForTests();
    await waitBackgroundTasks();
    await db.transact([
      db.tx.messages[msgId]!.delete(),
      db.tx.apiKeys[freshAccKeyId]!.delete(),
      db.tx.apiKeys[usedAccKeyId]!.delete(),
      db.tx.apiKeys[orgKeyId]!.delete(),
      db.tx.apiKeys[readOnlyKeyId]!.delete(),
      db.tx.accounts[accId]!.delete(),
      db.tx.organizations[orgId]!.delete(),
    ]);
  }
});
