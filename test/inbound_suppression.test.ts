import { assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding/base64";
import { deliverInboundToAccount } from "../src/handlers/inbound.ts";

Deno.env.set("DENO_ENV", "test");

const captureWarnings = async (run: () => Promise<unknown>) => {
  const originalWarn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => warnings.push(args);
  try {
    await run();
  } finally {
    console.warn = originalWarn;
  }
  return warnings;
};

const syntheticEmail = {
  from: "sender@example.test",
  to: ["synthetic-inbox@theagentmail.net"],
  subject: "Synthetic first message",
  text: "Synthetic body",
};

Deno.test("inactive inbound mailboxes emit a queryable suppression log", async () => {
  const warnings = await captureWarnings(async () => {
    const result = await deliverInboundToAccount({
      account: {
        id: "synthetic-account-id",
        address: "synthetic-inbox@theagentmail.net",
        isFrozen: true,
        expiresAt: Date.now() - 1,
        organization: {
          id: "synthetic-org-id",
          admin: false,
          balance: 0,
        },
      },
      email: syntheticEmail,
      scanResult: { allowed: true, isVerification: false },
      deduplicateByExternalId: false,
    });
    assertEquals(result.delivered, false);
  });
  assertEquals(warnings, [[
    "[inbound] Message suppressed",
    { accountId: "synthetic-account-id", reason: "mailbox_inactive" },
  ]]);
});

Deno.test("inbound mail for a mailbox without an organization emits a suppression log", async () => {
  const warnings = await captureWarnings(async () => {
    const result = await deliverInboundToAccount({
      account: {
        id: "synthetic-account-id",
        address: "synthetic-inbox@theagentmail.net",
        organization: undefined,
      },
      email: syntheticEmail,
      scanResult: { allowed: true, isVerification: false },
      deduplicateByExternalId: false,
    });
    assertEquals(result.delivered, false);
  });
  assertEquals(warnings, [[
    "[inbound] Message suppressed",
    { accountId: "synthetic-account-id", reason: "missing_organization" },
  ]]);
});

Deno.test("oversized inbound attachments emit a suppression log", async () => {
  const oversizedContent = encodeBase64(new Uint8Array(15 * 1024 * 1024 + 1));
  const warnings = await captureWarnings(async () => {
    const result = await deliverInboundToAccount({
      account: {
        id: "synthetic-account-id",
        address: "synthetic-inbox@theagentmail.net",
        organization: {
          id: "synthetic-org-id",
          admin: true,
          balance: 0,
        },
      },
      email: {
        ...syntheticEmail,
        attachments: [{
          filename: "synthetic.bin",
          contentType: "application/octet-stream",
          size: oversizedContent.length,
          content: oversizedContent,
        }],
      },
      scanResult: { allowed: true, isVerification: false },
      deduplicateByExternalId: false,
    });
    assertEquals(result.attachmentLimitExceeded, true);
  });
  assertEquals(warnings, [[
    "[inbound] Message suppressed",
    { accountId: "synthetic-account-id", reason: "attachment_limit_exceeded" },
  ]]);
});
