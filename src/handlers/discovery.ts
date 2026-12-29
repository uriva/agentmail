import { planDetails } from "../planData.ts";
import { mcpServerInfo, mcpSupportedProtocolVersions } from "./mcp.ts";

export const aiCatalogMediaType = "application/ai-catalog+json";
export const mcpServerCardMediaType = "application/mcp-server-card+json";
export const mcpServerCardSchemaUrl =
  "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";

const mcpDescription =
  "Open-source (MIT) email inboxes for AI agents with scoped keys, webhooks & AI spam guard.";

export const buildMcpServerCard = () => ({
  $schema: mcpServerCardSchemaUrl,
  name: "net.theagentmail/agentmail",
  title: "AgentMail",
  description: mcpDescription,
  version: mcpServerInfo.version,
  websiteUrl: "https://theagentmail.net",
  icons: [
    {
      src: "https://theagentmail.net/icon.png",
      mimeType: "image/png",
      sizes: ["256x256"],
    },
  ],
  repository: {
    url: "https://github.com/uriva/agentmail",
    source: "github",
  },
  remotes: [
    {
      type: "streamable-http",
      url: "https://api.theagentmail.net/mcp",
      supportedProtocolVersions: [...mcpSupportedProtocolVersions],
      headers: [
        {
          name: "Authorization",
          description:
            "Bearer API key from https://theagentmail.net/app (format: Bearer am_...)",
          isRequired: true,
          isSecret: true,
          placeholder: "Bearer am_...",
        },
      ],
    },
  ],
  _meta: {
    "net.theagentmail/info": {
      docsUrl: "https://theagentmail.net/docs",
      mcpGuideUrl: "https://theagentmail.net/guides/mcp",
      openapiUrl: "https://theagentmail.net/openapi.json",
      llmsTxtUrl: "https://theagentmail.net/llms.txt",
      license: "MIT",
      pricing:
        `${planDetails.rental.priceDisplay}/month per active mailbox (${planDetails.topup.priceDisplay} minimum prepaid deposit, ${planDetails.trial.mailboxesIncluded} mailbox free for ${planDetails.limits.trialDays} days)`,
      supportEmail: "support@theagentmail.net",
    },
  },
});

export const buildAiCatalog = () => ({
  specVersion: "1.0",
  host: {
    identifier: "https://theagentmail.net",
    displayName: "AgentMail",
    documentationUrl: "https://theagentmail.net/docs",
  },
  entries: [
    {
      identifier: "urn:air:theagentmail.net:mcp:agentmail",
      displayName: "AgentMail",
      description: mcpDescription,
      type: mcpServerCardMediaType,
      version: mcpServerInfo.version,
      tags: ["email", "inbox", "mcp", "webhooks", "ai-agents", "open-source"],
      url: "https://theagentmail.net/.well-known/mcp/server-card.json",
    },
    {
      identifier: "urn:air:theagentmail.net:skill:theagentmail",
      displayName: "AgentMail Agent Skill",
      description:
        `Give an AI agent its own @theagentmail.net email inbox via REST API, HMAC webhooks, or remote MCP (MIT open source, ${planDetails.rental.priceDisplay}/mo).`,
      type: "application/agent-skills+md",
      tags: ["email", "skill", "mcp", "rest-api", "ai-agents"],
      url: "https://theagentmail.net/.well-known/skills/theagentmail/SKILL.md",
    },
    {
      identifier: "urn:air:theagentmail.net:api:agentmail",
      displayName: "AgentMail REST API",
      description:
        "OpenAPI 3.1 specification for provisioning agent mailboxes, sending/receiving email, attachments, custom domains, and HMAC webhooks.",
      type: "application/openapi+json",
      version: "1.0.0",
      tags: ["email", "rest-api", "openapi", "webhooks", "ai-agents"],
      url: "https://theagentmail.net/openapi.json",
    },
  ],
});

const sha256Hex = async (raw: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const matchesIfNoneMatch = (
  ifNoneMatch: string | null,
  etag: string,
): boolean =>
  Boolean(
    ifNoneMatch &&
      (ifNoneMatch.trim() === "*" ||
        ifNoneMatch
          .split(",")
          .map((tag) => tag.trim().replace(/^W\//, ""))
          .includes(etag)),
  );

const serveDiscoveryJson = (
  body: string,
  mediaType: string,
) =>
async (req: Request): Promise<Response> => {
  const etag = `"${(await sha256Hex(body)).slice(0, 16)}"`;
  const headers = {
    "Content-Type": `${mediaType}; charset=utf-8`,
    "Cache-Control": "public, max-age=3600",
    ETag: etag,
  };
  return matchesIfNoneMatch(req.headers.get("if-none-match"), etag)
    ? new Response(null, { status: 304, headers })
    : new Response(req.method === "HEAD" ? null : body, {
      status: 200,
      headers,
    });
};

const aiCatalogBody = JSON.stringify(buildAiCatalog(), null, 2);
const mcpServerCardBody = JSON.stringify(buildMcpServerCard(), null, 2);

export const handleAiCatalog = serveDiscoveryJson(
  aiCatalogBody,
  aiCatalogMediaType,
);

export const handleMcpServerCard = serveDiscoveryJson(
  mcpServerCardBody,
  mcpServerCardMediaType,
);
