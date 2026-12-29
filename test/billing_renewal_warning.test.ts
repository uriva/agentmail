import { assert, assertEquals } from "@std/assert";
import {
  buildLowBalanceWarningEmail,
  computeRenewalShortfall,
  dayMs,
  formatRenewalBreakdown,
  hasUnwarnedRenewal,
  renewalWarningWindowMs,
  upcomingRenewalBannerWindowMs,
} from "../src/billingRenewal.ts";
import { db, id } from "../src/db.ts";
import { runBillingRenewalCheck } from "../src/services/billingCron.ts";
import {
  type SendEmailParams,
  setResendEmailTransportForTests,
} from "../src/services/resend.ts";

Deno.env.set("DENO_ENV", "test");

const seedOrgFixture = async ({
  balance,
  accounts,
  domains,
  now,
}: {
  readonly balance: number;
  readonly accounts: readonly {
    readonly address: string;
    readonly expiresAt: number;
    readonly isFrozen?: boolean;
    readonly warningEmailSentAt?: number;
  }[];
  readonly domains: readonly {
    readonly name: string;
    readonly expiresAt: number;
    readonly isFrozen?: boolean;
    readonly warningEmailSentAt?: number;
  }[];
  readonly now: number;
}) => {
  const userId = id();
  const orgId = id();
  const billingEmail = `billing-${userId}@example.com`;
  const accountIds = accounts.map(() => id());
  const domainIds = domains.map(() => id());

  await db.transact([
    db.tx.$users[userId]!.update({
      email: billingEmail,
      phoneVerified: true,
    }),
    db.tx.organizations[orgId]!.update({
      name: `Synthetic Org ${orgId.slice(0, 8)}`,
      createdAt: now - 30 * dayMs,
      balance,
      trialUsed: true,
      admin: false,
      processedCheckoutSessions: [`cs_test_${orgId.slice(0, 8)}`],
    }),
    db.tx.organizations[orgId]!.link({
      billingUser: userId,
      members: userId,
    }),
    ...accounts.flatMap((acc, idx) => {
      const accountId = accountIds[idx]!;
      return [
        db.tx.accounts[accountId]!.update({
          address: acc.address,
          createdAt: now - 28 * dayMs,
          expiresAt: acc.expiresAt,
          isFrozen: acc.isFrozen ?? false,
          warningEmailSentAt: acc.warningEmailSentAt ?? 0,
        }),
        db.tx.accounts[accountId]!.link({ organization: orgId }),
      ];
    }),
    ...domains.flatMap((dom, idx) => {
      const domainId = domainIds[idx]!;
      return [
        db.tx.domains[domainId]!.update({
          name: dom.name,
          resendDomainId: `re_dom_synth_${domainId}`,
          status: "verified",
          createdAt: now - 28 * dayMs,
          expiresAt: dom.expiresAt,
          isFrozen: dom.isFrozen ?? false,
          warningEmailSentAt: dom.warningEmailSentAt ?? 0,
        }),
        db.tx.domains[domainId]!.link({ organization: orgId }),
      ];
    }),
  ]);

  const cleanup = () =>
    db.transact([
      ...accountIds.map((accountId) => db.tx.accounts[accountId]!.delete()),
      ...domainIds.map((domainId) => db.tx.domains[domainId]!.delete()),
      db.tx.organizations[orgId]!.delete(),
      db.tx.$users[userId]!.delete(),
    ]);

  return { userId, orgId, billingEmail, accountIds, domainIds, cleanup };
};

Deno.test("multi-resource low-balance renewal warning cron", async (t) => {
  await t.step(
    "$1 balance with 1 custom domain + 1 mailbox expiring within 3 days sends consolidated warning referencing $2 due vs $1 balance",
    async () => {
      const now = Date.UTC(2026, 5, 15, 12, 0, 0);
      const mailboxAddress = `agent-${id().slice(0, 8)}@theagentmail.net`;
      const domainName = `mail-${id().slice(0, 8)}.example.org`;
      const fixture = await seedOrgFixture({
        balance: 1,
        now,
        accounts: [{ address: mailboxAddress, expiresAt: now + 2 * dayMs }],
        domains: [{ name: domainName, expiresAt: now + 2 * dayMs }],
      });

      const sent: SendEmailParams[] = [];
      setResendEmailTransportForTests((params) => {
        sent.push(params);
        return Promise.resolve({ id: `mock-${sent.length}` });
      });

      try {
        await runBillingRenewalCheck(now);

        const orgEmails = sent.filter((m) =>
          m.to.includes(fixture.billingEmail)
        );
        assertEquals(orgEmails.length, 1);
        const warning = orgEmails[0]!;
        assert(warning.subject.includes("$2.00"));
        assert(warning.subject.includes("$1.00"));
        assert(warning.subject.includes(mailboxAddress));
        assert(warning.subject.includes(domainName));
        assert(warning.text?.includes("$2.00"));
        assert(warning.text?.includes("$1.00"));
        assert(warning.text?.includes(mailboxAddress));
        assert(warning.text?.includes(domainName));

        const { accounts, domains } = await db.query({
          accounts: { $: { where: { id: fixture.accountIds[0]! } } },
          domains: { $: { where: { id: fixture.domainIds[0]! } } },
        });
        assertEquals(accounts[0]?.warningEmailSentAt, now);
        assertEquals(domains[0]?.warningEmailSentAt, now);
      } finally {
        setResendEmailTransportForTests(null);
        await fixture.cleanup();
      }
    },
  );

  await t.step(
    "$2 balance with 1 custom domain + 1 mailbox expiring within 3 days does NOT send warning",
    async () => {
      const now = Date.UTC(2026, 5, 15, 12, 0, 0);
      const fixture = await seedOrgFixture({
        balance: 2,
        now,
        accounts: [
          {
            address: `covered-${id().slice(0, 8)}@theagentmail.net`,
            expiresAt: now + 2 * dayMs,
          },
        ],
        domains: [
          {
            name: `covered-${id().slice(0, 8)}.example.org`,
            expiresAt: now + 2 * dayMs,
          },
        ],
      });

      const sent: SendEmailParams[] = [];
      setResendEmailTransportForTests((params) => {
        sent.push(params);
        return Promise.resolve({ id: `mock-${sent.length}` });
      });

      try {
        await runBillingRenewalCheck(now);

        const orgEmails = sent.filter((m) =>
          m.to.includes(fixture.billingEmail)
        );
        assertEquals(orgEmails.length, 0);

        const { accounts, domains } = await db.query({
          accounts: { $: { where: { id: fixture.accountIds[0]! } } },
          domains: { $: { where: { id: fixture.domainIds[0]! } } },
        });
        assertEquals(accounts[0]?.warningEmailSentAt, 0);
        assertEquals(domains[0]?.warningEmailSentAt, 0);
      } finally {
        setResendEmailTransportForTests(null);
        await fixture.cleanup();
      }
    },
  );

  await t.step(
    "$1 balance with 2 mailboxes expiring within 3 days sends consolidated warning referencing $2 due vs $1 balance",
    async () => {
      const now = Date.UTC(2026, 5, 15, 12, 0, 0);
      const boxA = `box-a-${id().slice(0, 8)}@theagentmail.net`;
      const boxB = `box-b-${id().slice(0, 8)}@theagentmail.net`;
      const fixture = await seedOrgFixture({
        balance: 1,
        now,
        accounts: [
          { address: boxA, expiresAt: now + 2 * dayMs },
          { address: boxB, expiresAt: now + 3 * dayMs },
        ],
        domains: [],
      });

      const sent: SendEmailParams[] = [];
      setResendEmailTransportForTests((params) => {
        sent.push(params);
        return Promise.resolve({ id: `mock-${sent.length}` });
      });

      try {
        await runBillingRenewalCheck(now);

        const orgEmails = sent.filter((m) =>
          m.to.includes(fixture.billingEmail)
        );
        assertEquals(orgEmails.length, 1);
        const warning = orgEmails[0]!;
        assert(warning.subject.includes("$2.00"));
        assert(warning.subject.includes("$1.00"));
        assert(warning.text?.includes(boxA));
        assert(warning.text?.includes(boxB));
      } finally {
        setResendEmailTransportForTests(null);
        await fixture.cleanup();
      }
    },
  );

  await t.step(
    "deduplication suppresses repeat warnings within the 3-day cooldown window",
    async () => {
      const now = Date.UTC(2026, 5, 15, 12, 0, 0);
      const fixture = await seedOrgFixture({
        balance: 1,
        now,
        accounts: [
          {
            address: `dedup-${id().slice(0, 8)}@theagentmail.net`,
            expiresAt: now + 2 * dayMs,
          },
        ],
        domains: [
          {
            name: `dedup-${id().slice(0, 8)}.example.org`,
            expiresAt: now + 2 * dayMs,
          },
        ],
      });

      const sent: SendEmailParams[] = [];
      setResendEmailTransportForTests((params) => {
        sent.push(params);
        return Promise.resolve({ id: `mock-${sent.length}` });
      });

      try {
        await runBillingRenewalCheck(now);
        await runBillingRenewalCheck(now + 60 * 60 * 1000);
        await runBillingRenewalCheck(now + dayMs);

        const orgEmails = sent.filter((m) =>
          m.to.includes(fixture.billingEmail)
        );
        assertEquals(orgEmails.length, 1);
      } finally {
        setResendEmailTransportForTests(null);
        await fixture.cleanup();
      }
    },
  );

  await t.step(
    "uses post-renewal remaining balance when an immediate renewal depletes funds before upcoming renewals",
    async () => {
      const now = Date.UTC(2026, 5, 15, 12, 0, 0);
      const expiredBox = `expired-${id().slice(0, 8)}@theagentmail.net`;
      const upcomingBox = `upcoming-${id().slice(0, 8)}@theagentmail.net`;
      const upcomingDomain = `upcoming-${id().slice(0, 8)}.example.org`;
      const fixture = await seedOrgFixture({
        balance: 2,
        now,
        accounts: [
          { address: expiredBox, expiresAt: now - 1000 },
          { address: upcomingBox, expiresAt: now + 2 * dayMs },
        ],
        domains: [{ name: upcomingDomain, expiresAt: now + 2 * dayMs }],
      });

      const sent: SendEmailParams[] = [];
      setResendEmailTransportForTests((params) => {
        sent.push(params);
        return Promise.resolve({ id: `mock-${sent.length}` });
      });

      try {
        await runBillingRenewalCheck(now);

        const { organizations } = await db.query({
          organizations: { $: { where: { id: fixture.orgId } } },
        });
        assertEquals(organizations[0]?.balance, 1);

        const orgEmails = sent.filter((m) =>
          m.to.includes(fixture.billingEmail)
        );
        assertEquals(orgEmails.length, 1);
        const warning = orgEmails[0]!;
        assert(warning.subject.includes("$2.00"));
        assert(warning.subject.includes("$1.00"));
        assert(warning.text?.includes(upcomingBox));
        assert(warning.text?.includes(upcomingDomain));
        assertEquals(warning.text?.includes(expiredBox), false);
      } finally {
        setResendEmailTransportForTests(null);
        await fixture.cleanup();
      }
    },
  );
});

Deno.test("computeRenewalShortfall helper calculates upcoming shortfall for 7-day UI banner and 3-day cron", () => {
  const now = Date.UTC(2026, 5, 15, 12, 0, 0);
  const accounts = [
    {
      id: "acc_active_soon",
      address: "alpha@theagentmail.net",
      expiresAt: now + 2 * dayMs,
      isFrozen: false,
      warningEmailSentAt: 0,
    },
    {
      id: "acc_active_5d",
      address: "beta@theagentmail.net",
      expiresAt: now + 5 * dayMs,
      isFrozen: false,
      warningEmailSentAt: 0,
    },
    {
      id: "acc_frozen",
      address: "frozen@theagentmail.net",
      expiresAt: now + dayMs,
      isFrozen: true,
      warningEmailSentAt: 0,
    },
    {
      id: "acc_far",
      address: "later@theagentmail.net",
      expiresAt: now + 20 * dayMs,
      isFrozen: false,
      warningEmailSentAt: 0,
    },
  ];
  const domains = [
    {
      id: "dom_active_6d",
      name: "agents.example.org",
      expiresAt: now + 6 * dayMs,
      isFrozen: false,
      warningEmailSentAt: 0,
    },
    {
      id: "dom_frozen",
      name: "paused.example.org",
      expiresAt: now + dayMs,
      isFrozen: true,
      warningEmailSentAt: 0,
    },
  ];

  // 7-day UI banner: 2 active mailboxes + 1 active domain = $3 due vs $2 balance -> $1 shortfall
  const uiSummary = computeRenewalShortfall({
    balance: 2,
    accounts,
    domains,
    now,
    windowMs: upcomingRenewalBannerWindowMs,
  });
  assert(uiSummary !== null);
  assertEquals(uiSummary.totalDue, 3);
  assertEquals(uiSummary.balance, 2);
  assertEquals(uiSummary.shortfall, 1);
  assertEquals(uiSummary.mailboxCount, 2);
  assertEquals(uiSummary.domainCount, 1);
  assertEquals(uiSummary.soonestDaysLeft, 2);
  assertEquals(
    formatRenewalBreakdown(uiSummary),
    "2 mailboxes + 1 custom domain",
  );

  // Covered by balance ($3 >= $3) -> no UI shortfall
  assertEquals(
    computeRenewalShortfall({
      balance: 3,
      accounts,
      domains,
      now,
      windowMs: upcomingRenewalBannerWindowMs,
    }),
    null,
  );

  // 3-day cron window: only acc_active_soon ($1) is due -> $1 balance covers it
  assertEquals(
    computeRenewalShortfall({
      balance: 1,
      accounts,
      domains,
      now,
      windowMs: renewalWarningWindowMs,
    }),
    null,
  );

  // Cooldown helper returns false once every due resource has been warned recently
  const alreadyWarned = computeRenewalShortfall({
    balance: 1,
    accounts: accounts.map((a) => ({ ...a, warningEmailSentAt: now - dayMs })),
    domains: domains.map((d) => ({ ...d, warningEmailSentAt: now - dayMs })),
    now,
    windowMs: upcomingRenewalBannerWindowMs,
  });
  assert(alreadyWarned !== null);
  assertEquals(
    hasUnwarnedRenewal(alreadyWarned, now, renewalWarningWindowMs),
    false,
  );

  // Email builder includes $3.00 due vs $2.00 balance and resource breakdown
  const email = buildLowBalanceWarningEmail(uiSummary);
  assert(email.subject.includes("$3.00"));
  assert(email.subject.includes("$2.00"));
  assert(email.text.includes("alpha@theagentmail.net"));
  assert(email.text.includes("beta@theagentmail.net"));
  assert(email.text.includes("agents.example.org"));
  assertEquals(email.text.includes("frozen@theagentmail.net"), false);
});
