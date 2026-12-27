import { assert, assertEquals } from "@std/assert";
import { createPermissionedMockDb } from "@uri/instantdb-mock";
import rules from "../instant.perms.ts";
import schema from "../instant.schema.ts";
import { db, id } from "../src/db.ts";
import { createAccount, deleteAccount } from "../src/handlers/accounts.ts";
import {
  buildHtmlContentSecurityPolicy,
  handleRequest,
} from "../src/main.ts";
import { attachSecurityHeaders } from "../src/worker.ts";
import {
  buildEmailIframeSrcDoc,
  hasRemoteImages,
} from "../web/src/sanitizeHtml.ts";

Deno.env.set("DENO_ENV", "test");

const seedPaidOrg = async (label: string): Promise<string> => {
  const orgId = id();
  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: label,
      createdAt: Date.now(),
      balance: 10,
      trialUsed: true,
    }),
  ]);
  return orgId;
};

const createMailboxReq = (address: string): Request =>
  new Request("http://localhost/v1/accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address }),
  });

Deno.test("address tombstoning: deleting a shared-domain mailbox tombstones it and blocks re-claim with 409", async () => {
  const orgA = await seedPaidOrg("Org A");
  const orgB = await seedPaidOrg("Org B");
  const localPart = `tomb-${id().slice(0, 8)}`;
  const address = `${localPart}@theagentmail.net`;

  const createRes = await createAccount(createMailboxReq(address), {}, orgA);
  assertEquals(createRes.status, 201);
  const created = (await createRes.json()) as { data: { id: string } };

  const deleteRes = await deleteAccount(
    new Request(`http://localhost/v1/accounts/${created.data.id}`, {
      method: "DELETE",
    }),
    { accountId: created.data.id },
    orgA,
  );
  assertEquals(deleteRes.status, 204);

  const { releasedAddresses } = await db.query({
    releasedAddresses: { $: { where: { address } } },
  });
  assertEquals(releasedAddresses.length, 1);
  assertEquals(releasedAddresses[0]?.organizationId, orgA);

  const otherOrgRes = await createAccount(createMailboxReq(address), {}, orgB);
  assertEquals(otherOrgRes.status, 409);
  const otherOrgBody = (await otherOrgRes.json()) as {
    code: string;
    error: string;
  };
  assertEquals(otherOrgBody.code, "ADDRESS_RELEASED");
  assertEquals(
    otherOrgBody.error,
    "This email address is no longer available",
  );

  const sameOrgRes = await createAccount(createMailboxReq(address), {}, orgA);
  assertEquals(sameOrgRes.status, 409);
  const sameOrgBody = (await sameOrgRes.json()) as {
    code: string;
    error: string;
  };
  assertEquals(sameOrgBody.code, "ADDRESS_RELEASED");
  assert(sameOrgBody.error.includes("your organization"));

  // Uppercase, whitespace, and bare local-part variants are also blocked
  for (
    const variant of [
      `  ${localPart.toUpperCase()}@THEAGENTMAIL.NET  `,
      ` ${localPart.toUpperCase()} `,
    ]
  ) {
    const variantRes = await createAccount(createMailboxReq(variant), {}, orgB);
    assertEquals(variantRes.status, 409);
    const variantBody = (await variantRes.json()) as { code: string };
    assertEquals(variantBody.code, "ADDRESS_RELEASED");
  }
});

Deno.test("address tombstoning: concurrent deletes serialize cleanly without unique-constraint failure", async () => {
  const orgId = await seedPaidOrg("Concurrent Delete Org");
  const address = `race-del-${id().slice(0, 8)}@theagentmail.net`;
  const createRes = await createAccount(createMailboxReq(address), {}, orgId);
  assertEquals(createRes.status, 201);
  const created = (await createRes.json()) as { data: { id: string } };

  const [r1, r2] = await Promise.all([
    deleteAccount(
      new Request(`http://localhost/v1/accounts/${created.data.id}`, {
        method: "DELETE",
      }),
      { accountId: created.data.id },
      orgId,
    ),
    deleteAccount(
      new Request(`http://localhost/v1/accounts/${created.data.id}`, {
        method: "DELETE",
      }),
      { accountId: created.data.id },
      orgId,
    ),
  ]);
  assertEquals([r1.status, r2.status].toSorted(), [204, 404]);

  const { releasedAddresses } = await db.query({
    releasedAddresses: { $: { where: { address } } },
  });
  assertEquals(releasedAddresses.length, 1);
});

Deno.test("releasedAddresses is denied to authenticated InstantDB clients via default-deny perms", async () => {
  const permDb = createPermissionedMockDb(schema, rules);
  const { user } = await permDb.signUpWithEmail({
    email: "perm-tombstone@example.com",
  });
  await permDb.admin.transact([
    permDb.admin.tx.releasedAddresses[id()].update({
      address: "secret-deleted@theagentmail.net",
      organizationId: "org-secret",
      releasedAt: Date.now(),
    }),
  ]);
  const clientView = await permDb.asUser(user).query({
    releasedAddresses: {},
  });
  assertEquals(clientView.releasedAddresses.length, 0);
});

Deno.test("address tombstoning: deleting a custom-domain mailbox does not create a tombstone", async () => {
  const orgId = await seedPaidOrg("Custom Domain Org");
  const domainId = id();
  const domainName = `dom-${id().slice(0, 8)}.example`;
  const address = `agent@${domainName}`;

  await db.transact([
    db.tx.domains[domainId]!.update({
      name: domainName,
      resendDomainId: `re_${domainId}`,
      status: "verified",
      createdAt: Date.now(),
    }),
    db.tx.domains[domainId]!.link({ organization: orgId }),
  ]);

  const createRes = await createAccount(createMailboxReq(address), {}, orgId);
  assertEquals(createRes.status, 201);
  const created = (await createRes.json()) as { data: { id: string } };

  const deleteRes = await deleteAccount(
    new Request(`http://localhost/v1/accounts/${created.data.id}`, {
      method: "DELETE",
    }),
    { accountId: created.data.id },
    orgId,
  );
  assertEquals(deleteRes.status, 204);

  const { releasedAddresses } = await db.query({
    releasedAddresses: { $: { where: { address } } },
  });
  assertEquals(releasedAddresses.length, 0);

  const recreateRes = await createAccount(createMailboxReq(address), {}, orgId);
  assertEquals(recreateRes.status, 201);
});

Deno.test("hasRemoteImages detects external img src and CSS url() without false positives", () => {
  assertEquals(hasRemoteImages(""), false);
  assertEquals(hasRemoteImages("<p>Visit https://example.com</p>"), false);
  assertEquals(
    hasRemoteImages('<a href="https://example.com">Link</a>'),
    false,
  );
  assertEquals(hasRemoteImages('<img src="/logo.png">'), false);
  assertEquals(
    hasRemoteImages('<img src="data:image/png;base64,iVBORw0=">'),
    false,
  );
  assertEquals(hasRemoteImages('<img src="cid:inline-1">'), false);

  assertEquals(
    hasRemoteImages('<img src="https://tracker.example/pixel.gif">'),
    true,
  );
  assertEquals(
    hasRemoteImages("<img src='http://tracker.example/pixel.gif'>"),
    true,
  );
  assertEquals(
    hasRemoteImages("<img width=1 src=https://tracker.example/p.png>"),
    true,
  );
  assertEquals(
    hasRemoteImages('<img src="//tracker.example/pixel.gif">'),
    true,
  );
  assertEquals(
    hasRemoteImages('<div style="background: url(https://t.example/bg.png)">'),
    true,
  );
  assertEquals(
    hasRemoteImages("<div style=\"background: url('http://t.example/bg.png')\">"),
    true,
  );
});

Deno.test("buildEmailIframeSrcDoc blocks remote images by default and allows them only when opted in", () => {
  const html = '<p>Hi</p><img src="https://tracker.example/pixel.gif">';

  const blocked = buildEmailIframeSrcDoc(html);
  assert(blocked.includes("default-src 'none'"));
  assert(blocked.includes("img-src 'none'"));
  assertEquals(blocked.includes("img-src https: http:"), false);

  const explicitlyBlocked = buildEmailIframeSrcDoc(html, {
    allowRemoteImages: false,
  });
  assert(explicitlyBlocked.includes("img-src 'none'"));

  const allowed = buildEmailIframeSrcDoc(html, { allowRemoteImages: true });
  assert(allowed.includes("img-src https: http:"));
  assertEquals(allowed.includes("img-src 'none'"), false);
});

Deno.test("main-app CSP header is attached to HTML responses with InstantDB Cloud + configured INSTANT_API_URI and omitted from JSON API responses", async () => {
  const prevInstantUri = Deno.env.get("INSTANT_API_URI");
  try {
    Deno.env.delete("INSTANT_API_URI");
    const defaultCsp = buildHtmlContentSecurityPolicy();
    const htmlRes = attachSecurityHeaders(
      new Response("<html></html>", {
        headers: { "content-type": "Text/HTML; charset=utf-8" },
      }),
      false,
    );
    assertEquals(htmlRes.headers.get("Content-Security-Policy"), defaultCsp);
    assert(defaultCsp.includes("frame-ancestors 'none'"));
    assert(defaultCsp.includes("https://api.instantdb.com"));
    assert(defaultCsp.includes("wss://api.instantdb.com"));
    assert(defaultCsp.includes("https://us.i.posthog.com"));
    assert(defaultCsp.includes("https://us-assets.i.posthog.com"));
    assert(defaultCsp.includes("https://api.theagentmail.net"));
    assert(defaultCsp.includes("https://cdn.jsdelivr.net"));

    Deno.env.set("INSTANT_API_URI", "https://instant.custom.example/api");
    const customHtmlRes = attachSecurityHeaders(
      new Response("<html></html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
      false,
    );
    const customCsp = customHtmlRes.headers.get("Content-Security-Policy") ??
      "";
    assert(customCsp.includes("https://instant.custom.example"));
    assert(customCsp.includes("wss://instant.custom.example"));
    assert(customCsp.includes("https://api.instantdb.com"));
    assert(customCsp.includes("wss://api.instantdb.com"));
  } finally {
    if (prevInstantUri === undefined) {
      Deno.env.delete("INSTANT_API_URI");
    } else {
      Deno.env.set("INSTANT_API_URI", prevInstantUri);
    }
  }

  const apiRes = await handleRequest(new Request("http://localhost/health"));
  assertEquals(apiRes.status, 200);
  assertEquals(apiRes.headers.get("Content-Security-Policy"), null);
});
