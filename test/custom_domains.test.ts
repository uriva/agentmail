import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { pruneStaleUnverifiedDomains } from "../src/handlers/domains.ts";
import { handleRequest } from "../src/main.ts";
import { hmacSha256Hex } from "../src/security.ts";
import {
  type ResendDomainResult,
  type ResendDomainTransport,
  setResendDomainTransportForTests,
} from "../src/services/resend.ts";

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

const makeRecords = (name: string, status: string) => [
  {
    record: "DKIM",
    name: "resend._domainkey",
    type: "TXT",
    value: `p=TEST_${name}`,
    ttl: "Auto",
    status,
  },
  {
    record: "SPF",
    name: "send",
    type: "TXT",
    value: "v=spf1 include:amazonses.com ~all",
    ttl: "Auto",
    status,
  },
  {
    record: "Receiving",
    name,
    type: "MX",
    value: "inbound-smtp.us-east-1.amazonaws.com",
    priority: 10,
    ttl: "Auto",
    status,
  },
];

Deno.test("Custom domains: paid gating, validation, DNS verification, mailbox creation, inbound delivery, MCP, deletion, and stale pruning", async (t) => {
  const paidOrgId = id();
  const unpaidOrgId = id();
  const otherPaidOrgId = id();
  const paidOrgKey = `am_dom_paid_${id()}`;
  const paidRoKey = `am_dom_ro_${id()}`;
  const unpaidOrgKey = `am_dom_unpaid_${id()}`;
  const otherOrgKey = `am_dom_other_${id()}`;
  const now = Date.now();
  const domainName = `agents-${paidOrgId.slice(0, 8)}.acme-mail.example`;

  await db.transact([
    db.tx.organizations[paidOrgId]!.update({
      name: "Acme Paid Org",
      createdAt: now,
      balance: 5,
      trialUsed: true,
      processedCheckoutSessions: ["cs_test_paid"],
    }),
    db.tx.organizations[unpaidOrgId]!.update({
      name: "Trial Only Org",
      createdAt: now,
      balance: 0,
      trialUsed: false,
    }),
    db.tx.organizations[otherPaidOrgId]!.update({
      name: "Other Paid Org",
      createdAt: now,
      balance: 5,
      trialUsed: true,
      processedCheckoutSessions: ["cs_test_other"],
    }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(paidOrgKey),
        prefix: paidOrgKey.slice(0, 10),
        name: "Paid Org RW",
        scope: "read_write",
        createdAt: now,
      })
      .link({ organization: paidOrgId }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(paidRoKey),
        prefix: paidRoKey.slice(0, 10),
        name: "Paid Org RO",
        scope: "read",
        createdAt: now,
      })
      .link({ organization: paidOrgId }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(unpaidOrgKey),
        prefix: unpaidOrgKey.slice(0, 10),
        name: "Unpaid Org",
        scope: "read_write",
        createdAt: now,
      })
      .link({ organization: unpaidOrgId }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(otherOrgKey),
        prefix: otherOrgKey.slice(0, 10),
        name: "Other Org",
        scope: "read_write",
        createdAt: now,
      })
      .link({ organization: otherPaidOrgId }),
  ]);

  const remoteDomains = new Map<string, ResendDomainResult>();
  const deletedRemoteIds: string[] = [];
  const transport: ResendDomainTransport = {
    create: (name) => {
      const domainId = `re_dom_${crypto.randomUUID()}`;
      const record: ResendDomainResult = {
        id: domainId,
        name,
        status: "not_started",
        records: makeRecords(name, "not_started"),
      };
      remoteDomains.set(domainId, record);
      return Promise.resolve(record);
    },
    get: (domainId) => {
      const found = remoteDomains.get(domainId);
      if (!found) {
        return Promise.reject({
          status: 404,
          error: "Not found",
          code: "NOT_FOUND",
        });
      }
      return Promise.resolve(found);
    },
    verify: (domainId) => {
      const found = remoteDomains.get(domainId);
      if (found) {
        remoteDomains.set(domainId, {
          ...found,
          status: "verified",
          records: makeRecords(found.name, "verified"),
        });
      }
      return Promise.resolve();
    },
    remove: (domainId) => {
      deletedRemoteIds.push(domainId);
      remoteDomains.delete(domainId);
      return Promise.resolve();
    },
  };

  setResendDomainTransportForTests(transport);
  const prevInboundSecret = Deno.env.get("INBOUND_WEBHOOK_SECRET");
  const prevResendKey = Deno.env.get("RESEND_API_KEY");
  Deno.env.delete("RESEND_API_KEY");
  Deno.env.set("INBOUND_WEBHOOK_SECRET", "test-custom-domain-secret");

  try {
    await t.step("blocks unpaid trial orgs with 402 PAYMENT_REQUIRED", async () => {
      const res = await handleRequest(
        new Request("https://api.theagentmail.net/v1/domains", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${unpaidOrgKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: domainName }),
        }),
      );
      assertEquals(res.status, 402);
      assertEquals((await res.json()).code, "PAYMENT_REQUIRED");
    });

    await t.step("rejects invalid, core, and public email provider domains", async () => {
      for (
        const bad of [
          "notadomain",
          "127.0.0.1",
          "theagentmail.net",
          "sub.theagentmail.net",
          "gmail.com",
          "sub.gmail.com",
          "outlook.com",
        ]
      ) {
        const res = await handleRequest(
          new Request("https://api.theagentmail.net/v1/domains", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${paidOrgKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ name: bad }),
          }),
        );
        assertEquals(res.status, 400, `Expected 400 for domain ${bad}`);
        assertEquals((await res.json()).code, "INVALID_DOMAIN");
      }
    });

    let createdDomainId = "";
    await t.step("creates custom domain and returns DKIM, SPF, and Receiving MX records", async () => {
      const res = await handleRequest(
        new Request("https://api.theagentmail.net/v1/domains", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${paidOrgKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: `  ${domainName.toUpperCase()}.  ` }),
        }),
      );
      assertEquals(res.status, 201);
      const { data } = await res.json();
      createdDomainId = data.id;
      assertEquals(data.name, domainName);
      assertEquals(data.status, "not_started");
      assertEquals(data.verified, false);
      assertEquals(data.records.length, 3);
      assert(data.records.some((r: { record: string }) => r.record === "Receiving"));
    });

    await t.step("blocks mailbox creation until domain is verified", async () => {
      const res = await handleRequest(
        new Request("https://api.theagentmail.net/v1/accounts", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${paidOrgKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ address: `contact@${domainName}` }),
        }),
      );
      assertEquals(res.status, 400);
      assertEquals((await res.json()).code, "DOMAIN_NOT_VERIFIED");
    });

    await t.step("verifies domain DNS and allows creating mailboxes including reserved local-parts", async () => {
      const verifyRes = await handleRequest(
        new Request(
          `https://api.theagentmail.net/v1/domains/${createdDomainId}/verify`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${paidOrgKey}` },
          },
        ),
      );
      assertEquals(verifyRes.status, 200);
      const { data: verifiedData } = await verifyRes.json();
      assertEquals(verifiedData.status, "verified");
      assertEquals(verifiedData.verified, true);
      assert(typeof verifiedData.verifiedAt === "number");

      // Another org cannot register the verified domain or create mailboxes on it
      const hijackDomainRes = await handleRequest(
        new Request("https://api.theagentmail.net/v1/domains", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${otherOrgKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: domainName }),
        }),
      );
      assertEquals(hijackDomainRes.status, 409);

      const crossOrgBoxRes = await handleRequest(
        new Request("https://api.theagentmail.net/v1/accounts", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${otherOrgKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ address: `hijack@${domainName}` }),
        }),
      );
      assertEquals(crossOrgBoxRes.status, 400);
      assertEquals((await crossOrgBoxRes.json()).code, "DOMAIN_NOT_FOUND");

      // Owner org can create support@ and contact@ on their verified custom domain
      const createBoxRes = await handleRequest(
        new Request("https://api.theagentmail.net/v1/accounts", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${paidOrgKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            address: `support@${domainName}`,
            displayName: "Acme Support",
          }),
        }),
      );
      assertEquals(createBoxRes.status, 201);
      const { data: box } = await createBoxRes.json();
      assertEquals(box.address, `support@${domainName}`);

      // Outbound send works
      const sendRes = await handleRequest(
        new Request(
          `https://api.theagentmail.net/v1/accounts/${box.id}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${paidOrgKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              to: ["recipient@example.org"],
              subject: "Welcome to Acme",
              text: "Hello from our custom domain!",
            }),
          },
        ),
      );
      assertEquals(sendRes.status, 201);
      const { data: sent } = await sendRes.json();
      assertEquals(sent.from, `support@${domainName}`);

      // Inbound email delivers to custom-domain mailbox
      const inboundBody = JSON.stringify({
        from: "recipient@example.org",
        to: [`support@${domainName}`],
        subject: "Re: Welcome to Acme",
        text: "Thanks, custom domain inbound works!",
      });
      const sig = await hmacSha256Hex("test-custom-domain-secret", inboundBody);
      const inboundRes = await handleRequest(
        new Request("https://api.theagentmail.net/inbound", {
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

      const listMsgRes = await handleRequest(
        new Request(
          `https://api.theagentmail.net/v1/accounts/${box.id}/messages`,
          {
            headers: { Authorization: `Bearer ${paidOrgKey}` },
          },
        ),
      );
      assertEquals(listMsgRes.status, 200);
      const { data: msgs } = await listMsgRes.json();
      assertEquals(msgs.length, 2);

      // Cannot delete domain while mailbox exists -> 409 DOMAIN_IN_USE
      const delInUseRes = await handleRequest(
        new Request(
          `https://api.theagentmail.net/v1/domains/${createdDomainId}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${paidOrgKey}` },
          },
        ),
      );
      assertEquals(delInUseRes.status, 409);
      assertEquals((await delInUseRes.json()).code, "DOMAIN_IN_USE");

      // Delete mailbox, then delete domain succeeds
      const delBoxRes = await handleRequest(
        new Request(`https://api.theagentmail.net/v1/accounts/${box.id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${paidOrgKey}` },
        }),
      );
      assertEquals(delBoxRes.status, 204);
    });

    await t.step("MCP domain tools work for org keys and enforce read-only scope", async () => {
      const mcp = (token: string, body: unknown) =>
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

      const roListRes = await mcp(paidRoKey, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_domains", arguments: {} },
      });
      const roListJson = await roListRes.json();
      assertEquals(roListJson.result.isError, false);
      assert(roListJson.result.content[0].text.includes(domainName));

      const roAddRes = await mcp(paidRoKey, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "add_domain", arguments: { name: "blocked.example.org" } },
      });
      const roAddJson = await roAddRes.json();
      assertEquals(roAddJson.result.isError, true);
      assert(roAddJson.result.content[0].text.includes("FORBIDDEN"));

      const delRes = await mcp(paidOrgKey, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "delete_domain", arguments: { domainId: createdDomainId } },
      });
      const delJson = await delRes.json();
      assertEquals(delJson.result.isError, false);
    });

    await t.step("reclaims stale >24h unverified domains and prunes >7d stale unverified domains", async () => {
      const staleDomain = `stale-${id().slice(0, 8)}.example.org`;
      const staleId = id();
      const staleResendId = `re_stale_${id()}`;
      const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
      remoteDomains.set(staleResendId, {
        id: staleResendId,
        name: staleDomain,
        status: "not_started",
        records: makeRecords(staleDomain, "not_started"),
      });
      await db.transact([
        db.tx.domains[staleId]!.update({
          name: staleDomain,
          resendDomainId: staleResendId,
          status: "not_started",
          records: makeRecords(staleDomain, "not_started"),
          createdAt: eightDaysAgo,
        }),
        db.tx.domains[staleId]!.link({ organization: otherPaidOrgId }),
      ]);

      // Another org can reclaim >24h unverified domain
      const reclaimRes = await handleRequest(
        new Request("https://api.theagentmail.net/v1/domains", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${paidOrgKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: staleDomain }),
        }),
      );
      assertEquals(reclaimRes.status, 201);
      assert(deletedRemoteIds.includes(staleResendId));

      // Backdate reclaimed domain to >7d and prune it
      const { data: reclaimed } = await reclaimRes.json();
      await db.transact([
        db.tx.domains[reclaimed.id]!.update({ createdAt: eightDaysAgo }),
      ]);
      const pruned = await pruneStaleUnverifiedDomains(Date.now());
      assert(pruned >= 1);
    });
  } finally {
    setResendDomainTransportForTests(null);
    if (prevInboundSecret === undefined) {
      Deno.env.delete("INBOUND_WEBHOOK_SECRET");
    } else {
      Deno.env.set("INBOUND_WEBHOOK_SECRET", prevInboundSecret);
    }
    if (prevResendKey !== undefined) {
      Deno.env.set("RESEND_API_KEY", prevResendKey);
    }
  }
});
