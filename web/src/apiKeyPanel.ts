// State of the inline API Key panel in the mailbox list. `autoCreateFor` is the
// mailbox that should get a key minted automatically right after it was created.
// Opening or closing the panel, or starting that automatic key, clears it, so
// reopening the panel never mints another key.
export type ApiKeyPanel = {
  openFor: string | null;
  autoCreateFor: string | null;
};

export const closedApiKeyPanel: ApiKeyPanel = {
  openFor: null,
  autoCreateFor: null,
};

export const panelAfterCreate = (accountId: string): ApiKeyPanel => ({
  openFor: accountId,
  autoCreateFor: accountId,
});

export const panelAfterToggle = (
  accountId: string,
  panel: ApiKeyPanel,
): ApiKeyPanel => ({
  openFor: panel.openFor === accountId ? null : accountId,
  autoCreateFor: null,
});

export const panelAfterAutoCreate = (panel: ApiKeyPanel): ApiKeyPanel => ({
  ...panel,
  autoCreateFor: null,
});

export const buildMcpTestPrompt = (
  mailboxAddress?: string,
  scope?: "read_write" | "read",
): string => {
  const address = (mailboxAddress ?? "").trim();
  return scope === "read"
    ? address
      ? `Use the agentmail MCP tools to list my messages in ${address} and summarize the latest email.`
      : "Use the agentmail MCP tools to list my messages and summarize the latest email."
    : address
    ? `Use the agentmail MCP tools to send a quick test email to ${address} with subject "AgentMail test" and then list my messages to verify it arrived.`
    : 'Use the agentmail MCP tools to check my mailbox, send a quick test email to it with subject "AgentMail test", and then list my messages to verify it arrived.';
};
