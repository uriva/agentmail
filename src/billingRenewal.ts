import { planDetails } from "./planData.ts";

export const dayMs = 24 * 60 * 60 * 1000;
export const renewalWarningWindowMs = 3 * dayMs;
export const upcomingRenewalBannerWindowMs = 7 * dayMs;
export const mailboxRenewalCost = planDetails.limits.mailboxMonthlyCostDollars;
export const domainRenewalCost =
  planDetails.limits.customDomainMonthlyCostDollars;

export type RenewableMailbox = {
  readonly id: string;
  readonly address: string;
  readonly expiresAt?: number;
  readonly isFrozen?: boolean;
  readonly warningEmailSentAt?: number;
};

export type RenewableDomain = {
  readonly id: string;
  readonly name: string;
  readonly expiresAt?: number;
  readonly isFrozen?: boolean;
  readonly warningEmailSentAt?: number;
};

export type UpcomingRenewalResource = {
  readonly kind: "mailbox" | "domain";
  readonly id: string;
  readonly label: string;
  readonly cost: number;
  readonly expiresAt: number;
  readonly daysLeft: number;
  readonly warningEmailSentAt: number;
};

export type RenewalShortfallSummary = {
  readonly resources: readonly UpcomingRenewalResource[];
  readonly mailboxCount: number;
  readonly domainCount: number;
  readonly totalDue: number;
  readonly balance: number;
  readonly shortfall: number;
  readonly soonestDaysLeft: number;
};

export const formatDollars = (amount: number): string =>
  `$${amount.toFixed(2)}`;

export const pluralize = (
  count: number,
  singular: string,
  plural: string,
): string => `${count} ${count === 1 ? singular : plural}`;

const daysUntil = (expiresAt: number, now: number): number =>
  Math.max(1, Math.ceil((expiresAt - now) / dayMs));

const isDueWithinWindow = (
  expiresAt: number | undefined,
  isFrozen: boolean | undefined,
  now: number,
  windowMs: number,
): expiresAt is number =>
  !isFrozen &&
  expiresAt !== undefined &&
  expiresAt > now &&
  expiresAt - now <= windowMs;

const toUpcomingMailbox = (
  now: number,
  windowMs: number,
) =>
(acc: RenewableMailbox): readonly UpcomingRenewalResource[] =>
  isDueWithinWindow(acc.expiresAt, acc.isFrozen, now, windowMs)
    ? [{
      kind: "mailbox",
      id: acc.id,
      label: acc.address,
      cost: mailboxRenewalCost,
      expiresAt: acc.expiresAt,
      daysLeft: daysUntil(acc.expiresAt, now),
      warningEmailSentAt: acc.warningEmailSentAt ?? 0,
    }]
    : [];

const toUpcomingDomain = (
  now: number,
  windowMs: number,
) =>
(domain: RenewableDomain): readonly UpcomingRenewalResource[] =>
  isDueWithinWindow(domain.expiresAt, domain.isFrozen, now, windowMs)
    ? [{
      kind: "domain",
      id: domain.id,
      label: domain.name,
      cost: domainRenewalCost,
      expiresAt: domain.expiresAt,
      daysLeft: daysUntil(domain.expiresAt, now),
      warningEmailSentAt: domain.warningEmailSentAt ?? 0,
    }]
    : [];

export const computeRenewalShortfall = ({
  balance,
  accounts,
  domains,
  now,
  windowMs,
}: {
  readonly balance: number;
  readonly accounts: readonly RenewableMailbox[];
  readonly domains: readonly RenewableDomain[];
  readonly now: number;
  readonly windowMs: number;
}): RenewalShortfallSummary | null => {
  const mailboxes = accounts.flatMap(toUpcomingMailbox(now, windowMs));
  const customDomains = domains.flatMap(toUpcomingDomain(now, windowMs));
  const resources = [...mailboxes, ...customDomains].toSorted(
    (a, b) => a.expiresAt - b.expiresAt || a.label.localeCompare(b.label),
  );
  const first = resources[0];
  if (!first) return null;

  const totalDue = resources.reduce((sum, item) => sum + item.cost, 0);
  if (balance >= totalDue) return null;

  return {
    resources,
    mailboxCount: mailboxes.length,
    domainCount: customDomains.length,
    totalDue,
    balance,
    shortfall: totalDue - balance,
    soonestDaysLeft: first.daysLeft,
  };
};

export const hasUnwarnedRenewal = (
  summary: RenewalShortfallSummary,
  now: number,
  cooldownMs: number,
): boolean =>
  summary.resources.some((resource) =>
    now - resource.warningEmailSentAt > cooldownMs
  );

export const formatRenewalBreakdown = ({
  mailboxCount,
  domainCount,
}: Pick<RenewalShortfallSummary, "mailboxCount" | "domainCount">): string =>
  [
    ...(mailboxCount > 0 ? [pluralize(mailboxCount, "mailbox", "mailboxes")] : []),
    ...(domainCount > 0
      ? [pluralize(domainCount, "custom domain", "custom domains")]
      : []),
  ].join(" + ");

const formatResourceLine = (resource: UpcomingRenewalResource): string =>
  `- ${resource.kind === "domain" ? "Custom domain" : "Mailbox"} ${resource.label} (${
    formatDollars(resource.cost)
  }/mo) — expires in ${pluralize(resource.daysLeft, "day", "days")}`;

const formatSubjectLabels = (
  resources: readonly UpcomingRenewalResource[],
): string =>
  resources.length <= 3
    ? resources.map((r) => r.label).join(", ")
    : `${resources.slice(0, 2).map((r) => r.label).join(", ")} +${
      resources.length - 2
    } more`;

export const buildLowBalanceWarningEmail = (
  summary: RenewalShortfallSummary,
): { readonly subject: string; readonly text: string } => {
  const dueText = formatDollars(summary.totalDue);
  const balanceText = formatDollars(summary.balance);
  const shortfallText = formatDollars(summary.shortfall);
  const soonestText = pluralize(summary.soonestDaysLeft, "day", "days");
  const [single] = summary.resources;

  const subject = summary.resources.length === 1 && single
    ? `[AgentMail] ${
      single.kind === "domain" ? "Custom domain" : "Mailbox"
    } ${single.label} expires in ${soonestText} (${dueText} due, ${balanceText} balance)`
    : `[AgentMail] Low balance: ${dueText} due in ${soonestText} (${balanceText} balance) — ${
      formatSubjectLabels(summary.resources)
    }`;

  const intro = summary.resources.length === 1
    ? `You have ${dueText} in upcoming renewals within the next ${soonestText}, and your current prepaid balance is ${balanceText} (short by ${shortfallText}):`
    : `You have ${summary.resources.length} upcoming renewals totaling ${dueText} due within the next 3 days (earliest in ${soonestText}), and your current prepaid balance is ${balanceText} (short by ${shortfallText}):`;

  const text = `Hi there,

${intro}

${summary.resources.map(formatResourceLine).join("\n")}

When a renewal cannot be covered by your balance, sending and receiving on that resource are paused until you top up.

Top up your balance ($5 covers 5 mailbox- or domain-months, never expires):
https://theagentmail.net/app

Thanks,
The AgentMail Team`;

  return { subject, text };
};
