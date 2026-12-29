import { assert, assertEquals } from "@std/assert";
import {
  buildMcpTestPrompt,
  closedApiKeyPanel,
  panelAfterAutoCreate,
  panelAfterCreate,
  panelAfterToggle,
} from "../web/src/apiKeyPanel.ts";

const mailboxId = "synthetic-mailbox-1";
const syntheticMailbox = "agent@theagentmail.net";

Deno.test("a new mailbox auto-creates one key, and reopening the panel does not mint another", () => {
  const afterCreate = panelAfterCreate(mailboxId);
  assertEquals(afterCreate.autoCreateFor, mailboxId);

  const afterAutoCreate = panelAfterAutoCreate(afterCreate);
  assertEquals(afterAutoCreate.autoCreateFor, null);
  assertEquals(afterAutoCreate.openFor, mailboxId);

  const closed = panelAfterToggle(mailboxId, afterAutoCreate);
  assertEquals(closed, closedApiKeyPanel);

  const reopened = panelAfterToggle(mailboxId, closed);
  assertEquals(reopened.openFor, mailboxId);
  assertEquals(reopened.autoCreateFor, null);
});

Deno.test("closing the panel before the automatic key starts cancels the pending auto-create", () => {
  const afterCreate = panelAfterCreate(mailboxId);
  const closed = panelAfterToggle(mailboxId, afterCreate);
  assertEquals(closed.openFor, null);
  assertEquals(closed.autoCreateFor, null);
});

Deno.test("buildMcpTestPrompt embeds the mailbox address when provided and falls back cleanly when omitted", () => {
  const withMailbox = buildMcpTestPrompt(`  ${syntheticMailbox}  `);
  assertEquals(
    withMailbox,
    `Use the agentmail MCP tools to send a quick test email to ${syntheticMailbox} with subject "AgentMail test" and then list my messages to verify it arrived.`,
  );

  const withoutMailbox = buildMcpTestPrompt();
  assert(withoutMailbox.includes("agentmail MCP tools"));
  assert(withoutMailbox.includes('"AgentMail test"'));
  assert(!withoutMailbox.includes("undefined"));
  assertEquals(buildMcpTestPrompt("   "), withoutMailbox);

  const readOnlyWithMailbox = buildMcpTestPrompt(syntheticMailbox, "read");
  assertEquals(
    readOnlyWithMailbox,
    `Use the agentmail MCP tools to list my messages in ${syntheticMailbox} and summarize the latest email.`,
  );
  assert(!readOnlyWithMailbox.includes("send a quick test email"));

  const readOnlyFallback = buildMcpTestPrompt(undefined, "read");
  assertEquals(
    readOnlyFallback,
    "Use the agentmail MCP tools to list my messages and summarize the latest email.",
  );
});
