import { assert, assertEquals } from "@std/assert";
import {
  defaultEmailDomain,
  validateMailboxDraft,
} from "../web/src/mailboxAddress.ts";

const baseInput = {
  displayName: "",
  selectedDomain: defaultEmailDomain,
  verifiedCustomDomains: [] as readonly string[],
  isAdmin: false,
};

Deno.test("accepts valid default-domain local-part and normalizes case", () => {
  assertEquals(
    validateMailboxDraft({ ...baseInput, rawAddress: "My-Agent_01" }),
    { ok: true, address: "my-agent_01@theagentmail.net" },
  );
  assertEquals(
    validateMailboxDraft({ ...baseInput, rawAddress: "agent@theagentmail.net" }),
    { ok: true, address: "agent@theagentmail.net" },
  );
});

Deno.test("rejects reserved keywords on the default domain for non-admins", () => {
  for (
    const word of [
      "support",
      "admin",
      "info",
      "verify",
      "sales",
      "billing",
      "service",
      "system",
      "alert",
      "uri",
      "agentmail",
    ]
  ) {
    const result = validateMailboxDraft({ ...baseInput, rawAddress: word });
    assertEquals(result.ok, false, `expected "${word}" to be rejected`);
    if (!result.ok) assert(result.error.includes(word));
  }

  const displayResult = validateMailboxDraft({
    ...baseInput,
    rawAddress: "helper-bot",
    displayName: "Official Support",
  });
  assertEquals(displayResult.ok, false);
});

Deno.test("rejects accidental external email domains and trailing @", () => {
  const gmail = validateMailboxDraft({
    ...baseInput,
    rawAddress: "alice@gmail.com",
  });
  assertEquals(gmail.ok, false);
  if (!gmail.ok) assert(gmail.error.includes("@gmail.com"));

  const trailingAt = validateMailboxDraft({
    ...baseInput,
    rawAddress: "alice@",
  });
  assertEquals(trailingAt.ok, false);
});

Deno.test("rejects invalid local-part formats", () => {
  for (const rawAddress of ["my agent", "a..b", "-bad", "bad!"]) {
    assertEquals(
      validateMailboxDraft({ ...baseInput, rawAddress }).ok,
      false,
    );
  }
});

Deno.test("allows reserved words on verified custom domains and for admins", () => {
  assertEquals(
    validateMailboxDraft({
      ...baseInput,
      rawAddress: "support",
      selectedDomain: "example.test",
      verifiedCustomDomains: ["example.test"],
    }),
    { ok: true, address: "support@example.test" },
  );

  assertEquals(
    validateMailboxDraft({
      ...baseInput,
      rawAddress: "admin",
      isAdmin: true,
    }),
    { ok: true, address: "admin@theagentmail.net" },
  );
});
