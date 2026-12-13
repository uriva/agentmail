import { assert, assertEquals } from "@std/assert";
import { db, id } from "../src/db.ts";
import { handleRequest } from "../src/main.ts";
import { emailDomain } from "../src/services/resend.ts";

Deno.env.set("DENO_ENV", "test");

const ownedDomain = "owned-update.example.com";
const otherOwnedDomain = "other-update.example.com";

const sha256Hex = async (raw: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const seedOrg = async (
  label: string,
): Promise<{ orgId: string; orgKey: string }> => {
  const orgId = id();
  const orgKey = `am_scan_update_${label}_${id()}`;
  const now = Date.now();
  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: `Scan Update ${label}`,
      createdAt: now,
      balance: 5,
      trialUsed: true,
    }),
    db.tx.apiKeys[id()]!
      .update({
        keyHash: await sha256Hex(orgKey),
        prefix: orgKey.slice(0, 10),
        name: `Scan Update ${label}`,
        createdAt: now,
      })
      .link({ organization: orgId }),
  ]);
  return { orgId, orgKey };
};

const seedMailbox = async (orgId: string, address: string): Promise<string> => {
  const accountId = id();
  const now = Date.now();
  await db.transact([
    db.tx.accounts[accountId]!
      .update({
        address,
        createdAt: now,
        expiresAt: now + 30 * 24 * 60 * 60 * 1000,
        isFrozen: false,
        sendsThisMonth: 0,
        sendPeriodStart: now,
      })
      .link({ organization: orgId }),
  ]);
  return accountId;
};

const patchAccounts = async (
  token: string,
  body: unknown,
): Promise<Response> =>
  await handleRequest(
    new Request("https://api.theagentmail.net/v1/accounts", {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );

const listMailboxes = async (
  token: string,
): Promise<{ address: string; skipOutboundScan?: boolean }[]> => {
  const res = await handleRequest(
    new Request("https://api.theagentmail.net/v1/accounts", {
      headers: { Authorization: `Bearer ${token}` },
    }),
  );
  assertEquals(res.status, 200);
  return (await res.json()).data;
};

Deno.test("Updating the outbound scan opt-out by domain flips the flag on every mailbox of that domain only", async () => {
  const { orgId, orgKey } = await seedOrg("domains");
  await seedMailbox(orgId, `first-${id()}@${ownedDomain}`);
  await seedMailbox(orgId, `second-${id()}@${ownedDomain}`);
  await seedMailbox(orgId, `elsewhere-${id()}@${otherOwnedDomain}`);
  await seedMailbox(orgId, `shared-${id()}@${emailDomain}`);

  const res = await patchAccounts(orgKey, {
    domains: [ownedDomain.toUpperCase()],
    skipOutboundScan: true,
  });
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.data.updated.length, 2);
  assertEquals(body.data.skipped.length, 0);
  assertEquals(
    body.data.updated.every((a: { skipOutboundScan: boolean }) =>
      a.skipOutboundScan === true
    ),
    true,
  );

  const mailboxes = await listMailboxes(orgKey);
  const onDomain = mailboxes.filter((m) =>
    m.address.endsWith(`@${ownedDomain}`)
  );
  assertEquals(onDomain.length, 2);
  assertEquals(onDomain.every((m) => m.skipOutboundScan === true), true);
  assertEquals(
    mailboxes
      .filter((m) => !m.address.endsWith(`@${ownedDomain}`))
      .every((m) => m.skipOutboundScan === undefined),
    true,
  );

  const turnedOff = await patchAccounts(orgKey, {
    domains: [ownedDomain],
    skipOutboundScan: false,
  });
  assertEquals(turnedOff.status, 200);
  const offMailboxes = await listMailboxes(orgKey);
  assertEquals(
    offMailboxes.every((m) => m.skipOutboundScan === undefined),
    true,
  );
});

Deno.test("Mailboxes on the shared trial domain always keep the content judge", async () => {
  const { orgId, orgKey } = await seedOrg("shared");
  const sharedAddress = `shared-${id()}@${emailDomain}`;
  await seedMailbox(orgId, sharedAddress);

  const res = await patchAccounts(orgKey, {
    domains: [emailDomain],
    skipOutboundScan: true,
  });
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.data.updated.length, 0);
  assertEquals(body.data.skipped.length, 1);
  assertEquals(body.data.skipped[0].address, sharedAddress);

  const mailboxes = await listMailboxes(orgKey);
  assertEquals(mailboxes[0].skipOutboundScan, undefined);
});

Deno.test("Bad input and unknown domains are rejected", async () => {
  const { orgId, orgKey } = await seedOrg("invalid");
  await seedMailbox(orgId, `only-${id()}@${ownedDomain}`);

  const notBoolean = await patchAccounts(orgKey, {
    domains: [ownedDomain],
    skipOutboundScan: "yes",
  });
  assertEquals(notBoolean.status, 400);
  assertEquals((await notBoolean.json()).code, "BAD_REQUEST");

  const noDomains = await patchAccounts(orgKey, { skipOutboundScan: true });
  assertEquals(noDomains.status, 400);

  const unknownDomain = await patchAccounts(orgKey, {
    domains: ["nobody-here.example.com"],
    skipOutboundScan: true,
  });
  assertEquals(unknownDomain.status, 404);
  assert((await unknownDomain.json()).code === "NOT_FOUND");

  const mailboxes = await listMailboxes(orgKey);
  assertEquals(mailboxes[0].skipOutboundScan, undefined);
});
