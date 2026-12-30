import { createAccount, getAccount, listAccounts } from "./accounts.ts";
import type { ApiKeyScope } from "./apiKeys.ts";
import { getAttachmentUrl } from "./attachments.ts";
import { getBillingBalance } from "./billing.ts";
import {
  createDomain,
  deleteDomain,
  listDomains,
  verifyDomain,
} from "./domains.ts";
import { getMessage, listMessages, sendMessage } from "./messages.ts";
import { createWebhook, deleteWebhook, listWebhooks } from "./webhooks.ts";
import { captureOrgEvent, safeErrorCode } from "../services/posthog.ts";

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  readonly jsonrpc?: string;
  readonly id?: JsonRpcId;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
};

type McpToolAnnotations = {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
};

type McpToolDef = {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: McpToolAnnotations;
};

export const mcpSupportedProtocolVersions = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;
const supportedProtocolVersions = new Set<string>(mcpSupportedProtocolVersions);
const defaultProtocolVersion = "2025-03-26";
export const mcpServerInfo = { name: "agentmail", version: "0.2.1" } as const;
const serverInfo = mcpServerInfo;

const negotiateProtocolVersion = (params?: Record<string, unknown>): string => {
  const requested = typeof params?.protocolVersion === "string"
    ? params.protocolVersion
    : "";
  return supportedProtocolVersions.has(requested)
    ? requested
    : defaultProtocolVersion;
};

const jsonRpcResultBody = (id: JsonRpcId, result: unknown) => ({
  jsonrpc: "2.0",
  id,
  result,
});

const jsonRpcErrorBody = (id: JsonRpcId, code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

const accountIdProp = (scoped: boolean): Record<string, unknown> =>
  scoped
    ? {}
    : {
      accountId: {
        type: "string",
        description:
          "Mailbox account ID (required for org-scoped API keys; omit for account-scoped keys).",
      },
    };

const requiredWithAccount = (
  scoped: boolean,
  fields: readonly string[],
): readonly string[] => (scoped ? fields : ["accountId", ...fields]);

const readOnlyMcpTools = new Set([
  "list_mailboxes",
  "list_domains",
  "get_balance",
  "get_mailbox",
  "list_messages",
  "get_message",
  "get_attachment_url",
  "list_webhooks",
]);

const buildToolList = (
  scoped: boolean,
  isReadOnly: boolean,
): readonly McpToolDef[] =>
  ([
    ...(scoped
      ? []
      : [
        {
          name: "list_mailboxes",
        title: "List Mailboxes",
        description:
          "List all @theagentmail.net mailboxes in your organization.",
        inputSchema: { type: "object", properties: {} },
        annotations: {
          title: "List Mailboxes",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        name: "create_mailbox",
        title: "Create Mailbox",
        description:
          "Create a new mailbox on @theagentmail.net or a verified custom domain (first mailbox free 30d after phone verification; additional $1/mo from balance).",
        inputSchema: {
          type: "object",
          properties: {
            address: {
              type: "string",
              description:
                "Local-part for @theagentmail.net (e.g. 'deploy-bot') or full address on a verified custom domain (e.g. 'contact@yourdomain.com').",
            },
            displayName: {
              type: "string",
              description: "Optional display name for outbound mail.",
            },
          },
          required: ["address"],
        },
        annotations: {
          title: "Create Mailbox",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      {
        name: "list_domains",
        title: "List Custom Domains",
        description:
          "List custom domains registered for your organization along with verification status and DNS records.",
        inputSchema: { type: "object", properties: {} },
        annotations: {
          title: "List Custom Domains",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        name: "add_domain",
        title: "Add Custom Domain",
        description:
          "Register a custom domain (or subdomain like agents.yourdomain.com) for sending and receiving email and return the required DNS records. Costs $1/month per domain from your prepaid balance (requires a paid org).",
        inputSchema: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Domain or subdomain to register, e.g. 'agents.yourdomain.com'.",
            },
          },
          required: ["name"],
        },
        annotations: {
          title: "Add Custom Domain",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      {
        name: "verify_domain",
        title: "Verify Custom Domain DNS",
        description:
          "Trigger DNS verification for a custom domain and return its latest verification status and record statuses.",
        inputSchema: {
          type: "object",
          properties: {
            domainId: {
              type: "string",
              description: "Domain ID returned by add_domain or list_domains.",
            },
          },
          required: ["domainId"],
        },
        annotations: {
          title: "Verify Custom Domain DNS",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      {
        name: "delete_domain",
        title: "Delete Custom Domain",
        description:
          "Delete a custom domain from your organization (requires deleting any mailboxes on that domain first).",
        inputSchema: {
          type: "object",
          properties: {
            domainId: {
              type: "string",
              description: "Domain ID from list_domains.",
            },
          },
          required: ["domainId"],
        },
        annotations: {
          title: "Delete Custom Domain",
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        name: "get_balance",
        title: "Get Prepaid Balance",
        description:
          "Check your organization's prepaid AgentMail wallet balance.",
        inputSchema: { type: "object", properties: {} },
        annotations: {
          title: "Get Prepaid Balance",
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    ]),
  {
    name: "get_mailbox",
    title: "Get Mailbox Info",
    description: "Get mailbox address, status, expiration, and send count.",
    inputSchema: {
      type: "object",
      properties: { ...accountIdProp(scoped) },
      required: requiredWithAccount(scoped, []),
    },
    annotations: {
      title: "Get Mailbox Info",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "list_messages",
    title: "List Inbox Messages",
    description:
      "List recent inbound and outbound messages for the mailbox, newest first.",
    inputSchema: {
      type: "object",
      properties: { ...accountIdProp(scoped) },
      required: requiredWithAccount(scoped, []),
    },
    annotations: {
      title: "List Inbox Messages",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_message",
    title: "Read Email Message",
    description:
      "Read a single email message including full text/HTML body and attachment metadata.",
    inputSchema: {
      type: "object",
      properties: {
        ...accountIdProp(scoped),
        messageId: {
          type: "string",
          description: "Unique message ID returned by list_messages.",
        },
      },
      required: requiredWithAccount(scoped, ["messageId"]),
    },
    annotations: {
      title: "Read Email Message",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "send_email",
    title: "Send Email",
    description:
      "Send an email from the agent mailbox (outbound mail is scanned in real time for spam/phishing).",
    inputSchema: {
      type: "object",
      properties: {
        ...accountIdProp(scoped),
        to: {
          type: "array",
          items: { type: "string" },
          description: "Primary recipient email addresses.",
        },
        subject: { type: "string", description: "Email subject line." },
        text: { type: "string", description: "Plain text message body." },
        html: { type: "string", description: "Optional HTML message body." },
        cc: {
          type: "array",
          items: { type: "string" },
          description: "Optional carbon-copy (CC) recipient email addresses.",
        },
        bcc: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional blind carbon-copy (BCC) recipient email addresses.",
        },
        inReplyTo: {
          type: "string",
          description: "Optional Message-ID header for threading replies.",
        },
        references: {
          type: "string",
          description: "Optional References header for threading replies.",
        },
      },
      required: requiredWithAccount(scoped, ["to", "subject", "text"]),
    },
    annotations: {
      title: "Send Email",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "get_attachment_url",
    title: "Get Attachment Download URL",
    description: "Get a 1-hour signed download URL for a message attachment.",
    inputSchema: {
      type: "object",
      properties: {
        ...accountIdProp(scoped),
        messageId: {
          type: "string",
          description: "Message ID containing the attachment.",
        },
        attachmentId: {
          type: "string",
          description: "Attachment ID from get_message metadata.",
        },
      },
      required: requiredWithAccount(scoped, ["messageId", "attachmentId"]),
    },
    annotations: {
      title: "Get Attachment Download URL",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "list_webhooks",
    title: "List Webhooks",
    description:
      "List inbound webhook subscriptions for delivered email and trial verification block notices.",
    inputSchema: {
      type: "object",
      properties: { ...accountIdProp(scoped) },
      required: requiredWithAccount(scoped, []),
    },
    annotations: {
      title: "List Webhooks",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  ...(scoped
    ? []
    : [
      {
        name: "create_webhook",
        title: "Create Inbound Webhook",
        description:
          "Register an HTTPS webhook URL for delivered email and content-free trial verification block notices (org-scoped key required to prevent prompt-injected inbox forwarding).",
        inputSchema: {
          type: "object",
          properties: {
            ...accountIdProp(false),
            url: {
              type: "string",
              description:
                "HTTPS webhook endpoint URL that receives POST events.",
            },
          },
          required: requiredWithAccount(false, ["url"]),
        },
        annotations: {
          title: "Create Inbound Webhook",
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      {
        name: "delete_webhook",
        title: "Delete Inbound Webhook",
        description:
          "Delete a webhook subscription by ID (org-scoped key required).",
        inputSchema: {
          type: "object",
          properties: {
            ...accountIdProp(false),
            webhookId: {
              type: "string",
              description: "Webhook subscription ID from list_webhooks.",
            },
          },
          required: requiredWithAccount(false, ["webhookId"]),
        },
        annotations: {
          title: "Delete Inbound Webhook",
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    ]),
  ] as readonly McpToolDef[]).filter((tool) =>
    !isReadOnly || Boolean(tool.annotations.readOnlyHint)
  );

const jsonReq = (method: string, body?: unknown): Request =>
  new Request("https://api.theagentmail.net/mcp", {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const str = (v: unknown): string => (typeof v === "string" ? v : "");

const resolveAccountId = (
  args: Record<string, unknown>,
  scopedAccountId?: string,
): string | null =>
  scopedAccountId
    ? (!args.accountId || str(args.accountId) === scopedAccountId
      ? scopedAccountId
      : null)
    : (str(args.accountId) || null);

const callToolHandler = (
  name: string,
  args: Record<string, unknown>,
  orgId: string,
  scopedAccountId?: string,
  isReadOnly = false,
): Promise<Response> | null => {
  const isOrg = !scopedAccountId;
  if (isReadOnly && !readOnlyMcpTools.has(name)) {
    const knownWriteTools = new Set([
      "create_mailbox",
      "add_domain",
      "verify_domain",
      "delete_domain",
      "send_email",
      "create_webhook",
      "delete_webhook",
    ]);
    return knownWriteTools.has(name)
      ? Promise.resolve(
        Response.json(
          {
            error: "Read-only API key cannot invoke write tools",
            code: "FORBIDDEN",
          },
          { status: 403 },
        ),
      )
      : null;
  }
  if (name === "list_mailboxes") {
    return isOrg
      ? listAccounts(jsonReq("GET"), {}, orgId)
      : Promise.resolve(
        Response.json(
          { error: "Org-scoped API key required", code: "FORBIDDEN" },
          { status: 403 },
        ),
      );
  }
  if (name === "create_mailbox") {
    return isOrg
      ? createAccount(
        jsonReq("POST", {
          address: args.address,
          displayName: args.displayName,
        }),
        {},
        orgId,
      )
      : Promise.resolve(
        Response.json(
          { error: "Org-scoped API key required", code: "FORBIDDEN" },
          { status: 403 },
        ),
      );
  }
  if (name === "get_balance") {
    return isOrg
      ? getBillingBalance(jsonReq("GET"), {}, orgId)
      : Promise.resolve(
        Response.json(
          { error: "Org-scoped API key required", code: "FORBIDDEN" },
          { status: 403 },
        ),
      );
  }
  if (name === "list_domains") {
    return isOrg
      ? listDomains(jsonReq("GET"), {}, orgId)
      : Promise.resolve(
        Response.json(
          { error: "Org-scoped API key required", code: "FORBIDDEN" },
          { status: 403 },
        ),
      );
  }
  if (name === "add_domain") {
    return isOrg
      ? createDomain(jsonReq("POST", { name: args.name }), {}, orgId)
      : Promise.resolve(
        Response.json(
          { error: "Org-scoped API key required", code: "FORBIDDEN" },
          { status: 403 },
        ),
      );
  }
  if (name === "verify_domain") {
    return isOrg
      ? verifyDomain(
        jsonReq("POST"),
        { domainId: str(args.domainId) },
        orgId,
      )
      : Promise.resolve(
        Response.json(
          { error: "Org-scoped API key required", code: "FORBIDDEN" },
          { status: 403 },
        ),
      );
  }
  if (name === "delete_domain") {
    return isOrg
      ? deleteDomain(
        jsonReq("DELETE"),
        { domainId: str(args.domainId) },
        orgId,
      )
      : Promise.resolve(
        Response.json(
          { error: "Org-scoped API key required", code: "FORBIDDEN" },
          { status: 403 },
        ),
      );
  }

  const accountId = resolveAccountId(args, scopedAccountId);
  if (!accountId) {
    return Promise.resolve(
      Response.json(
        {
          error: scopedAccountId
            ? "Account-scoped token cannot access another account"
            : "accountId is required for org-scoped API keys",
          code: scopedAccountId ? "FORBIDDEN" : "BAD_REQUEST",
        },
        { status: scopedAccountId ? 403 : 400 },
      ),
    );
  }

  if (name === "get_mailbox") {
    return getAccount(jsonReq("GET"), { accountId }, orgId);
  }
  if (name === "list_messages") {
    return listMessages(jsonReq("GET"), { accountId }, orgId);
  }
  if (name === "get_message") {
    return getMessage(
      jsonReq("GET"),
      { accountId, messageId: str(args.messageId) },
      orgId,
    );
  }
  if (name === "send_email") {
    return sendMessage(
      jsonReq("POST", {
        to: args.to,
        cc: args.cc,
        bcc: args.bcc,
        subject: args.subject,
        text: args.text,
        html: args.html,
        inReplyTo: args.inReplyTo,
        references: args.references,
      }),
      { accountId },
      orgId,
    );
  }
  if (name === "get_attachment_url") {
    return getAttachmentUrl(
      jsonReq("GET"),
      {
        accountId,
        messageId: str(args.messageId),
        attachmentId: str(args.attachmentId),
      },
      orgId,
    );
  }
  if (name === "list_webhooks") {
    return listWebhooks(jsonReq("GET"), { accountId }, orgId);
  }
  if (name === "create_webhook") {
    return isOrg
      ? createWebhook(
        jsonReq("POST", { url: args.url }),
        { accountId },
        orgId,
      )
      : Promise.resolve(
        Response.json(
          {
            error:
              "Org-scoped API key or dashboard required to create webhooks over MCP",
            code: "FORBIDDEN",
          },
          { status: 403 },
        ),
      );
  }
  if (name === "delete_webhook") {
    return isOrg
      ? deleteWebhook(
        jsonReq("DELETE"),
        { accountId, webhookId: str(args.webhookId) },
        orgId,
      )
      : Promise.resolve(
        Response.json(
          {
            error:
              "Org-scoped API key or dashboard required to delete webhooks over MCP",
            code: "FORBIDDEN",
          },
          { status: 403 },
        ),
      );
  }
  return null;
};

const hasSensitiveToken = (value: string): boolean =>
  value.includes("@") || /\b(am_[a-z0-9_]+|bearer\s+\S+)/i.test(value);

const sanitizeClientName = (
  params?: Record<string, unknown>,
): string | undefined => {
  const clientInfo = params?.clientInfo;
  if (
    !clientInfo || typeof clientInfo !== "object" || !("name" in clientInfo)
  ) {
    return undefined;
  }
  const raw = clientInfo.name;
  if (typeof raw !== "string") return undefined;
  const normalized = raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ")
    .trim().slice(0, 64);
  return normalized && !hasSensitiveToken(normalized) ? normalized : undefined;
};

const sanitizeIdentifier = (raw: unknown, fallback: string): string => {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().slice(0, 64);
  return trimmed &&
      /^[A-Za-z0-9_.:/-]{1,64}$/.test(trimmed) &&
      !hasSensitiveToken(trimmed)
    ? trimmed
    : fallback;
};

const sanitizeToolName = (raw: string): string =>
  sanitizeIdentifier(raw, "invalid_tool_name");

const captureMcpRpcError = (
  orgId: string,
  scope: ApiKeyScope,
  method: unknown,
  rpcErrorCode: number,
): void => {
  if (!orgId) return;
  captureOrgEvent(orgId, "mcp_rpc_error", {
    org_id: orgId,
    scope,
    method: sanitizeIdentifier(method, "invalid_method"),
    rpc_error_code: rpcErrorCode,
  });
};

const extractToolErrorCode = (text: string, status: number): string => {
  try {
    const parsed = JSON.parse(text);
    const code = parsed && typeof parsed === "object" && "code" in parsed
      ? safeErrorCode(parsed.code)
      : undefined;
    return code ?? `HTTP_${status}`;
  } catch {
    return `HTTP_${status}`;
  }
};

const processRpcMessage = async (
  rpc: JsonRpcRequest,
  orgId: string,
  accountId?: string,
  scope?: ApiKeyScope,
): Promise<Record<string, unknown> | null> => {
  const effectiveScope: ApiKeyScope = scope ?? "read_write";
  const isReadOnly = effectiveScope === "read";
  if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
    captureMcpRpcError(orgId, effectiveScope, rpc?.method, -32600);
    return jsonRpcErrorBody(null, -32600, "Invalid JSON-RPC request");
  }

  const hasId = Object.prototype.hasOwnProperty.call(rpc, "id") &&
    rpc.id !== undefined;
  const id = rpc.id ?? null;

  if (!hasId || rpc.method.startsWith("notifications/")) {
    return null;
  }
  if (rpc.method === "ping") {
    return jsonRpcResultBody(id, {});
  }
  if (rpc.method === "initialize") {
    const protocolVersion = negotiateProtocolVersion(rpc.params);
    if (orgId) {
      const clientName = sanitizeClientName(rpc.params);
      captureOrgEvent(orgId, "mcp_initialized", {
        org_id: orgId,
        scope: effectiveScope,
        protocol_version: protocolVersion,
        ...(clientName ? { client_name: clientName } : {}),
      });
    }
    return jsonRpcResultBody(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo,
    });
  }
  if (rpc.method === "tools/list") {
    const tools = buildToolList(Boolean(accountId) || !orgId, isReadOnly);
    if (orgId) {
      captureOrgEvent(orgId, "mcp_tools_listed", {
        org_id: orgId,
        scope: effectiveScope,
        tool_count: tools.length,
      });
    }
    return jsonRpcResultBody(id, { tools });
  }
  if (rpc.method === "tools/call") {
    if (!orgId) {
      return {
        __unauthorized: true,
        ...jsonRpcErrorBody(
          id,
          -32001,
          "Authentication required: pass Authorization: Bearer am_...",
        ),
      };
    }
    const params = rpc.params ?? {};
    const name = str(params.name);
    const args = params.arguments && typeof params.arguments === "object"
      ? (params.arguments as Record<string, unknown>)
      : {};
    const pending = callToolHandler(name, args, orgId, accountId, isReadOnly);
    if (!pending) {
      captureOrgEvent(orgId, "mcp_tool_called", {
        org_id: orgId,
        scope: effectiveScope,
        tool: sanitizeToolName(name),
        ok: false,
        error_code: "UNKNOWN_TOOL",
      });
      captureMcpRpcError(orgId, effectiveScope, rpc.method, -32601);
      return jsonRpcErrorBody(id, -32601, `Unknown tool: ${name}`);
    }
    const res = await pending;
    const text = await res.text();
    captureOrgEvent(orgId, "mcp_tool_called", {
      org_id: orgId,
      scope: effectiveScope,
      tool: sanitizeToolName(name),
      ok: res.ok,
      ...(!res.ok ? { error_code: extractToolErrorCode(text, res.status) } : {}),
    });
    return jsonRpcResultBody(id, {
      content: [{ type: "text", text: text || JSON.stringify({ ok: res.ok }) }],
      isError: !res.ok,
    });
  }

  captureMcpRpcError(orgId, effectiveScope, rpc.method, -32601);
  return jsonRpcErrorBody(id, -32601, `Method not found: ${rpc.method}`);
};

export const handleMcpInfo = (req: Request): Promise<Response> => {
  const accept = (req.headers.get("accept") ?? "").toLowerCase();
  if (accept.includes("text/event-stream")) {
    return Promise.resolve(
      new Response(null, {
        status: 405,
        headers: { Allow: "POST, DELETE, OPTIONS" },
      }),
    );
  }
  return Promise.resolve(
    Response.json({
      name: serverInfo.name,
      version: serverInfo.version,
      transport: "streamable-http",
      endpoint: "https://api.theagentmail.net/mcp",
      authentication: "Authorization: Bearer am_...",
      docs: "https://theagentmail.net/docs#mcp",
      llmsTxt: "https://theagentmail.net/llms.txt",
      aiCatalog: "https://theagentmail.net/.well-known/ai-catalog.json",
      serverCard: "https://api.theagentmail.net/mcp/server-card",
      quickStart:
        'claude mcp add --transport http agentmail https://api.theagentmail.net/mcp --header "Authorization: Bearer am_..."',
    }),
  );
};

export const handleMcpDelete = (): Promise<Response> =>
  Promise.resolve(new Response(null, { status: 204 }));

export const handleMcp = async (
  req: Request,
  _params: Record<string, string>,
  orgId: string,
  accountId?: string,
  scope?: ApiKeyScope,
): Promise<Response> => {
  const effectiveScope: ApiKeyScope = scope ?? "read_write";
  const payload = (await req.json().catch(() => null)) as
    | JsonRpcRequest
    | JsonRpcRequest[]
    | null;

  if (!payload || typeof payload !== "object") {
    captureMcpRpcError(orgId, effectiveScope, "parse_error", -32700);
    return Response.json(
      jsonRpcErrorBody(null, -32700, "Parse error"),
      { status: 400 },
    );
  }

  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      captureMcpRpcError(orgId, effectiveScope, "batch", -32600);
      return Response.json(
        jsonRpcErrorBody(null, -32600, "Empty batch"),
        { status: 400 },
      );
    }
    const results = (
      await Promise.all(
        payload.map((msg) => processRpcMessage(msg, orgId, accountId, scope)),
      )
    ).filter((r): r is Record<string, unknown> => r !== null);
    return results.length === 0
      ? new Response(null, { status: 202 })
      : Response.json(results);
  }

  const result = await processRpcMessage(payload, orgId, accountId, scope);
  if (result === null) {
    return new Response(null, { status: 202 });
  }
  if ("__unauthorized" in result) {
    const { __unauthorized: _, ...body } = result;
    return Response.json(body, {
      status: 401,
      headers: { "WWW-Authenticate": 'Bearer realm="agentmail"' },
    });
  }
  return Response.json(result);
};
