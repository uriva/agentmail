import { assert, assertEquals } from "@std/assert";
import {
  aiCatalogMediaType,
  mcpServerCardMediaType,
  mcpServerCardSchemaUrl,
} from "../src/handlers/discovery.ts";
import { mcpServerInfo, mcpSupportedProtocolVersions } from "../src/handlers/mcp.ts";
import { handler, handleRequest } from "../src/main.ts";
import { planDetails } from "../src/planData.ts";

Deno.env.set("DENO_ENV", "test");

const readText = (relPath: string): Promise<string> =>
  Deno.readTextFile(new URL(`../${relPath}`, import.meta.url));

Deno.test("AI Catalog: /.well-known/ai-catalog.json conforms to ai-catalog.io v1.0 with proper headers and ETag", async () => {
  for (
    const url of [
      "https://theagentmail.net/.well-known/ai-catalog.json",
      "https://api.theagentmail.net/.well-known/ai-catalog.json",
    ]
  ) {
    const res = await handler(new Request(url));
    assertEquals(res.status, 200);
    assertEquals(
      res.headers.get("content-type"),
      `${aiCatalogMediaType}; charset=utf-8`,
    );
    assertEquals(res.headers.get("access-control-allow-origin"), "*");
    assert(
      res.headers.get("access-control-allow-headers")?.includes(
        "If-None-Match",
      ),
    );
    assert(
      res.headers.get("access-control-expose-headers")?.includes("ETag"),
    );
    assertEquals(res.headers.get("cache-control"), "public, max-age=3600");
    const etag = res.headers.get("etag");
    assert(etag && etag.startsWith('"') && etag.endsWith('"'));

    const headRes = await handler(new Request(url, { method: "HEAD" }));
    assertEquals(headRes.status, 200);
    assertEquals(
      headRes.headers.get("content-type"),
      `${aiCatalogMediaType}; charset=utf-8`,
    );
    assertEquals(headRes.headers.get("etag"), etag);
    assertEquals(await headRes.text(), "");

    const notModifiedRes = await handler(
      new Request(url, { headers: { "If-None-Match": etag } }),
    );
    assertEquals(notModifiedRes.status, 304);
    assertEquals(notModifiedRes.headers.get("etag"), etag);

    const catalog = await res.json();
    assertEquals(catalog.specVersion, "1.0");
    assertEquals(catalog.host.displayName, "AgentMail");
    assertEquals(catalog.host.identifier, "https://theagentmail.net");
    assertEquals(catalog.host.documentationUrl, "https://theagentmail.net/docs");
    assert(Array.isArray(catalog.entries) && catalog.entries.length >= 1);

    for (const entry of catalog.entries) {
      assert(typeof entry.identifier === "string" && entry.identifier.length > 0);
      assert(typeof entry.type === "string" && entry.type.length > 0);
      const hasUrl = typeof entry.url === "string";
      const hasData = "data" in entry;
      assertEquals(
        hasUrl !== hasData,
        true,
        `Catalog entry ${entry.identifier} must have exactly one of url or data`,
      );
    }

    const mcpEntry = catalog.entries.find(
      (entry: { type: string }) => entry.type === mcpServerCardMediaType,
    );
    assert(mcpEntry, "Catalog must include an MCP Server Card entry");
    assertEquals(mcpEntry.identifier, "urn:air:theagentmail.net:mcp:agentmail");
    assertEquals(mcpEntry.displayName, "AgentMail");
    assertEquals(mcpEntry.version, mcpServerInfo.version);
    assertEquals(
      mcpEntry.url,
      "https://theagentmail.net/.well-known/mcp/server-card.json",
    );

    const openapiEntry = catalog.entries.find(
      (entry: { type: string }) => entry.type === "application/openapi+json",
    );
    assert(openapiEntry, "Catalog must include an OpenAPI entry");
    const openapi = JSON.parse(await readText("web/public/openapi.json")) as {
      info: { version: string };
    };
    assertEquals(openapiEntry.version, openapi.info.version);
  }
});

Deno.test("MCP Server Card: /.well-known/mcp/server-card.json and /mcp/server-card conform to SEP-2127 and stay synced with runtime", async () => {
  const [serverJsonRaw, indexHtml, llmsTxt] = await Promise.all([
    readText("server.json"),
    readText("web/index.html"),
    readText("web/public/llms.txt"),
  ]);
  const registryServer = JSON.parse(serverJsonRaw) as {
    name: string;
    version: string;
    repository: { url: string; source: string };
    remotes: Array<{ type: string; url: string }>;
  };

  assert(
    indexHtml.includes('rel="ai-catalog"') &&
      indexHtml.includes('href="/.well-known/ai-catalog.json"'),
    "web/index.html must advertise ai-catalog link relation",
  );
  assert(
    llmsTxt.includes("https://theagentmail.net/.well-known/ai-catalog.json"),
    "web/public/llms.txt must link to ai-catalog.json",
  );
  assert(
    llmsTxt.includes(
      "https://theagentmail.net/.well-known/mcp/server-card.json",
    ),
    "web/public/llms.txt must link to server-card.json",
  );

  const cardUrls = [
    "https://theagentmail.net/.well-known/mcp/server-card.json",
    "https://api.theagentmail.net/.well-known/mcp/server-card.json",
    "https://api.theagentmail.net/mcp/server-card",
    "https://theagentmail.net/mcp/server-card",
  ];

  const bodies = await Promise.all(
    cardUrls.map(async (url) => {
      const res = await handler(new Request(url));
      assertEquals(res.status, 200, `Expected 200 for ${url}`);
      assertEquals(
        res.headers.get("content-type"),
        `${mcpServerCardMediaType}; charset=utf-8`,
      );
      assertEquals(res.headers.get("access-control-allow-origin"), "*");
      assertEquals(res.headers.get("cache-control"), "public, max-age=3600");
      const etag = res.headers.get("etag");
      assert(etag);

      const headRes = await handler(new Request(url, { method: "HEAD" }));
      assertEquals(headRes.status, 200);
      assertEquals(await headRes.text(), "");

      const cachedRes = await handler(
        new Request(url, { headers: { "If-None-Match": etag } }),
      );
      assertEquals(cachedRes.status, 304);
      return await res.text();
    }),
  );

  for (const body of bodies) {
    assertEquals(body, bodies[0], "All Server Card endpoints must stay identical");
  }

  const card = JSON.parse(bodies[0]!);
  assertEquals(card.$schema, mcpServerCardSchemaUrl);
  assertEquals(card.name, registryServer.name);
  assert(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/.test(card.name));
  assertEquals(card.title, "AgentMail");
  assert(card.description.length >= 1 && card.description.length <= 100);
  assertEquals(card.version, registryServer.version);
  assertEquals(card.version, mcpServerInfo.version);
  assertEquals(card.websiteUrl, "https://theagentmail.net");
  assertEquals(card.repository.url, registryServer.repository.url);
  assertEquals(card.repository.source, registryServer.repository.source);
  assertEquals("tools" in card, false, "SEP-2127 Server Cards omit static tools");

  assertEquals(card.remotes.length, 1);
  const remote = card.remotes[0];
  assertEquals(remote.type, "streamable-http");
  assertEquals(remote.url, registryServer.remotes[0]!.url);
  assertEquals(remote.supportedProtocolVersions, [
    ...mcpSupportedProtocolVersions,
  ]);
  assertEquals(remote.headers[0].name, "Authorization");
  assertEquals(remote.headers[0].isRequired, true);
  assertEquals(remote.headers[0].isSecret, true);

  const info = card._meta["net.theagentmail/info"];
  assertEquals(info.license, "MIT");
  assertEquals(info.supportEmail, "support@theagentmail.net");
  assert(info.pricing.includes(planDetails.rental.priceDisplay));
  assert(info.pricing.includes(planDetails.topup.priceDisplay));
  assert(info.pricing.includes(`${planDetails.limits.trialDays} days`));

  // Verify live POST /mcp initialize agrees with Server Card version & protocol versions
  for (const version of remote.supportedProtocolVersions) {
    const initRes = await handleRequest(
      new Request("https://api.theagentmail.net/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: version },
        }),
      }),
    );
    assertEquals(initRes.status, 200);
    const initJson = await initRes.json();
    assertEquals(initJson.result.protocolVersion, version);
    assertEquals(initJson.result.serverInfo.version, card.version);
  }
});
