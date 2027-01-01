import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const githubUrl = "https://github.com/uriva/agentmail";
const trackCta = captureCtaClick(
  "compare_cta_clicked",
  "/compare/agentmail-vs-mailosaur",
);

const playwrightOtpSnippet = `import { expect, test } from "@playwright/test";

const API = "https://api.theagentmail.net";
const HEADERS = { Authorization: \`Bearer \${process.env.AGENTMAIL_READ_KEY}\` };

const waitForOtp = async (sinceMs: number): Promise<string> => {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(\`\${API}/v1/messages\`, { headers: HEADERS });
    const { data } = await res.json();
    const inbound = data.filter(
      (m: { direction: string; status: string; timestamp: number }) =>
        m.direction === "inbound" && m.timestamp >= sinceMs,
    );
    for (const m of inbound) {
      if (m.status === "blocked") {
        throw new Error(
          "Trial mailbox blocked OTP/verification email — unlock immediately with a $5 prepaid deposit (no subscription) at https://theagentmail.net/app?intent=paid",
        );
      }
      const full = await fetch(\`\${API}/v1/messages/\${m.id}\`, {
        headers: HEADERS,
      });
      const code = (await full.json()).data.bodyText.match(/\\b(\\d{6})\\b/)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Timed out waiting for verification email");
};

test("email OTP signup flow completes end-to-end", async ({ page }) => {
  const startedAt = Date.now();
  await page.goto("https://staging.yourapp.com/signup");
  await page.fill('input[type="email"]', "qa-otp@theagentmail.net");
  await page.click('button[type="submit"]');

  await page.fill('input[name="code"]', await waitForOtp(startedAt));
  await expect(page.getByText("Account verified")).toBeVisible();
});`;

const comparisonRows = [
  [
    "Pricing model",
    "1 free 30d trial, then $1/mo per active inbox ($5 prepaid, never expires)",
    "Recurring SaaS subscription (typically $15–$100+/mo; see mailosaur.com/pricing)",
    "Recurring SaaS subscription (typically $15–$100+/mo; see mailslurp.com/pricing)",
  ],
  [
    "Delivery & transport",
    "Real SMTP / Resend delivery & inbound receiving (send, reply, attachments)",
    "Managed QA test mail servers",
    "Managed QA test inboxes",
  ],
  [
    "Custom QA domains",
    "$1/mo per domain (up to 5/org, zero branding footer, same $5 balance)",
    "Available on paid QA plans",
    "Available on paid QA plans",
  ],
  [
    "Read-only CI credentials",
    "Server-side scope: \"read\" on REST & MCP (403 on writes)",
    "Server/API key permissions (see docs)",
    "Account/inbox API keys (see docs)",
  ],
  [
    "Playwright / Cypress / CI",
    "Zero-dependency REST API (fetch) + HMAC-SHA256 webhooks",
    "REST API + official QA SDKs (Playwright, Cypress, etc.)",
    "REST API + official language SDKs",
  ],
  [
    "AI coding agent MCP",
    "Built-in Remote MCP (/mcp, Streamable HTTP, zero install)",
    "API / SDK focused",
    "API / SDK focused",
  ],
  [
    "SMS & phone testing",
    "Email only (no SMS numbers)",
    "Built-in SMS & phone testing",
    "Built-in SMS & phone testing",
  ],
  [
    "Open source & local mock",
    "100% MIT open source (Cloudflare Workers) + deno task dev:mock",
    "Closed-source SaaS",
    "Closed-source SaaS",
  ],
] as const;

const faqs = [
  {
    q: "Can AgentMail replace Mailosaur or MailSlurp for Playwright and Cypress tests?",
    a: "Yes for email verification flows — OTP codes, magic links, password resets, team invites, and attachment checks. AgentMail gives your test suite real @theagentmail.net or custom-domain inboxes ($1/mo per active mailbox from a $5 prepaid balance that never expires) accessible via plain fetch or HMAC-SHA256 webhooks without installing a vendor SDK.",
  },
  {
    q: "Do signup OTPs, magic links, and password reset emails work in CI?",
    a: "Free 30-day trial mailboxes block inbound signup and OTP emails to protect the shared domain from burner abuse. Adding the $5 minimum prepaid deposit (card or crypto/USDC, 5 mailbox-months at $1/mo — also skips SMS verification) immediately unlocks all OTP, magic link, invitation, and password reset emails.",
  },
  {
    q: "When should I stick with Mailosaur or MailSlurp instead of AgentMail?",
    a: "Choose Mailosaur or MailSlurp when your QA suite needs SMS/phone-number verification testing, built-in email rendering and spam-score previews, or a heavy QA-team web console for browsing test servers. Choose AgentMail when you want flat $1/mo prepaid email inboxes, real Resend/SMTP delivery, custom domains, MIT self-hosting, or Remote MCP for AI coding agents.",
  },
  {
    q: "Can CI runners read verification emails without permission to send mail?",
    a: "Yes. Mint an account-scoped API key with scope: \"read\" in the dashboard or API. AgentMail enforces read-only server-side on both REST (returning 403 on POST /v1/messages and writes) and Remote MCP (omitting send_email).",
  },
  {
    q: "Can I run AgentMail locally in CI without external credentials?",
    a: "Yes. AgentMail is 100% MIT open source. Clone github.com/uriva/agentmail and run deno task dev:mock to start a local API and MCP server on port 8000 with an in-memory database, in-memory attachments, and pre-seeded read-only and read-write keys.",
  },
];

const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
};

export const CompareMailosaur = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-5xl mx-auto py-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      <div class="mb-10">
        <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
          Compare · AgentMail vs Mailosaur vs MailSlurp
        </p>
        <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
          AgentMail vs Mailosaur &amp; MailSlurp: {planDetails.rental.priceDisplay}
          /mo E2E email testing without the subscription tax.
        </h1>
        <p class="text-slate-400 text-lg max-w-3xl leading-relaxed">
          Testing signup OTPs, magic links, and password resets in Playwright,
          Cypress, or CI shouldn&apos;t require a $15–$100+/mo recurring QA
          subscription.{" "}
          <span class="font-mono text-slate-200">theagentmail.net</span> gives
          you real{" "}
          <span class="font-mono text-slate-200">@theagentmail.net</span> or
          custom-domain inboxes for{" "}
          <strong class="text-white">
            {planDetails.rental.priceDisplay}/mo per active mailbox
          </strong>{" "}
          from a {planDetails.topup.priceDisplay} prepaid balance that never
          expires — backed by real SMTP/Resend delivery, read-only CI keys, MIT
          self-hosting, and Remote MCP.
        </p>
        <div class="flex flex-wrap items-center gap-3 mt-6">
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
            href="/guides/e2e-email-testing"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            E2E testing guide
          </a>
        </div>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-10 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">Short version:</strong> Pick{" "}
        <strong class="text-white">Mailosaur</strong> or{" "}
        <strong class="text-white">MailSlurp</strong> if your QA team needs SMS
        verification testing, built-in email rendering/spam previews, or a
        dedicated QA-team inbox console. Pick{" "}
        <strong class="text-white">AgentMail</strong> if you want flat{" "}
        {planDetails.rental.priceDisplay}/mo prepaid inboxes (zero monthly
        platform fee), real SMTP/Resend send &amp; receive,{" "}
        ${planDetails.limits.customDomainMonthlyCostDollars}/mo{" "}
        custom domains, MIT self-hosting with{" "}
        <code class="text-slate-200">deno task dev:mock</code>, or Remote MCP so
        AI coding agents can test staging signups themselves.
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-4">
          Side-by-side: AgentMail vs Mailosaur vs MailSlurp
        </h2>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Dimension</th>
                <th class="p-3.5 text-blue-400 font-semibold">
                  AgentMail (theagentmail.net)
                </th>
                <th class="p-3.5 text-slate-300 font-medium">Mailosaur</th>
                <th class="p-3.5 text-slate-300 font-medium">MailSlurp</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([dim, ours, mailosaur, mailslurp]) => (
                <tr key={dim} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-300 font-medium whitespace-nowrap">
                    {dim}
                  </td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{mailosaur}</td>
                  <td class="p-3.5 text-slate-400">{mailslurp}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-slate-500 mt-2">
          Competitor plans and quotas change over time — check
          mailosaur.com/pricing and mailslurp.com/pricing for current tiers.
          AgentMail free trials block inbound signup/OTP emails to stop burner
          abuse; a {planDetails.topup.priceDisplay} prepaid deposit (5
          mailbox-months, never expires) unlocks OTP &amp; activation emails
          immediately.
        </p>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-12 space-y-4">
        <h2 class="text-2xl font-bold text-white">
          Fetch an OTP code in Playwright with zero vendor SDK
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Generate a server-side{" "}
          <span class="text-slate-200 font-medium">Read-only</span>{" "}
          account-scoped key (<code class="text-slate-200">scope: "read"</code>)
          and export it as{" "}
          <code class="text-slate-200">AGENTMAIL_READ_KEY</code>. Your CI runner
          can poll inbound verification emails and attachments without ever
          being able to send outbound mail:
        </p>
        <CodeBlock lang="typescript" code={playwrightOtpSnippet} />
        <p class="text-xs text-slate-500">
          Need password-reset links, pytest examples, or Claude Code / Cursor
          Remote MCP setup? See the{" "}
          <a
            href="/guides/e2e-email-testing"
            class="text-blue-400 hover:text-blue-300"
          >
            complete E2E &amp; QA email testing guide →
          </a>
        </p>
      </div>

      <div class="grid md:grid-cols-2 gap-4 mb-12">
        <div class="rounded-xl border border-slate-700 bg-slate-900/60 p-5">
          <h2 class="text-white font-semibold mb-2">
            When Mailosaur or MailSlurp fits better
          </h2>
          <ul class="text-slate-400 text-sm space-y-2 list-disc list-inside leading-relaxed">
            <li>
              Your E2E suite tests{" "}
              <strong class="text-slate-200">SMS / phone-number OTPs</strong>{" "}
              alongside email in one platform.
            </li>
            <li>
              Your QA team relies on a{" "}
              <strong class="text-slate-200">heavy QA team UI</strong> with
              built-in spam-score checks, link analysis, or email-client
              rendering previews.
            </li>
            <li>
              You want pre-packaged QA SDK helpers specifically shaped around
              legacy Cypress or Selenium test harnesses.
            </li>
          </ul>
        </div>
        <div class="rounded-xl border border-blue-500/30 bg-blue-500/[0.04] p-5">
          <h2 class="text-white font-semibold mb-2">
            When AgentMail wins
          </h2>
          <ul class="text-slate-300 text-sm space-y-2 list-disc list-inside leading-relaxed">
            <li>
              <strong class="text-white">
                Flat {planDetails.rental.priceDisplay}/mo prepaid inboxes
              </strong>{" "}
              ({planDetails.topup.priceDisplay} minimum, never expires, card or
              USDC) — run 2–5 CI inboxes for $2–$5/mo instead of a $15–$100+/mo
              subscription.
            </li>
            <li>
              <strong class="text-white">Real SMTP / Resend delivery</strong>{" "}
              plus{" "}
              <a
                href="/guides/custom-domains"
                class="text-blue-400 hover:text-blue-300"
              >
                $1/mo custom domains
              </a>{" "}
              (up to 5/org, zero branding footer) for realistic staging and
              reply flows.
            </li>
            <li>
              <strong class="text-white">MIT open source &amp; self-hostable</strong>{" "}
              with <code class="text-slate-200">deno task dev:mock</code> for
              offline CI runs with zero external credentials.
            </li>
            <li>
              <strong class="text-white">Remote MCP (<code class="text-slate-200">/mcp</code>)</strong>{" "}
              and server-side <code class="text-slate-200">scope: "read"</code>{" "}
              keys so AI coding agents can verify staging flows autonomously.
            </li>
          </ul>
        </div>
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-5">Common questions</h2>
        <div class="divide-y divide-slate-800 border-y border-slate-800">
          {faqs.map((f) => (
            <div key={f.q} class="py-5">
              <h3 class="text-slate-100 font-medium mb-2">{f.q}</h3>
              <p class="text-slate-400 text-sm leading-relaxed">{f.a}</p>
            </div>
          ))}
        </div>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-8 text-center">
        <h2 class="text-2xl font-bold text-white mb-2">
          Start testing verification emails for {planDetails.rental.priceDisplay}
          /mo.
        </h2>
        <p class="text-slate-400 text-sm mb-6">
          Fund 5 mailbox-months with a {planDetails.topup.priceDisplay} prepaid
          deposit that never expires. Also see{" "}
          <a
            href="/compare/agentmail-vs-mailslurp"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs MailSlurp
          </a>
          ,{" "}
          <a
            href="/compare/agentmail-vs-agentmail-to"
            class="text-blue-400 hover:text-blue-300"
          >
            theagentmail.net vs agentmail.to
          </a>
          , and{" "}
          <a
            href="/compare/agentmail-vs-resend"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Resend
          </a>
          .
        </p>
        <div class="flex flex-wrap gap-3 justify-center">
          <a
            href={paidCtaHref}
            onClick={() =>
              trackCta("Start with $5 prepaid →", "bottom", "paid")}
            class="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Start with {planDetails.topup.priceDisplay} prepaid →
          </a>
          <a
            href={ctaHref}
            onClick={() => trackCta("Try free first", "bottom", "free")}
            class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            Try free first
          </a>
          <a
            href="/guides/e2e-email-testing"
            class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            E2E testing guide
          </a>
          <a
            href="/self-host"
            class="px-6 py-3 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            Self-host &amp; local mock
          </a>
          <a
            href={githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="px-6 py-3 border border-slate-700 hover:border-slate-500 text-slate-300 font-mono text-sm rounded-lg transition-colors"
          >
            ★ View on GitHub
          </a>
        </div>
      </div>
    </div>
  );
};
