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
