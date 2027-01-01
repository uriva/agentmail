import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const githubUrl = "https://github.com/uriva/agentmail";
const trackCta = captureCtaClick(
  "compare_cta_clicked",
  "/compare/agentmail-vs-mailslurp",
);

const pytestOtpSnippet = `import os, re, time, requests

API = "https://api.theagentmail.net"
HEADERS = {"Authorization": f"Bearer {os.environ['AGENTMAIL_READ_KEY']}"}


def wait_for_otp(since_ms: int, timeout_s: int = 30) -> str:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        msgs = requests.get(
            f"{API}/v1/messages", headers=HEADERS, timeout=15
        ).json()["data"]
        for m in msgs:
            if m["direction"] == "inbound" and m["timestamp"] >= since_ms:
                if m.get("status") == "blocked":
                    raise RuntimeError(
                        "Trial mailbox blocked OTP/verification email — unlock immediately with a $5 prepaid deposit (no subscription) at https://theagentmail.net/app?intent=paid"
                    )
                detail = requests.get(
                    f"{API}/v1/messages/{m['id']}", headers=HEADERS, timeout=15
                ).json()["data"]
                match = re.search(r"\\b(\\d{6})\\b", detail.get("bodyText") or "")
                if match:
                    return match.group(1)
        time.sleep(1.5)
    raise TimeoutError("Timed out waiting for OTP verification email")


def test_signup_otp_flow(page):
    started_at = int(time.time() * 1000)
    page.goto("https://staging.yourapp.com/signup")
    page.fill('input[type="email"]', "qa-ci@theagentmail.net")
    page.click('button[type="submit"]')

    page.fill('input[name="code"]', wait_for_otp(started_at))
    assert page.get_by_text("Account verified").is_visible()`;

const comparisonRows = [
  [
    "Pricing model",
    "1 free 30d trial, then $1/mo per active inbox ($5 prepaid, never expires)",
    "Recurring monthly/annual SaaS subscription plans (see mailslurp.com/pricing)",
  ],
  [
    "Delivery & transport",
    "Real SMTP / Resend delivery & inbound receiving (send, reply, attachments)",
    "Managed QA test inboxes & email testing infrastructure",
  ],
  [
    "Custom QA domains",
    "$1/mo per domain (up to 5/org, zero branding footer, same $5 balance)",
    "Available on paid QA plans",
  ],
  [
    "Playwright / pytest / CI",
    "Zero-dependency REST API (fetch / requests) + HMAC-SHA256 webhooks",
    "REST API + official multi-language QA SDKs & wait helpers",
  ],
  [
    "Read-only CI credentials",
    'Server-side scope: "read" on REST & MCP (403 on sends/writes)',
    "Account & inbox API key access (see MailSlurp docs)",
  ],
  [
    "AI coding agent MCP",
    "Built-in Streamable HTTP Remote MCP (/mcp, zero install)",
    "API & SDK focused",
  ],
  [
    "SMS & phone testing",
    "Email only (no SMS test numbers)",
    "Built-in SMS & phone number testing",
  ],
  [
    "Open source & local mock",
    "100% MIT open source (Cloudflare Workers) + deno task dev:mock",
    "Closed-source SaaS",
  ],
] as const;

const faqs = [
  {
    q: "Can AgentMail replace MailSlurp for Playwright, pytest, and CI email tests?",
    a: "Yes for email verification workflows — signup OTPs, magic links, password resets, invitations, and attachment assertions. AgentMail gives your test suite real @theagentmail.net or custom-domain inboxes for $1/mo per active mailbox from a $5 prepaid balance that never expires, accessed via plain fetch/requests or HMAC-SHA256 webhooks with zero vendor SDK.",
  },
  {
    q: "Do OTP codes and activation emails work out of the box in CI?",
    a: "Free 30-day trial mailboxes block inbound signup and OTP emails to protect the shared domain from disposable burner abuse. Funding the $5 minimum prepaid deposit (card or USDC, 5 mailbox-months at $1/mo — also skips SMS verification) immediately unlocks all OTP, magic link, invitation, and password reset emails.",
  },
  {
    q: "When is MailSlurp a better choice than AgentMail?",
    a: "Choose MailSlurp if your QA suite needs SMS/phone number verification testing, official multi-language QA SDK helpers (Java, C#, Go, PHP, Ruby, JS, Python), or a QA-oriented web dashboard with built-in email rendering and inspection tooling. Choose AgentMail for flat $1/mo prepaid email inboxes, $1/mo custom domains, MIT self-hosting with local mock mode, read-only CI keys, or Remote MCP for AI coding agents.",
  },
  {
    q: "How do read-only CI API keys work?",
    a: 'Mint an account-scoped API key with scope: "read" in the dashboard or API. AgentMail enforces read-only server-side on both REST (returning 403 FORBIDDEN on POST /v1/messages and webhook writes) and Remote MCP (omitting send_email), so CI runners can inspect incoming emails without ever sending outbound mail.',
  },
  {
    q: "Can I run AgentMail locally in CI with zero external credentials?",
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

export const CompareMailSlurp = () => {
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
          Compare · AgentMail vs MailSlurp
        </p>
        <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
          AgentMail vs MailSlurp: {planDetails.rental.priceDisplay}/mo prepaid
          E2E &amp; CI email testing.
        </h1>
        <p class="text-slate-400 text-lg max-w-3xl leading-relaxed">
          If your Playwright, pytest, or CI pipeline just needs reliable real
          inboxes for signup OTPs, magic links, and password resets, you may not
          need a recurring QA email subscription.{" "}
          <span class="font-mono text-slate-200">theagentmail.net</span>{" "}
          provides real{" "}
          <span class="font-mono text-slate-200">@theagentmail.net</span> or
          custom-domain mailboxes for{" "}
          <strong class="text-white">
            {planDetails.rental.priceDisplay}/mo per active inbox
          </strong>{" "}
          from a {planDetails.topup.priceDisplay} prepaid balance that never
          expires — with HMAC webhooks, Streamable HTTP Remote MCP, read-only CI
          keys, and MIT open-source local mock mode.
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
        <strong class="text-white">MailSlurp</strong> if you need SMS/phone
        number testing, official multi-language QA SDKs, or dedicated QA inbox
        inspection tooling. Pick{" "}
        <strong class="text-white">AgentMail (theagentmail.net)</strong> if
        you want flat {planDetails.rental.priceDisplay}/mo prepaid email inboxes
        (zero recurring platform fee),{" "}
        ${planDetails.limits.customDomainMonthlyCostDollars}/mo custom domains,
        real SMTP/Resend send &amp; receive, MIT self-hosting with{" "}
        <code class="text-slate-200">deno task dev:mock</code>, or Remote MCP so
        AI coding agents can verify staging signups directly.
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-4">
          Side-by-side: AgentMail vs MailSlurp
        </h2>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Dimension</th>
                <th class="p-3.5 text-blue-400 font-semibold">
                  AgentMail (theagentmail.net)
                </th>
                <th class="p-3.5 text-slate-300 font-medium">MailSlurp</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([dim, ours, mailslurp]) => (
                <tr key={dim} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-300 font-medium whitespace-nowrap">
                    {dim}
                  </td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{mailslurp}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-slate-500 mt-2">
          Competitor plans and quotas change over time — check
          mailslurp.com/pricing for current tiers. AgentMail free trials block
          inbound signup/OTP emails to stop burner abuse; a{" "}
          {planDetails.topup.priceDisplay} prepaid deposit (5 mailbox-months,
          never expires) unlocks OTP &amp; activation emails immediately.
        </p>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-12 space-y-4">
        <h2 class="text-2xl font-bold text-white">
          Verify an OTP email in pytest with zero vendor SDK
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Create a server-side{" "}
          <span class="text-slate-200 font-medium">Read-only</span>{" "}
          account-scoped key (<code class="text-slate-200">scope: "read"</code>)
          and export it as{" "}
          <code class="text-slate-200">AGENTMAIL_READ_KEY</code>. Your CI runner
          can read verification codes and magic links over plain HTTPS without
          permission to send outbound mail:
        </p>
        <CodeBlock lang="python" code={pytestOtpSnippet} />
        <p class="text-xs text-slate-500">
          Using TypeScript &amp; Playwright, HMAC webhooks, or Remote MCP? See
          the{" "}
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
            When MailSlurp fits better
          </h2>
          <ul class="text-slate-400 text-sm space-y-2 list-disc list-inside leading-relaxed">
            <li>
              Your E2E suite verifies{" "}
              <strong class="text-slate-200">SMS / phone-number OTPs</strong>{" "}
              alongside email in one vendor platform.
            </li>
            <li>
              Your team wants{" "}
              <strong class="text-slate-200">
                official multi-language QA SDKs
              </strong>{" "}
              (Java, C#, PHP, Go, Ruby, Python, JS) with built-in wait-for-email
              primitives.
            </li>
            <li>
              You rely on a QA-oriented web console for email rendering
              previews, link checks, and team test-inbox management.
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
              USDC) — pay only for active mailboxes with zero recurring platform
              fee.
            </li>
            <li>
              <strong class="text-white">
                REST + HMAC webhooks + Remote MCP
              </strong>{" "}
              (<code class="text-slate-200">/mcp</code>) plus server-side{" "}
              <code class="text-slate-200">scope: "read"</code> CI keys so both
              CI scripts and AI coding agents can verify staging flows safely.
            </li>
            <li>
              <strong class="text-white">
                ${planDetails.limits.customDomainMonthlyCostDollars}/mo custom
                domains
              </strong>{" "}
              (up to 5/org, zero branding footer) for realistic staging and
              reply tests — see the{" "}
              <a
                href="/guides/custom-domains"
                class="text-blue-400 hover:text-blue-300"
              >
                custom domains guide
              </a>
              .
            </li>
            <li>
              <strong class="text-white">
                MIT open source &amp; local mock mode
              </strong>{" "}
              (<code class="text-slate-200">deno task dev:mock</code>) for
              offline CI runs with zero external credentials.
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
          Run E2E &amp; OTP email tests for {planDetails.rental.priceDisplay}
          /mo.
        </h2>
        <p class="text-slate-400 text-sm mb-6">
          Fund 5 mailbox-months with a {planDetails.topup.priceDisplay} prepaid
          deposit that never expires. Also see{" "}
          <a
            href="/compare/agentmail-vs-mailosaur"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Mailosaur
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
