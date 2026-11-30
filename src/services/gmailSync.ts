import { db } from "../db.ts";
import { deliverInboundToAccount } from "../handlers/inbound.ts";
import { withKeyedLock } from "../security.ts";
import { scanInboundEmail } from "./emailGuard.ts";
import {
  fetchGmailMessage,
  fetchGmailProfile,
  gmailProvider,
  isGmailTransportReady,
  listGmailHistory,
  parseGmailInboundMessage,
} from "./gmail.ts";

type GmailAccountRow = {
  readonly id: string;
  readonly address: string;
  readonly gmailHistoryId?: string;
  readonly isFrozen?: boolean;
  readonly expiresAt?: number;
  readonly webhooks?: readonly {
    readonly url: string;
    readonly secret: string;
    readonly active: boolean;
  }[];
  // deno-lint-ignore no-explicit-any
  readonly organization?: any;
};

type AccountSyncSummary = {
  readonly accountId: string;
  readonly address: string;
  readonly baselined: boolean;
  readonly ingested: number;
  readonly historyId: string;
};

const ingestGmailMessageId = async (
  account: GmailAccountRow,
  gmailMessageId: string,
): Promise<boolean> => {
  const rawMessage = await fetchGmailMessage(account.address, gmailMessageId);
  if (!rawMessage) return false;
  const email = parseGmailInboundMessage(rawMessage, account.address);
  if (!email) return false;
  const scanResult = await scanInboundEmail({
    from: email.from,
    to: email.to,
    subject: email.subject,
    text: typeof email.text === "string" ? email.text : "",
    html: typeof email.html === "string" ? email.html : "",
  });
  const outcome = await deliverInboundToAccount({
    account,
    email,
    scanResult,
    deduplicateByExternalId: true,
  });
  return outcome.delivered;
};

const saveHistoryCursor = (
  accountId: string,
  historyId: string,
): Promise<unknown> =>
  historyId
    ? db.transact([
      db.tx.accounts[accountId]!.update({ gmailHistoryId: historyId }),
    ])
    : Promise.resolve();

const syncGmailAccountLocked = async (
  account: GmailAccountRow,
): Promise<AccountSyncSummary> => {
  if (!account.gmailHistoryId) {
    const { historyId } = await fetchGmailProfile(account.address);
    await saveHistoryCursor(account.id, historyId);
    return {
      accountId: account.id,
      address: account.address,
      baselined: true,
      ingested: 0,
      historyId,
    };
  }

  const history = await listGmailHistory(
    account.address,
    account.gmailHistoryId,
  );
  if (history.expired) {
    const { historyId } = await fetchGmailProfile(account.address);
    await saveHistoryCursor(account.id, historyId);
    return {
      accountId: account.id,
      address: account.address,
      baselined: true,
      ingested: 0,
      historyId,
    };
  }

  const results = await Promise.all(
    history.messageIds.map((msgId) => ingestGmailMessageId(account, msgId)),
  );
  const ingested = results.filter(Boolean).length;
  const nextHistoryId = history.historyId || account.gmailHistoryId;
  if (nextHistoryId !== account.gmailHistoryId) {
    await saveHistoryCursor(account.id, nextHistoryId);
  }
  return {
    accountId: account.id,
    address: account.address,
    baselined: false,
    ingested,
    historyId: nextHistoryId,
  };
};

export const syncGmailAccount = (
  account: GmailAccountRow,
): Promise<AccountSyncSummary> =>
  withKeyedLock(
    `gmail-sync:${account.id}`,
    () => syncGmailAccountLocked(account),
  );

export const syncGmailInboxes = async (): Promise<
  readonly AccountSyncSummary[]
> => {
  if (!isGmailTransportReady()) return [];
  const { accounts } = await db.query({
    accounts: {
      $: { where: { provider: gmailProvider } },
      webhooks: {},
      organization: {
        billingUser: {},
        members: {},
      },
    },
  });
  const activeAccounts = (accounts ?? []).filter((a) => !a.isFrozen);
  const settled = await Promise.allSettled(
    activeAccounts.map((account) => syncGmailAccount(account)),
  );
  return settled.flatMap((result) => {
    if (result.status === "fulfilled") return [result.value];
    console.error("[gmailSync] Account sync failed:", result.reason);
    return [];
  });
};
