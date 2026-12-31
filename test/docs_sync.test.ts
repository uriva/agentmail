import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { handleRequest } from "../src/main.ts";
import { generateSupportPrompt, planDetails } from "../src/planData.ts";

Deno.env.set("DENO_ENV", "test");

const readText = (relPath: string): Promise<string> =>
  Deno.readTextFile(new URL(`../${relPath}`, import.meta.url));

const sha256Hex = async (raw: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const listMcpTools = async (token: string): Promise<readonly string[]> => {
  const res = await handleRequest(
    new Request("https://api.theagentmail.net/mcp", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
  );
  assertEquals(res.status, 200);
  const json = await res.json();
  return json.result.tools.map((t: { name: string }) => t.name);
};

Deno.test("Docs sync: canonical skill file matches .well-known skill copy exactly", async () => {
  const [canonicalSkill, wellKnownSkill] = await Promise.all([
    readText("skills/theagentmail/SKILL.md"),
    readText("web/public/.well-known/skills/theagentmail/SKILL.md"),
  ]);
  assertEquals(
    wellKnownSkill,
    canonicalSkill,
    "web/public/.well-known/skills/theagentmail/SKILL.md drifted from skills/theagentmail/SKILL.md",
  );
});

Deno.test("Docs sync: MCP tool catalog, read-only scope, webhook retries, mock mode, and pricing stay aligned with code", async () => {
  const orgId = id();
  const accId = id();
  const orgKey = `am_docs_org_${id()}`;
  const roKey = `am_docs_ro_${id()}`;
  const now = Date.now();

  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: "Docs Sync Org",
      createdAt: now,
      balance: 5,
      trialUsed: true,
    }),
    db.tx.accounts[accId]!.update({
      address: `docs-${accId}@theagentmail.net`,
      createdAt: now,
    }),
    db.tx.accounts[accId]!.link({ organization: orgId }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(orgKey),
        prefix: orgKey.slice(0, 10),
        name: "Org",
        scope: "read_write",
        createdAt: now,
      })
      .link({ organization: orgId }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(roKey),
        prefix: roKey.slice(0, 10),
        name: "RO",
        scope: "read",
        createdAt: now,
      })
      .link({ organization: orgId, account: accId }),
  ]);

  const [
    allMcpTools,
    roMcpTools,
    docsTsx,
    guideMcpTsx,
    selfHostTsx,
    llmsTxt,
    skillMd,
    hermesReadme,
    readmeMd,
    denoJsonRaw,
    envExample,
    serverDbTs,
    webDbTs,
    deployYml,
  ] = await Promise.all([
    listMcpTools(orgKey),
    listMcpTools(roKey),
    readText("web/src/docs.tsx"),
    readText("web/src/guideMcp.tsx"),
    readText("web/src/selfHost.tsx"),
    readText("web/public/llms.txt"),
    readText("skills/theagentmail/SKILL.md"),
    readText("integrations/hermes-plugin/README.md"),
    readText("README.md"),
    readText("deno.json"),
    readText(".env.example"),
    readText("src/db.ts"),
    readText("web/src/db.ts"),
    readText(".github/workflows/deploy.yml"),
  ]);

  const supportPrompt = generateSupportPrompt();
  const denoJson = JSON.parse(denoJsonRaw) as {
    tasks: Record<string, string>;
  };

  // 1. Every live MCP tool is documented across docs.tsx, guideMcp.tsx, and llms.txt
  for (const tool of allMcpTools) {
    assert(docsTsx.includes(tool), `web/src/docs.tsx missing MCP tool: ${tool}`);
    assert(
      guideMcpTsx.includes(tool),
      `web/src/guideMcp.tsx missing MCP tool: ${tool}`,
    );
    assert(
      llmsTxt.includes(tool),
      `web/public/llms.txt missing MCP tool: ${tool}`,
    );
  }
  assert(!roMcpTools.includes("send_email"));

  // 2. Read-only key scope documented across all API/MCP/skill/support surfaces
  for (
    const [label, content] of [
      ["web/src/docs.tsx", docsTsx],
      ["web/src/guideMcp.tsx", guideMcpTsx],
      ["web/public/llms.txt", llmsTxt],
      ["skills/theagentmail/SKILL.md", skillMd],
      ["integrations/hermes-plugin/README.md", hermesReadme],
      ["supportPrompt", supportPrompt],
    ] as const
  ) {
    assert(
      content.includes('"scope": "read"') || content.includes('scope: "read"'),
      `${label} must document read-only API key scope`,
    );
  }

  // 3. Webhook signature header & retry behavior documented consistently
  for (
    const [label, content] of [
      ["web/src/docs.tsx", docsTsx],
      ["web/public/llms.txt", llmsTxt],
      ["skills/theagentmail/SKILL.md", skillMd],
      ["supportPrompt", supportPrompt],
    ] as const
  ) {
    assert(
      content.includes("X-AgentMail-Signature-256"),
      `${label} missing X-AgentMail-Signature-256`,
    );
    assert(
      content.includes("exponential backoff"),
      `${label} missing webhook retry documentation`,
    );
  }

  // 4. Local mock mode task exists and is documented in self-host surfaces
  assert(
    Boolean(denoJson.tasks["dev:mock"]),
    "deno.json must define dev:mock task",
  );
  for (
    const [label, content] of [
      ["README.md", readmeMd],
      ["web/src/selfHost.tsx", selfHostTsx],
      ["supportPrompt", supportPrompt],
    ] as const
  ) {
    assert(content.includes("dev:mock"), `${label} missing deno task dev:mock`);
  }

  // 5. Core plan numbers and support prompt guidelines stay aligned with planData.ts
  assert(
    supportPrompt.includes(
      "Unsolicited sales, vendor pitches, and paid pilot/service proposals (where the sender is asking to be paid): Do NOT escalate or forward these to admins. Politely decline them directly and state it is not relevant right now.",
    ),
    "supportPrompt must include the vendor/paid-pilot pitch decline guideline",
  );
  const expectedPrice = planDetails.rental.priceDisplay;
  const expectedTopup = planDetails.topup.priceDisplay;
  const expectedTrialDays = `${planDetails.limits.trialDays} days`;
  for (
    const [label, content] of [
      ["README.md", readmeMd],
      ["web/public/llms.txt", llmsTxt],
      ["skills/theagentmail/SKILL.md", skillMd],
      ["supportPrompt", supportPrompt],
    ] as const
  ) {
    assert(content.includes(expectedPrice), `${label} missing ${expectedPrice}`);
    assert(content.includes(expectedTopup), `${label} missing ${expectedTopup}`);
    assert(
      content.includes(expectedTrialDays),
      `${label} missing ${expectedTrialDays}`,
    );
  }

  // 6. InstantDB endpoint remains env-configurable with no hardcoded custom host
  assert(serverDbTs.includes("INSTANT_API_URI"));
  assert(webDbTs.includes("VITE_INSTANT_API_URI"));
  assert(envExample.includes("INSTANT_API_URI="));
  assert(envExample.includes("VITE_INSTANT_API_URI="));
  assert(deployYml.includes("secrets.INSTANT_API_URI"));
  assert(deployYml.includes("secrets.VITE_INSTANT_API_URI"));
  for (
    const [label, content] of [
      ["src/db.ts", serverDbTs],
      ["web/src/db.ts", webDbTs],
      [".github/workflows/deploy.yml", deployYml],
      [".env.example", envExample],
    ] as const
  ) {
    assert(
      !/https?:\/\/[^\s"'`]*instantdb/i.test(content) &&
        !/wss?:\/\/[^\s"'`]*instantdb/i.test(content),
      `${label} must not hardcode a custom InstantDB URL; configure via INSTANT_API_URI`,
    );
  }
});
