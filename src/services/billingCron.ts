import { db } from "../db.ts";
import {
  customDomainGracePeriodMs,
  pruneStaleUnverifiedDomains,
} from "../handlers/domains.ts";
import { planDetails } from "../planData.ts";
import { withKeyedLock } from "../security.ts";
import { captureEvent } from "./posthog.ts";
import { deleteResendDomain, emailDomain, sendEmail } from "./resend.ts";

const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
const domainRenewalCost = planDetails.limits.customDomainMonthlyCostDollars;
const domainGraceDays = planDetails.limits.customDomainGraceDays;

type CronDomainRow = {
  readonly id: string;
  readonly name: string;
  readonly resendDomainId: string;
  readonly expiresAt?: number;
  readonly isFrozen?: boolean;
  readonly frozenAt?: number;
  readonly warningEmailSentAt?: number;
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
  if (!domain.isFrozen && !expiresAt) return balance;

  if (domain.isFrozen || (expiresAt !== undefined && expiresAt <= now)) {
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
      captureEvent(orgId, "domain_renewed", {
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
      captureEvent(orgId, "domain_frozen", {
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
      captureEvent(orgId, "domain_released", {
        domainId: domain.id,
        name: domain.name,
      });
    }
    return balance;
  }

  if (
    expiresAt !== undefined &&
    expiresAt - now <= threeDaysMs &&
    balance < domainRenewalCost
  ) {
    const lastWarning = domain.warningEmailSentAt ?? 0;
    if (now - lastWarning > threeDaysMs && billingEmail) {
      const daysLeft = Math.max(
        1,
        Math.ceil((expiresAt - now) / (24 * 60 * 60 * 1000)),
      );
      await sendEmail({
        from: `AgentMail <support@${emailDomain}>`,
        to: [billingEmail],
        subject:
          `[AgentMail] Custom domain ${domain.name} expires in ${daysLeft} day${
            daysLeft === 1 ? "" : "s"
          }`,
        text: `Hi there,

Your custom domain ${domain.name} ($${domainRenewalCost}/mo) is scheduled to expire in ${daysLeft} day${
          daysLeft === 1 ? "" : "s"
        }, and your balance is currently below $${domainRenewalCost}.00.

To avoid pausing sending and receiving on @${domain.name}, please top up your balance:
https://theagentmail.net/app

Thanks,
The AgentMail Team`,
      }).then(() =>
        db.transact([
          db.tx.domains[domain.id]!.update({ warningEmailSentAt: now }),
        ])
      ).catch((err) =>
        console.error("[billingCron] Failed to send domain warning email:", err)
      );
    }
  }
  return balance;
};

const runBillingRenewalCheck = async (nowOverride?: number): Promise<void> => {
  const now = nowOverride ?? Date.now();
  const { organizations } = await db.query({
    organizations: {
      accounts: {},
      domains: {},
      billingUser: {},
    },
  });

  for (const orgSummary of organizations) {
    if (orgSummary.admin) continue;

    await withKeyedLock(`org:${orgSummary.id}`, async () => {
      const { organizations: freshOrgs } = await db.query({
        organizations: {
          $: { where: { id: orgSummary.id } },
          accounts: {},
          domains: {},
          billingUser: {},
        },
      });
      const org = freshOrgs[0];
      if (!org || org.admin) return;

      let balance = org.balance ?? 0;
      const billingEmail = org.billingUser?.email;
      const accounts = org.accounts ?? [];
      const domains = (org.domains ?? []) as CronDomainRow[];

      for (const acc of accounts) {
        const expiresAt = acc.expiresAt ?? 0;

        if (acc.isFrozen || expiresAt <= now) {
          if (balance >= 1) {
            balance -= 1;
            const newExpiresAt = now + thirtyDaysMs;
            await db.transact([
              db.tx.organizations[org.id]!.update({ balance }),
              db.tx.accounts[acc.id]!.update({
                expiresAt: newExpiresAt,
                isFrozen: false,
                sendsThisMonth: 0,
                sendPeriodStart: now,
                warningEmailSentAt: 0,
              }),
            ]);
            captureEvent(org.id, "mailbox_renewed", {
              accountId: acc.id,
              remainingBalance: balance,
            });
          } else if (!acc.isFrozen) {
            await db.transact([
              db.tx.accounts[acc.id]!.update({ isFrozen: true }),
            ]);
            captureEvent(org.id, "mailbox_frozen", { accountId: acc.id });

            if (billingEmail) {
              await sendEmail({
                from: `AgentMail <support@${emailDomain}>`,
                to: [billingEmail],
                subject:
                  `[AgentMail] Mailbox ${acc.address} has expired and is paused`,
                text: `Hi there,

Your agent mailbox ${acc.address} has expired and has been paused because your account balance is $0.00.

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
        } else if (expiresAt - now <= threeDaysMs && balance < 1) {
          const lastWarning = acc.warningEmailSentAt ?? 0;
          if (now - lastWarning > threeDaysMs && billingEmail) {
            const daysLeft = Math.max(
              1,
              Math.ceil((expiresAt - now) / (24 * 60 * 60 * 1000)),
            );
            await sendEmail({
              from: `AgentMail <support@${emailDomain}>`,
              to: [billingEmail],
              subject:
                `[AgentMail] Mailbox ${acc.address} expires in ${daysLeft} days`,
              text: `Hi there,

Your agent mailbox ${acc.address} is scheduled to expire in ${daysLeft} day${
                daysLeft === 1 ? "" : "s"
              }, and your balance is currently $0.00.

To avoid any interruption to your agent, please top up your balance:
https://theagentmail.net/app

Thanks,
The AgentMail Team`,
            }).then(() =>
              db.transact([
                db.tx.accounts[acc.id]!.update({ warningEmailSentAt: now }),
              ])
            ).catch((err) =>
              console.error("[billingCron] Failed to send warning email:", err)
            );
          }
        }
      }

      for (const domain of domains) {
        balance = await processDomainBilling({
          orgId: org.id,
          domain,
          balance,
          billingEmail,
          now,
        });
      }
    });
  }
  await pruneStaleUnverifiedDomains(now).catch((err) =>
    console.error("[billingCron] Failed to prune stale domains:", err)
  );
};

export { runBillingRenewalCheck };
