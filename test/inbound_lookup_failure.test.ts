import { assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding/base64";
import { makeInboundHandler } from "../src/handlers/inbound.ts";

Deno.env.set("DENO_ENV", "test");

const secretKey = "synthetic-inbound-lookup-test-key";
Deno.env.set(
  "INBOUND_WEBHOOK_SECRET",
  `whsec_${encodeBase64(new TextEncoder().encode(secretKey))}`,
);

const signedRequest = async (body: string): Promise<Request> => {
  const svixId = `msg_${crypto.randomUUID()}`;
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

const syntheticShippedEmail = (to: readonly string[]): string =>
  JSON.stringify({
    from: "synthetic-sender@example.test",
    to,
    subject: "Synthetic lookup failure check",
    text: "This message exists only to exercise lookup failures.",
  });

const failingQuery = () => Promise.reject(new Error("synthetic db outage"));

Deno.test("inbound webhook: an account lookup failure is retryable instead of a silent success", async () => {
  const handler = makeInboundHandler({
    queryAccounts: failingQuery,
    queryHostedCustomDomain: () => Promise.resolve(false),
  });
  const res = await handler(
    await signedRequest(
      syntheticShippedEmail(["synthetic-mailbox@theagentmail.net"]),
    ),
    {},
    "",
  );
  assertEquals(res.status, 500);
  const body = await res.json();
  assertEquals(body.code, "INTERNAL_ERROR");
});

Deno.test("inbound webhook: a custom domain lookup failure is retryable instead of dropping the recipient", async () => {
  const handler = makeInboundHandler({
    queryAccounts: () => Promise.resolve([]),
    queryHostedCustomDomain: failingQuery,
  });
  const res = await handler(
    await signedRequest(
      syntheticShippedEmail([
        "synthetic-mailbox@synthetic-customer-domain.test",
      ]),
    ),
    {},
    "",
  );
  assertEquals(res.status, 500);
  const body = await res.json();
  assertEquals(body.code, "INTERNAL_ERROR");
});
