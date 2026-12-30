import {
  buildLowBalanceWarningEmail,
  computeRenewalShortfall,
  dayMs,
  domainRenewalCost,
  hasUnwarnedRenewal,
  mailboxRenewalCost,
  type RenewableDomain,
  type RenewableMailbox,
  renewalWarningWindowMs,
} from "../billingRenewal.ts";
import { db } from "../db.ts";
import {
  customDomainGracePeriodMs,
  pruneStaleUnverifiedDomains,
} from "../handlers/domains.ts";
import { planDetails } from "../planData.ts";
import { withKeyedLock } from "../security.ts";
import { captureOrgEvent } from "./posthog.ts";
import { deleteResendDomain, emailDomain, sendEmail } from "./resend.ts";

const thirtyDaysMs = 30 * dayMs;
const domainGraceDays = planDetails.limits.customDomainGraceDays;

type CronDomainRow = RenewableDomain & {
  readonly resendDomainId: string;
  readonly frozenAt?: number;
};

const processAccountBilling = async ({
  orgId,
  account,
  balance,
  billingEmail,
  now,
}: {
  readonly orgId: string;
  readonly account: RenewableMailbox;
  readonly balance: number;
  readonly billingEmail?: string;
  readonly now: number;
}): Promise<number> => {
  const expiresAt = account.expiresAt ?? 0;
  if (!account.isFrozen && expiresAt > now) return balance;

  if (balance >= mailboxRenewalCost) {
    const nextBalance = balance - mailboxRenewalCost;
    await db.transact([
      db.tx.organizations[orgId]!.update({ balance: nextBalance }),
      db.tx.accounts[account.id]!.update({
        expiresAt: now + thirtyDaysMs,
        isFrozen: false,
        sendsThisMonth: 0,
        sendPeriodStart: now,
        warningEmailSentAt: 0,
      }),
    ]);
    captureOrgEvent(orgId, "mailbox_renewed", {
      accountId: account.id,
      remainingBalance: nextBalance,
    });
    return nextBalance;
  }

  if (!account.isFrozen) {
    await db.transact([
      db.tx.accounts[account.id]!.update({ isFrozen: true }),
    ]);
    captureOrgEvent(orgId, "mailbox_frozen", { accountId: account.id });

    if (billingEmail) {
      await sendEmail({
        from: `AgentMail <support@${emailDomain}>`,
        to: [billingEmail],
        subject:
          `[AgentMail] Mailbox ${account.address} has expired and is paused`,
        text: `Hi there,

Your agent mailbox ${account.address} has expired and has been paused because your account balance is $0.00.

Both outbound sending and inbound delivery are paused while your mailbox is expired/frozen until you top up your balance.

To reactivate your mailbox, top up your balance ($5 covers 5 mailbox-months):
https://theagentmail.net/app

Thanks,
The AgentMail Team`,
      }).catch((err) =>
        console.error("[billingCron] Failed to send frozen email:", err)
      );
    }
  }
  return balance;
};

const processDomainBilling = async ({
  orgId,
  domain,
  balance,
  billingEmail,
  now,
}: {
  readonly orgId: string;
  readonly domain: CronDomainRow;
  readonly balance: number;
  readonly billingEmail?: string;
  readonly now: number;
}): Promise<number> => {
  const expiresAt = domain.expiresAt;
  if (!domain.isFrozen && (!expiresAt || expiresAt > now)) return balance;

  if (balance >= domainRenewalCost) {
    const nextBalance = balance - domainRenewalCost;
    await db.transact([
      db.tx.organizations[orgId]!.update({ balance: nextBalance }),
      db.tx.domains[domain.id]!.update({
        expiresAt: now + thirtyDaysMs,
        isFrozen: false,
        frozenAt: 0,
        warningEmailSentAt: 0,
      }),
    ]);
    captureOrgEvent(orgId, "domain_renewed", {
      domainId: domain.id,
      name: domain.name,
      remainingBalance: nextBalance,
    });
    return nextBalance;
  }

  if (!domain.isFrozen) {
    await db.transact([
      db.tx.domains[domain.id]!.update({ isFrozen: true, frozenAt: now }),
    ]);
    captureOrgEvent(orgId, "domain_frozen", {
      domainId: domain.id,
      name: domain.name,
    });
    if (billingEmail) {
      await sendEmail({
        from: `AgentMail <support@${emailDomain}>`,
        to: [billingEmail],
        subject:
          `[AgentMail] Custom domain ${domain.name} has expired and is paused`,
        text: `Hi there,

Your custom domain ${domain.name} ($${domainRenewalCost}/mo) has expired and is paused because your balance is below $${domainRenewalCost}.00.

Sending and receiving on @${domain.name} are paused until you top up your balance. You have ${domainGraceDays} days to top up without re-verifying DNS — after ${domainGraceDays} days, the domain slot will be released automatically.

Top up your balance:
https://theagentmail.net/app

Thanks,
The AgentMail Team`,
      }).catch((err) =>
        console.error("[billingCron] Failed to send domain frozen email:", err)
      );
    }
    return balance;
  }

  if (
    domain.frozenAt &&
    now - domain.frozenAt >= customDomainGracePeriodMs
  ) {
    await deleteResendDomain(domain.resendDomainId).catch((err) =>
      console.error("[billingCron] Failed to release Resend domain:", err)
    );
    await db.transact([db.tx.domains[domain.id]!.delete()]);
    captureOrgEvent(orgId, "domain_released", {
      domainId: domain.id,
      name: domain.name,
    });
  }
  return balance;
};

const sendConsolidatedRenewalWarning = async ({
  balance,
  accounts,
  domains,
  billingEmail,
  now,
}: {
  readonly balance: number;
  readonly accounts: readonly RenewableMailbox[];
  readonly domains: readonly RenewableDomain[];
  readonly billingEmail?: string;
  readonly now: number;
}): Promise<void> => {
  if (!billingEmail) return;
  const summary = computeRenewalShortfall({
    balance,
    accounts,
    domains,
    now,
    windowMs: renewalWarningWindowMs,
  });
  if (!summary || !hasUnwarnedRenewal(summary, now, renewalWarningWindowMs)) {
    return;
  }

  const { subject, text } = buildLowBalanceWarningEmail(summary);
  await sendEmail({
    from: `AgentMail <support@${emailDomain}>`,
    to: [billingEmail],
    subject,
    text,
  }).then(() =>
    db.transact(
      summary.resources.map((resource) =>
        resource.kind === "domain"
          ? db.tx.domains[resource.id]!.update({ warningEmailSentAt: now })
          : db.tx.accounts[resource.id]!.update({ warningEmailSentAt: now })
      ),
    )
  ).catch((err) =>
    console.error("[billingCron] Failed to send renewal warning email:", err)
  );
};

const processOrgBilling = (orgId: string, now: number): Promise<void> =>
  withKeyedLock(`org:${orgId}`, async () => {
    const { organizations: freshOrgs } = await db.query({
      organizations: {
        $: { where: { id: orgId } },
        accounts: {},
        domains: {},
        billingUser: {},
      },
    });
    const org = freshOrgs[0];
    if (!org || org.admin) return;

    const billingEmail = org.billingUser?.email;
    const accounts = org.accounts ?? [];
    const domains = org.domains ?? [];

    const balanceAfterAccounts = await accounts.reduce(
      (balancePromise, account) =>
        balancePromise.then((balance) =>
          processAccountBilling({
            orgId: org.id,
            account,
            balance,
            billingEmail,
            now,
          })
        ),
      Promise.resolve(org.balance ?? 0),
    );

    const remainingBalance = await domains.reduce(
      (balancePromise, domain) =>
        balancePromise.then((balance) =>
          processDomainBilling({
            orgId: org.id,
            domain,
            balance,
            billingEmail,
            now,
          })
        ),
      Promise.resolve(balanceAfterAccounts),
    );

    await sendConsolidatedRenewalWarning({
      balance: remainingBalance,
      accounts,
      domains,
      billingEmail,
      now,
    });
  });

const runBillingRenewalCheck = async (nowOverride?: number): Promise<void> => {
  const now = nowOverride ?? Date.now();
  const { organizations } = await db.query({
    organizations: {
      accounts: {},
      domains: {},
      billingUser: {},
    },
  });

  await organizations
    .filter((orgSummary) => !orgSummary.admin)
    .reduce(
      (chain, orgSummary) =>
        chain.then(() => processOrgBilling(orgSummary.id, now)),
      Promise.resolve(),
    );

  await pruneStaleUnverifiedDomains(now).catch((err) =>
    console.error("[billingCron] Failed to prune stale domains:", err)
  );
};

export { runBillingRenewalCheck };
