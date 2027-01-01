import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const trackCta = captureCtaClick(
  "guide_cta_clicked",
  "/guides/playwright-email-testing",
);

const helperSnippet = `// tests/helpers/agentmail.ts
const API_BASE = "https://api.theagentmail.net";

export type AgentMailSummary = {
  id: string;
  from: string;
  to: string[];
  subject: string;
  direction: "inbound" | "outbound";
  status: string;
  timestamp: number;
};

export type AgentMailMessage = AgentMailSummary & {
  bodyText: string | null;
  bodyHtml: string | null;
  attachments: Array<{
    id: string;
    filename: string;
    contentType: string;
    size: number;
  }>;
};

export const waitForEmail = async (opts: {
  apiKey: string;
  sinceMs: number;
  subject?: RegExp;
  from?: RegExp;
  timeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<AgentMailMessage> => {
  const headers = { Authorization: \`Bearer \${opts.apiKey}\` };
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  const interval = opts.pollIntervalMs ?? 1_500;

  while (Date.now() < deadline) {
    const listRes = await fetch(\`\${API_BASE}/v1/messages\`, { headers });
    if (!listRes.ok) {
      throw new Error(\`AgentMail list failed: \${listRes.status}\`);
    }
    const { data } = (await listRes.json()) as { data: AgentMailSummary[] };

    if (
      data.some(
        (m) =>
          m.direction === "inbound" &&
          m.status === "blocked" &&
          m.timestamp >= opts.sinceMs &&
          (!opts.from || opts.from.test(m.from)),
      )
    ) {
      throw new Error(
        "Trial mailbox blocked OTP/verification email — unlock immediately with a $5 prepaid deposit (no subscription) at https://theagentmail.net/app?intent=paid",
      );
    }

    const match = data.find(
      (m) =>
        m.direction === "inbound" &&
        m.status === "received" &&
        m.timestamp >= opts.sinceMs &&
        (!opts.subject || opts.subject.test(m.subject)) &&
        (!opts.from || opts.from.test(m.from)),
    );

    if (match) {
      const detailRes = await fetch(\`\${API_BASE}/v1/messages/\${match.id}\`, {
        headers,
      });
      if (!detailRes.ok) {
        throw new Error(\`AgentMail fetch failed: \${detailRes.status}\`);
      }
      return ((await detailRes.json()) as { data: AgentMailMessage }).data;
    }

    await new Promise((resolve) => setTimeout(resolve, interval));
  }

  throw new Error(
    \`Timed out waiting for email matching \${opts.subject ?? "any subject"}\`,
  );
};

export const extractOtp = (msg: AgentMailMessage): string => {
  const text = msg.bodyText ?? msg.bodyHtml?.replace(/<[^>]+>/g, " ") ?? "";
  const code = text.match(/\\b(\\d{6})\\b/)?.[1];
  if (!code) throw new Error(\`No 6-digit OTP found in "\${msg.subject}"\`);
  return code;
};

export const extractMagicLink = (
  msg: AgentMailMessage,
  urlPattern: RegExp,
): string => {
  const htmlHref = msg.bodyHtml?.match(/href=["']([^"']+)["']/gi)
    ?.map((attr) => attr.replace(/^href=["']|["']$/gi, "").replace(/&amp;/g, "&"))
    .find((url) => urlPattern.test(url));
  if (htmlHref) return htmlHref;

  const textLink = msg.bodyText?.match(urlPattern)?.[0];
  if (textLink) return textLink;

  throw new Error(\`No matching link found in "\${msg.subject}"\`);
};`;

const fixtureSnippet = `// tests/fixtures/inbox.ts
import { test as base } from "@playwright/test";
import {
  extractMagicLink,
  extractOtp,
  waitForEmail,
  type AgentMailMessage,
} from "../helpers/agentmail";

type InboxFixture = {
  address: string;
  waitForEmail: (opts: {
    sinceMs: number;
    subject?: RegExp;
    from?: RegExp;
    timeoutMs?: number;
  }) => Promise<AgentMailMessage>;
  extractOtp: typeof extractOtp;
  extractMagicLink: typeof extractMagicLink;
};

export const test = base.extend<{ inbox: InboxFixture }>({
  inbox: async ({}, use) => {
    const apiKey = process.env.AGENTMAIL_READ_KEY;
    const address = process.env.AGENTMAIL_INBOX;
    if (!apiKey || !address) {
      throw new Error("Set AGENTMAIL_READ_KEY and AGENTMAIL_INBOX in env");
    }

    await use({
      address,
      waitForEmail: (opts) => waitForEmail({ apiKey, ...opts }),
      extractOtp,
      extractMagicLink,
    });
  },
});

export { expect } from "@playwright/test";`;

const specSnippet = `// tests/auth.spec.ts
import { expect, test } from "./fixtures/inbox";

test("signup delivers 6-digit OTP code", async ({ page, inbox }) => {
  const startedAt = Date.now();
  await page.goto("https://staging.yourapp.com/signup");
  await page.fill('input[type="email"]', inbox.address);
  await page.click('button[type="submit"]');

  const msg = await inbox.waitForEmail({
    sinceMs: startedAt,
    subject: /verify your email|verification code/i,
  });
  const otp = inbox.extractOtp(msg);

  await page.fill('input[name="code"]', otp);
  await page.click('button[type="submit"]');
  await expect(page.getByText("Account verified")).toBeVisible();
});

test("magic link logs the user in from bodyHtml or bodyText", async ({
  page,
  inbox,
}) => {
  const startedAt = Date.now();
  await page.goto("https://staging.yourapp.com/login");
  await page.fill('input[type="email"]', inbox.address);
  await page.click('button:has-text("Email me a sign-in link")');

  const msg = await inbox.waitForEmail({
    sinceMs: startedAt,
    subject: /sign in|magic link/i,
  });
  const magicLink = inbox.extractMagicLink(
    msg,
    /https:\\/\\/staging\\.yourapp\\.com\\/auth\\/callback\\?[^\\s"']+/,
  );

  await page.goto(magicLink);
  await expect(page).toHaveURL(/\\/dashboard/);
});`;

const githubActionsSnippet = `# .github/workflows/e2e.yml
name: Playwright E2E (Email & OTP)
on: [push, pull_request]

jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Run Playwright email tests
        env:
          # Account-scoped key created with scope: "read" (am_...)
          # Server enforces 403 on sends/writes so CI can only read mail
          AGENTMAIL_READ_KEY: \${{ secrets.AGENTMAIL_READ_KEY }}
          AGENTMAIL_INBOX: qa-playwright@theagentmail.net
        run: npx playwright test`;

const comparisonRows = [
  [
    "Monthly price",
    "$1/mo flat prepaid ($5 min, never expires)",
    "$20–$50+/mo recurring subscription",
    "$20–$199/mo recurring subscription",
  ],
  [
    "3 QA inboxes / year",
    "$36/yr (paid from balance)",
    "$240–$600+/yr",
    "$240–$2,388/yr",
  ],
  [
    "Addresses & domains",
    "Real @theagentmail.net + $1/mo custom domains (up to 5/org)",
    "QA test servers + custom domains on higher plans",
    "Test inboxes + custom domains on paid plans",
  ],
  [
    "Playwright dependency",
    "Zero SDK required (native fetch)",
    "Official mailosaur npm client",
    "Official mailslurp-client npm package",
  ],
  [
    "Read-only CI key",
    'Server-side scope: "read" (403 on writes)',
    "Server-level API keys",
    "Account/inbox API keys",
  ],
  [
    "License & offline CI",
    "100% MIT open source + deno task dev:mock",
    "Closed-source SaaS",
    "Closed-source SaaS",
  ],
] as const;

const faqs = [
  {
    q: "Do signup OTP and magic-link emails work on the free trial?",
    a: "Free 30-day trial mailboxes include normal inbound/outbound email and webhooks, but block inbound signup, OTP, and activation emails to prevent burner abuse on @theagentmail.net. Adding the $5 minimum prepaid deposit (card or USDC — gives 5 mailbox-months at $1/mo, never expires, and skips SMS verification) unlocks all OTP, magic link, invitation, and password reset emails immediately.",
  },
  {
    q: "Which fields hold the email body in GET /v1/messages/:id?",
    a: "GET /v1/messages returns message summaries (id, from, to, subject, direction, status, timestamp). Fetching GET /v1/messages/:messageId returns the full message with bodyText (plain text) and bodyHtml (HTML) plus attachment metadata.",
  },
  {
    q: "Can I prevent my GitHub Actions runner from sending outbound email?",
    a: 'Yes. Create an account-scoped API key (am_...) with scope: "read" in the dashboard or via POST /v1/accounts/:accountId/api-keys. AgentMail enforces read-only server-side and returns 403 FORBIDDEN on POST /v1/messages and webhook mutations.',
  },
  {
    q: "How do I isolate parallel Playwright workers so tests don't collide?",
    a: "Either filter by subject/timestamp per test (passing startedAt = Date.now() before triggering the email), or provision one $1/mo inbox per Playwright worker/environment (e.g. qa-worker-1@theagentmail.net, qa-worker-2@theagentmail.net) — 4 dedicated worker inboxes cost $4/mo total.",
  },
] as const;

const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
};

export const GuidePlaywright = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-3xl mx-auto py-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
        Playwright Email Testing Guide
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
        Playwright email, OTP, and magic-link testing for{" "}
        {planDetails.rental.priceDisplay}/mo.
      </h1>
      <p class="text-slate-400 text-lg leading-relaxed mb-6">
        Test real signup OTPs, magic links, and password resets in Playwright
        using native <code class="text-slate-200">fetch</code> and a reusable
        fixture — no vendor SDK, no $20–$199/mo Mailosaur or MailSlurp
        subscription, and no fragile Gmail IMAP hacks.
      </p>

      <div class="flex flex-wrap items-center gap-3 mb-8">
        <a
          href={paidCtaHref}
          onClick={() =>
            trackCta("Start with $5 prepaid (unlocks OTP) →", "hero", "paid")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Start with {planDetails.topup.priceDisplay} prepaid (unlocks OTP) →
        </a>
        <a
          href={ctaHref}
          onClick={() => trackCta("Try free first", "hero", "free")}
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Try free first
        </a>
        <a
          href="/pricing"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          See {planDetails.rental.priceDisplay}/mo pricing
        </a>
        <a
          href="/docs"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          API docs
        </a>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-8 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">
          Upfront note on OTP &amp; verification emails:
        </strong>{" "}
        Free {planDetails.limits.trialDays}-day trial mailboxes work for normal
        email and webhooks, but block inbound signup/OTP verification emails to
        keep <code class="text-slate-200">@theagentmail.net</code> clean from
        burner abuse. Receiving verification, OTP, and magic-link emails unlocks
        immediately with the{" "}
        <strong class="text-white">
          {planDetails.topup.priceDisplay} prepaid deposit
        </strong>{" "}
        (gives 5 mailbox-months at {planDetails.rental.priceDisplay}/mo, never
        expires, card or USDC, and skips SMS verification).
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          1. Add a typed <code class="text-blue-300">waitForEmail()</code>{" "}
          helper + OTP &amp; link parsers
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Account-scoped keys (<code class="text-slate-200">am_...</code>) use
          shortcut paths (<code class="text-slate-200">GET /v1/messages</code>{" "}
          and <code class="text-slate-200">GET /v1/messages/:id</code>, which
          returns <code class="text-slate-200">bodyText</code> and{" "}
          <code class="text-slate-200">bodyHtml</code>). Checking{" "}
          <code class="text-slate-200">bodyHtml</code> first for magic links
          handles HTML-only transactional templates cleanly:
        </p>
        <CodeBlock lang="typescript" code={helperSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          2. Create a reusable Playwright fixture
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Wrap the helper in{" "}
          <code class="text-slate-200">test.extend</code> so every spec file
          gets <code class="text-slate-200">inbox.address</code>,{" "}
          <code class="text-slate-200">inbox.waitForEmail()</code>,{" "}
          <code class="text-slate-200">inbox.extractOtp()</code>, and{" "}
          <code class="text-slate-200">inbox.extractMagicLink()</code> without
          repeating fetch boilerplate:
        </p>
        <CodeBlock lang="typescript" code={fixtureSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          3. Test 6-digit OTPs and magic links end-to-end
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Capture <code class="text-slate-200">Date.now()</code> right before
          clicking submit so polling ignores older emails from previous CI runs:
        </p>
        <CodeBlock lang="typescript" code={specSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          4. Wire up GitHub Actions with a read-only API key
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Mint an account-scoped key with{" "}
          <code class="text-slate-200">{`"scope": "read"`}</code> in the
          dashboard (or via{" "}
          <code class="text-slate-200">
            POST /v1/accounts/:accountId/api-keys
          </code>
          ) and store it as{" "}
          <code class="text-slate-200">AGENTMAIL_READ_KEY</code>. Even if a CI
          secret leaks, the server rejects outbound sends and webhook writes
          with <code class="text-slate-200">403 FORBIDDEN</code>:
        </p>
        <CodeBlock lang="yaml" code={githubActionsSnippet} />
      </div>

      <div class="mb-10">
        <h2 class="text-xl font-semibold text-white mb-2">
          Pricing vs Mailosaur &amp; MailSlurp
        </h2>
        <p class="text-slate-400 text-sm mb-4">
          Each paid AgentMail mailbox is{" "}
          <strong class="text-white">
            {planDetails.rental.priceDisplay}/mo flat prepaid
          </strong>{" "}
          ({planDetails.limits.paid.receivesPerMonth.toLocaleString()}{" "}
          receives/mo &amp;{" "}
          {planDetails.limits.paid.sendsPerMonth.toLocaleString()} sends/mo,{" "}
          {planDetails.limits.paid.receivesPerDay}/day cap). Custom domains are{" "}
          ${planDetails.limits.customDomainMonthlyCostDollars}/mo from the same
          balance. See full breakdowns in{" "}
          <a
            href="/compare/agentmail-vs-mailosaur"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Mailosaur
          </a>
          ,{" "}
          <a
            href="/compare/agentmail-vs-mailslurp"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs MailSlurp
          </a>
          , and{" "}
          <a
            href="/compare/agentmail-vs-testmail"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Testmail.app
          </a>
          .
        </p>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Dimension</th>
                <th class="p-3.5 text-blue-400 font-semibold">AgentMail</th>
                <th class="p-3.5 text-slate-300 font-medium">Mailosaur</th>
                <th class="p-3.5 text-slate-300 font-medium">MailSlurp</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([label, ours, mailosaur, mailslurp]) => (
                <tr key={label}>
                  <td class="p-3.5 text-slate-300 font-medium">{label}</td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{mailosaur}</td>
                  <td class="p-3.5 text-slate-400">{mailslurp}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-slate-500 mt-2">
          Competitor prices vary by tier and billing period — check vendor
          pricing pages for current tiers. Need SMS testing or rendering
          previews? Mailosaur or MailSlurp may fit better; for Playwright email
          &amp; OTP flows, AgentMail stays flat at $1/mo.
        </p>
      </div>

      <div class="mb-10">
        <h2 class="text-xl font-semibold text-white mb-4">Common questions</h2>
        <div class="divide-y divide-slate-800 border-y border-slate-800">
          {faqs.map((f) => (
            <div key={f.q} class="py-4">
              <h3 class="text-slate-100 font-medium mb-1.5">{f.q}</h3>
              <p class="text-slate-400 text-sm leading-relaxed">{f.a}</p>
            </div>
          ))}
        </div>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-7">
        <h2 class="text-xl font-bold text-white mb-2">
          Wire Playwright email tests in 5 minutes.
        </h2>
        <p class="text-slate-400 text-sm mb-5">
          Start free for {planDetails.limits.trialDays} days, or add a{" "}
          {planDetails.topup.priceDisplay} prepaid balance (5 mailbox-months,
          never expires) to unlock OTP &amp; magic-link delivery immediately.
        </p>
        <div class="flex flex-wrap gap-3">
          <a
            href={paidCtaHref}
            onClick={() =>
              trackCta("Start with $5 prepaid →", "bottom", "paid")}
            class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Start with {planDetails.topup.priceDisplay} prepaid →
          </a>
          <a
            href={ctaHref}
            onClick={() => trackCta("Try free first", "bottom", "free")}
            class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            Try free first
          </a>
          <a
            href="/guides/e2e-email-testing"
            class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            All E2E &amp; pytest patterns
          </a>
          <a
            href="/compare/agentmail-vs-mailosaur"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            vs Mailosaur
          </a>
          <a
            href="/compare/agentmail-vs-mailslurp"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            vs MailSlurp
          </a>
          <a
            href="/docs"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            REST &amp; MCP docs
          </a>
        </div>
      </div>
    </div>
  );
};
