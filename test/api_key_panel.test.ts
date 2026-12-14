import { assertEquals } from "@std/assert";
import {
  closedApiKeyPanel,
  panelAfterAutoCreate,
  panelAfterCreate,
  panelAfterToggle,
} from "../web/src/apiKeyPanel.ts";

const mailboxId = "synthetic-mailbox-1";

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
