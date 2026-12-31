import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const githubUrl = "https://github.com/uriva/agentmail";

const trackCta = captureCtaClick(
  "compare_cta_clicked",
  "/compare/agentmail-vs-testmail",
);

const restSnippet = `const API = "https://api.theagentmail.net";
const HEADERS = {
  Authorization: \`Bearer \${process.env.AGENTMAIL_KEY}\`,
  "Content-Type": "application/json",
};

// 1. Poll inbound email (plain REST, no GraphQL client required)
const { data: list } = await fetch(\`\${API}/v1/messages\`, { headers: HEADERS })
  .then((r) => r.json());
const inbound = list.find((m: { direction: string }) => m.direction === "inbound");
const { data: full } = await fetch(\`\${API}/v1/messages/\${inbound.id}\`, {
  headers: HEADERS,
}).then((r) => r.json());

console.log(full.subject, full.bodyText);

// 2. Reply back from the same mailbox (two-way flows)
await fetch(\`\${API}/v1/messages\`, {
  method: "POST",
  headers: HEADERS,
  body: JSON.stringify({
    to: [full.from],
    subject: \`Re: \${full.subject}\`,
    text: "Confirmed — proceeding with onboarding.",
    inReplyTo: full.inReplyTo ?? undefined,
  }),
});`;

const comparisonRows = [
  [
    "Pricing model",
    "1 free 30d trial, then $1/mo per active inbox ($5 prepaid, never expires)",
    "Recurring monthly subscriptions (typically $9–$39+/mo; see testmail.app/pricing)",
  ],
  [
    "Email direction",
    "Send + receive (real SMTP/Resend delivery, replies, threading, attachments)",
    "Receive-only QA inboxes (no outbound sending or replies)",
  ],
  [
    "API & real-time delivery",
    "Plain REST API + HMAC-SHA256 webhooks (3 retries) + Remote MCP",
    "GraphQL API (with livequery long-polling) + JSON API",
  ],
  [
    "Addressing model",
    "Dedicated @theagentmail.net or custom-domain mailboxes ($1/mo per domain, up to 5/org)",
    "Namespace catch-all tags ({namespace}.{tag}@inbox.testmail.app)",
  ],
  [
    "Read-only CI credentials",
    'Server-side scope: "read" on REST & MCP (403 on sends/writes)',
    "Receive-only by design (namespace API keys)",
  ],
  [
    "AI coding agent MCP",
    "Hosted Streamable HTTP Remote MCP (https://api.theagentmail.net/mcp)",
    "No native Remote MCP server",
  ],
  [
    "License & local CI mock",
    "100% MIT open source (Cloudflare Workers) + deno task dev:mock",
    "Closed-source SaaS",
  ],
] as const;

const faqs = [
  {
    q: "What is the biggest difference between AgentMail and Testmail.app?",
    a: "Testmail.app is a receive-only QA inbox service built around namespace catch-all tags ({namespace}.{tag}@inbox.testmail.app) and a GraphQL livequery API ($9–$39+/mo subscriptions). AgentMail provides full send + receive mailboxes on @theagentmail.net or your own custom domain over REST, HMAC webhooks, and Remote MCP for $1/mo flat prepaid (MIT open source).",
  },
  {
    q: "When should I choose Testmail.app over AgentMail?",
    a: "Choose Testmail.app if your tests are strictly receive-only and you want unlimited ad-hoc tagged addresses per parallel CI run ({namespace}.{randomTag}@inbox.testmail.app) queried via GraphQL livequery without managing individual mailboxes.",
  },
  {
    q: "Do signup OTPs and magic links work on AgentMail?",
    a: "Free 30-day trial mailboxes block inbound signup/OTP verification emails to prevent burner abuse. Adding the $5 minimum prepaid deposit (5 mailbox-months at $1/mo, never expires, card or USDC) immediately unlocks all OTP, magic link, invitation, and password reset emails.",
  },
  {
    q: "Can AgentMail be locked to receive-only in CI like Testmail.app?",
    a: 'Yes. Create an account-scoped API key (am_...) with scope: "read" in the dashboard or API. AgentMail enforces read-only server-side on both REST (403 on POST /v1/messages and writes) and Remote MCP (omits send_email).',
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

export const CompareTestmail = () => {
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
          Compare · AgentMail vs Testmail.app
        </p>
        <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
          AgentMail vs Testmail.app: {planDetails.rental.priceDisplay}/mo
          two-way email API &amp; MCP.
        </h1>
        <p class="text-slate-400 text-lg max-w-3xl leading-relaxed mb-6">
          Testmail.app is a solid receive-only GraphQL inbox for QA tests
          ($9–$39+/mo). If you also need outbound sending, replies, custom
          domains, Remote MCP for AI coding agents, MIT self-hosting, or flat{" "}
          <strong class="text-white">
            {planDetails.rental.priceDisplay}/mo prepaid
          </strong>{" "}
          pricing without a recurring subscription,{" "}
          <span class="font-mono text-slate-200">theagentmail.net</span> is the
          open-source alternative.
        </p>
        <div class="flex flex-wrap items-center gap-3">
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
            href="/guides/playwright-email-testing"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            Playwright testing guide
          </a>
          <a
            href="/compare"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            All comparisons
          </a>
        </div>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-10 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">Short version:</strong> Pick{" "}
        <strong class="text-white">Testmail.app</strong> if you want unlimited
        receive-only catch-all tags (
        <code class="text-slate-200">
          {"{namespace}.{tag}@inbox.testmail.app"}
        </code>
        ) and GraphQL <code class="text-slate-200">livequery</code> polling.
        Pick <strong class="text-white">AgentMail (theagentmail.net)</strong>{" "}
        if you want flat {planDetails.rental.priceDisplay}/mo prepaid inboxes (
        {planDetails.topup.priceDisplay} minimum, never expires), real two-way
        send + receive, ${planDetails.limits.customDomainMonthlyCostDollars}/mo
        custom domains, REST + HMAC webhooks + Remote MCP, or MIT open-source
        self-hosting.
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-4">
          Side-by-side: AgentMail vs Testmail.app
        </h2>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Dimension</th>
                <th class="p-3.5 text-blue-400 font-semibold">
                  AgentMail (theagentmail.net)
                </th>
                <th class="p-3.5 text-slate-300 font-medium">Testmail.app</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([dim, ours, testmail]) => (
                <tr key={dim} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-300 font-medium whitespace-nowrap">
                    {dim}
                  </td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{testmail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-slate-500 mt-2">
          Competitor plans change over time — check testmail.app for current
          pricing. AgentMail free trials block inbound signup/OTP emails to stop
          burner abuse; a {planDetails.topup.priceDisplay} prepaid deposit (5
          mailbox-months, never expires) unlocks OTP &amp; activation emails
          immediately.
        </p>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-12 space-y-4">
        <h2 class="text-2xl font-bold text-white">
          Receive and reply over plain REST (no GraphQL client)
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Need to test inbound OTPs, support-ticket replies, or agent
          conversations? Use plain <code class="text-slate-200">fetch</code>{" "}
          against <code class="text-slate-200">/v1/messages</code>. For
          receive-only CI runners, pass a{" "}
          <code class="text-slate-200">scope: "read"</code> key so outbound
          writes are rejected with <code class="text-slate-200">403</code>:
        </p>
        <CodeBlock lang="typescript" code={restSnippet} />
      </div>

      <div class="grid md:grid-cols-2 gap-4 mb-12">
        <div class="rounded-xl border border-slate-700 bg-slate-900/60 p-5">
          <h2 class="text-white font-semibold mb-2">
            When Testmail.app fits better
          </h2>
          <ul class="text-slate-400 text-sm space-y-2 list-disc list-inside leading-relaxed">
            <li>
              Your tests are strictly{" "}
              <strong class="text-slate-200">receive-only</strong> and generate
              thousands of unique catch-all tags per CI run under one namespace.
            </li>
            <li>
              Your team prefers{" "}
              <strong class="text-slate-200">GraphQL livequery</strong>{" "}
              long-polling over REST polling or HTTPS webhooks.
            </li>
            <li>
              You do not need outbound email sending, custom domains, or AI
              agent MCP access.
            </li>
          </ul>
        </div>
        <div class="rounded-xl border border-blue-500/30 bg-blue-500/[0.04] p-5">
          <h2 class="text-white font-semibold mb-2">When AgentMail wins</h2>
          <ul class="text-slate-300 text-sm space-y-2 list-disc list-inside leading-relaxed">
            <li>
              <strong class="text-white">
                Flat {planDetails.rental.priceDisplay}/mo prepaid pricing
              </strong>{" "}
              ({planDetails.topup.priceDisplay} minimum, never expires, card or
              USDC) instead of a $9–$39+/mo recurring subscription.
            </li>
            <li>
              <strong class="text-white">Two-way email</strong> — send, reply
              with threading headers, and handle attachments up to 10MB from
              real <code class="text-slate-200">@theagentmail.net</code> or{" "}
              <a
                href="/guides/custom-domains"
                class="text-blue-400 hover:text-blue-300"
              >
                $1/mo custom domains
              </a>
              .
            </li>
            <li>
              <strong class="text-white">
                REST + HMAC webhooks + Remote MCP
              </strong>{" "}
              with server-side <code class="text-slate-200">scope: "read"</code>{" "}
              CI keys for both Playwright suites and AI coding agents.
            </li>
            <li>
              <strong class="text-white">
                MIT open source &amp; local mock mode
              </strong>{" "}
              (<code class="text-slate-200">deno task dev:mock</code>) for
              offline CI without external credentials.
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
          Send, receive, and test email for {planDetails.rental.priceDisplay}
          /mo.
        </h2>
        <p class="text-slate-400 text-sm mb-6">
          1 mailbox free for {planDetails.limits.trialDays} days, or fund 5
          mailbox-months with a {planDetails.topup.priceDisplay} prepaid
          deposit. Also see{" "}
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
            href="/guides/playwright-email-testing"
            class="text-blue-400 hover:text-blue-300"
          >
            Playwright Email Testing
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
            href="/docs"
            class="px-6 py-3 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            API docs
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
