import { assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding/base64";
import { db, id } from "../src/db.ts";
import {
  makeInboundHandler,
  queryInboundAccounts,
} from "../src/handlers/inbound.ts";

Deno.env.set("DENO_ENV", "test");

const secretKey = "synthetic-inbound-lookup-test-key";
Deno.env.set(
  "INBOUND_WEBHOOK_SECRET",
  `whsec_${encodeBase64(new TextEncoder().encode(secretKey))}`,
);

const failingQuery = () => Promise.reject(new Error("synthetic db outage"));

// Svix re-sends a failed delivery with the same svix-id, so the id is a parameter.
const signedRequest = async (
  svixId: string,
  body: string,
): Promise<Request> => {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${svixId}.${timestamp}.${body}`),
  );
  return new Request("http://localhost/inbound", {
    method: "POST",
    headers: {
      "svix-id": svixId,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${encodeBase64(signature)}`,
    },
    body,
  });
};

const syntheticEmail = (messageId: string, to: readonly string[]): string =>
  JSON.stringify({
    from: "synthetic-sender@example.test",
    to,
    subject: "Synthetic lookup failure check",
    text: "This message exists only to exercise lookup failures.",
    messageId,
  });

const createSyntheticMailbox = async (): Promise<
  { readonly accountId: string; readonly address: string }
> => {
  const orgId = id();
  const accountId = id();
  const address = `synthetic-${accountId}@theagentmail.net`;
  await db.transact([
    db.tx.organizations[orgId]!.update({
      name: "Synthetic Retry Org",
      createdAt: Date.now(),
      balance: 0,
      admin: true,
    }),
    db.tx.accounts[accountId]!.update({
      address,
      createdAt: Date.now(),
      expiresAt: Date.now() + 86_400_000,
      isFrozen: false,
    }),
    db.tx.accounts[accountId]!.link({ organization: orgId }),
  ]);
  return { accountId, address };
};

const messagesFor = async (accountId: string) =>
  (await db.query({
    messages: { $: { where: { "account.id": accountId } } },
  })).messages;

Deno.test("inbound webhook: an account lookup failure is retryable instead of a silent success", async () => {
  const handler = makeInboundHandler({
    queryAccounts: failingQuery,
    queryHostedCustomDomain: () => Promise.resolve(false),
  });
  const res = await handler(
    await signedRequest(
      id(),
      syntheticEmail("synthetic-lookup-1@example.test", [
        "synthetic-mailbox@theagentmail.net",
      ]),
    ),
    {},
    "",
  );
  assertEquals(res.status, 500);
  assertEquals((await res.json()).code, "INTERNAL_ERROR");
});

Deno.test("inbound webhook: a custom domain lookup failure is retryable instead of dropping the recipient", async () => {
  const handler = makeInboundHandler({
    queryAccounts: () => Promise.resolve([]),
    queryHostedCustomDomain: failingQuery,
  });
  const res = await handler(
    await signedRequest(
      id(),
      syntheticEmail("synthetic-lookup-2@example.test", [
        "synthetic-mailbox@synthetic-customer-domain.test",
      ]),
    ),
    {},
    "",
  );
  assertEquals(res.status, 500);
  assertEquals((await res.json()).code, "INTERNAL_ERROR");
});

Deno.test("inbound webhook: the same svix-id is accepted on retry after a 500 outage", async () => {
  const mailbox = await createSyntheticMailbox();
  const svixId = `msg_${id()}`;
  const body = syntheticEmail(`synthetic-retry-${svixId}@example.test`, [
    mailbox.address,
  ]);
  let databaseDown = true;
  const handler = makeInboundHandler({
    queryAccounts: (address: string) =>
      databaseDown ? failingQuery() : queryInboundAccounts(address),
    queryHostedCustomDomain: () => Promise.resolve(false),
  });

  const failed = await handler(await signedRequest(svixId, body), {}, "");
  assertEquals(failed.status, 500);
  assertEquals(await messagesFor(mailbox.accountId), []);

  databaseDown = false;
  const retried = await handler(await signedRequest(svixId, body), {}, "");
  assertEquals(retried.status, 200);
  assertEquals((await retried.json()).matched, 1);
  assertEquals((await messagesFor(mailbox.accountId)).length, 1);

  const replayed = await handler(await signedRequest(svixId, body), {}, "");
  assertEquals(replayed.status, 401);
});

Deno.test("inbound webhook: a retry does not re-deliver to a recipient that already got the mail", async () => {
  const first = await createSyntheticMailbox();
  const second = await createSyntheticMailbox();
  const svixId = `msg_${id()}`;
  const body = syntheticEmail(`synthetic-multi-${svixId}@example.test`, [
    first.address,
    second.address,
  ]);
  let secondDown = true;
  const handler = makeInboundHandler({
    queryAccounts: (address: string) =>
      address === second.address && secondDown
        ? failingQuery()
        : queryInboundAccounts(address),
    queryHostedCustomDomain: () => Promise.resolve(false),
  });

  const failed = await handler(await signedRequest(svixId, body), {}, "");
  assertEquals(failed.status, 500);
  assertEquals((await messagesFor(first.accountId)).length, 1);
  assertEquals(await messagesFor(second.accountId), []);

  secondDown = false;
  const retried = await handler(await signedRequest(svixId, body), {}, "");
  assertEquals(retried.status, 200);
  assertEquals((await messagesFor(first.accountId)).length, 1);
  assertEquals((await messagesFor(second.accountId)).length, 1);
});
