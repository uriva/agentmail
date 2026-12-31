import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const githubUrl = "https://github.com/uriva/agentmail";
const trackCta = captureCtaClick(
  "compare_cta_clicked",
  "/compare/agentmail-vs-agentmail-to",
);

const setupSnippet = `# 1. Official Hermes Agent Plugin Marketplace
hermes plugins install theagentmail

# 2. Or connect any Streamable HTTP MCP client (read-only or read-write key)
claude mcp add --transport http agentmail https://api.theagentmail.net/mcp \\
  --header "Authorization: Bearer am_..."`;

const comparisonRows = [
  [
    "License & source code",
    "100% open source (MIT) — github.com/uriva/agentmail",
    "Closed-source SaaS",
  ],
  [
    "Self-hosting & local mock",
    "Self-host on Cloudflare Workers + Resend; deno task dev:mock for offline CI",
    "Enterprise BYO cloud only",
  ],
  [
    "Free tier",
    "1 mailbox free for 30 days (SMS check; OTPs unlock with $5 deposit)",
    '3 free inboxes + 1 custom domain with "Sent via AgentMail" footer',
  ],
  [
    "Paid pricing",
    "$1/mo flat per active mailbox ($5 prepaid, never expires, $0 platform fee)",
    "Developer $20/mo (10 inboxes), Startup $200/mo (150 inboxes), +$2/extra inbox",
  ],
  [
    "Custom domains",
    "$1/mo per domain (up to 5/org, zero branding footer, same $5 balance)",
    '1 free with "Sent via AgentMail" footer; $2/mo extra on $20+ paid plans',
  ],
  [
    "Read-only API & MCP keys",
    'Server-side scope: "read" on REST (403 on writes) & MCP (omits send_email)',
    "Account-level keys & recipient ramp",
  ],
  [
    "Payment options",
    "Card or Crypto (USDC) prepaid top-up (also skips SMS verification)",
    "Card subscription on paid tiers",
  ],
  [
    "Agent integrations",
    "Official Hermes Agent Marketplace plugin, Remote MCP (/mcp), REST, HMAC webhooks, /llms.txt",
    "Official SDKs, REST API & MCP",
  ],
] as const;

const scaleRows = [
  [
    "3 inboxes (hobby)",
    "$3/mo",
    '$0/mo (free tier, "Sent via AgentMail" footer)',
    "agentmail.to is free",
  ],
  [
    "10 inboxes",
    "$10/mo",
    "$20/mo (Developer plan, 10 included)",
    "Save $10/mo ($120/yr)",
  ],
  [
    "50 inboxes",
    "$50/mo",
    "$100/mo (Developer + 40 × $2)",
    "Save $50/mo ($600/yr)",
  ],
  [
    "100 inboxes",
    "$100/mo",
    "$200/mo (Developer + 90 × $2, or Startup)",
    "Save $100/mo ($1,200/yr)",
  ],
  [
    "150 inboxes",
    "$150/mo",
    "$200/mo (Startup plan, 150 included)",
    "Save $50/mo ($600/yr)",
  ],
  [
    "500 inboxes",
    "$500/mo",
    "$900/mo (Startup + 350 × $2)",
    "Save $400/mo ($4,800/yr)",
  ],
  [
    "1,000 inboxes",
    "$1,000/mo",
    "$1,900/mo (Startup + 850 × $2)",
    "Save $900/mo ($10,800/yr)",
  ],
] as const;

const faqs = [
  {
    q: "Are theagentmail.net and agentmail.to the same service?",
    a: "No. They are completely independent projects. theagentmail.net (github.com/uriva/agentmail) is a 100% MIT open-source email infrastructure for AI agents built on Cloudflare Workers and Resend with flat $1/mo prepaid billing. agentmail.to is a separate closed-source SaaS provider with its own free tier and $20/mo Developer / $200/mo Startup subscriptions.",
  },
  {
    q: "When is agentmail.to a better fit than theagentmail.net?",
    a: 'If you only need 1 to 3 hobby inboxes at $0/mo indefinitely and do not mind a "Sent via AgentMail" branding footer on outbound mail, agentmail.to\'s free tier is cheaper. It can also be convenient if your codebase already depends on agentmail.to\'s closed-source SDKs.',
  },
  {
    q: "When does theagentmail.net save money or work better?",
    a: "theagentmail.net wins as soon as you need 4+ active inboxes (avoiding the jump to $20/mo Developer or $200/mo Startup, and paying $1/mo instead of $2/extra inbox), clean custom domains with zero branding footer ($1/mo per domain, up to 5/org), MIT open-source auditability or self-hosting, local mock mode (deno task dev:mock), server-side read-only API/MCP keys, USDC/crypto prepaid billing, or the official Hermes Agent Marketplace plugin.",
  },
  {
    q: "How do custom domains compare between the two?",
    a: 'On theagentmail.net, paid accounts ($5 minimum prepaid deposit, never expires) can connect up to 5 managed custom domains at $1/mo each from the same balance with zero branding footer and a 14-day renewal grace period. On agentmail.to, 1 custom domain is included on the free tier with a "Sent via AgentMail" footer, and additional custom domains are $2/mo on $20+ paid plans.',
  },
  {
    q: "Can I pay with crypto (USDC) or skip SMS verification on theagentmail.net?",
    a: "Yes. While the 30-day free trial requires one-time SMS verification (and blocks inbound signup/OTP emails to prevent burner abuse), adding a $5 minimum prepaid deposit via card or crypto (USDC) in Stripe Checkout skips SMS verification, funds 5 mailbox-months that never expire, and unlocks OTP and activation emails immediately.",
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

export const CompareAgentmailTo = () => {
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
          Compare · theagentmail.net vs agentmail.to
        </p>
        <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
          theagentmail.net vs agentmail.to: an honest breakdown.
        </h1>
        <p class="text-slate-400 text-lg max-w-3xl leading-relaxed">
          Two independent projects, similar names, very different models.{" "}
          <span class="font-mono text-slate-200">theagentmail.net</span> is a
          100% MIT open-source agent email platform with flat{" "}
          <strong class="text-white">
            {planDetails.rental.priceDisplay}/mo prepaid pricing
          </strong>{" "}
          and zero-footer custom domains.{" "}
          <span class="font-mono text-slate-200">agentmail.to</span> is a
          closed-source SaaS with a 3-inbox free tier (with branding footer)
          that steps up to $20/mo Developer and $200/mo Startup plans.
        </p>
        <div class="flex flex-wrap items-center gap-3 mt-6">
          <a
            href={ctaHref}
            onClick={() => trackCta("Create a free inbox →", "hero", "free")}
            class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Create a free inbox →
          </a>
          <a
            href={paidCtaHref}
            onClick={() => trackCta("Skip SMS ($5 prepaid)", "hero", "paid")}
            class="px-5 py-2.5 border border-emerald-500/50 hover:border-emerald-400 text-emerald-300 hover:text-emerald-200 font-medium rounded-lg transition-colors"
          >
            Skip SMS ({planDetails.topup.priceDisplay} prepaid)
          </a>
          <a
            href="/pricing"
            class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            See {planDetails.rental.priceDisplay}/mo pricing
          </a>
        </div>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-10 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">Short version:</strong> Pick{" "}
        <strong class="text-white">agentmail.to</strong> if you only want 1–3
        free hobby inboxes and don&apos;t mind a &ldquo;Sent via
        AgentMail&rdquo; branding footer. Pick{" "}
        <strong class="text-white">theagentmail.net</strong> if you need 4+
        inboxes without a $20/mo or $200/mo tier jump, clean{" "}
        ${planDetails.limits.customDomainMonthlyCostDollars}/mo custom domains
        with zero branding footer, MIT open-source auditability and
        self-hosting, server-side read-only API/MCP keys, USDC/crypto prepaid
        billing, or the official Hermes Agent Marketplace plugin.
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-4">
          Side-by-side: theagentmail.net vs agentmail.to
        </h2>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Dimension</th>
                <th class="p-3.5 text-blue-400 font-semibold">
                  theagentmail.net (MIT)
                </th>
                <th class="p-3.5 text-slate-300 font-medium">agentmail.to</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([dim, ours, theirs]) => (
                <tr key={dim} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-300 font-medium whitespace-nowrap">
                    {dim}
                  </td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{theirs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-slate-500 mt-2">
          Competitor pricing reflects published tiers at the time of writing —
          verify current terms on agentmail.to. On theagentmail.net, prepaid
          deposits start at {planDetails.topup.priceDisplay} (never expire) and
          cover both mailboxes ({planDetails.rental.priceDisplay}/mo) and custom
          domains (${planDetails.limits.customDomainMonthlyCostDollars}/mo).
        </p>
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-2">
          Monthly cost from 3 to 1,000 inboxes
        </h2>
        <p class="text-slate-400 text-sm mb-4">
          Flat {planDetails.rental.priceDisplay}/mo per active mailbox (zero
          platform fee) vs <span class="font-mono text-slate-300">agentmail.to</span>
          &apos;s $0 free tier (3 inboxes, branding footer), $20/mo Developer
          (10), $200/mo Startup (150), and +$2/extra inbox:
        </p>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Active inboxes</th>
                <th class="p-3.5 text-blue-400 font-semibold">
                  theagentmail.net
                </th>
                <th class="p-3.5 text-slate-300 font-medium">agentmail.to</th>
                <th class="p-3.5 text-emerald-400 font-medium">Comparison</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {scaleRows.map(([count, ours, theirs, diff]) => (
                <tr key={count} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-200 font-medium">{count}</td>
                  <td class="p-3.5 text-white font-semibold">{ours}</td>
                  <td class="p-3.5 text-slate-400">{theirs}</td>
                  <td
                    class={`p-3.5 font-medium ${
                      diff.startsWith("Save")
                        ? "text-emerald-400"
                        : "text-slate-400"
                    }`}
                  >
                    {diff}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div class="grid md:grid-cols-2 gap-4 mb-12">
        <div class="rounded-xl border border-slate-700 bg-slate-900/60 p-5">
          <h2 class="text-white font-semibold mb-2">
            When agentmail.to is a better fit
          </h2>
          <ul class="text-slate-400 text-sm space-y-2 list-disc list-inside leading-relaxed">
            <li>
              You only need{" "}
              <strong class="text-slate-200">1–3 free hobby inboxes</strong>{" "}
              indefinitely and want $0/mo ongoing spend.
            </li>
            <li>
              A &ldquo;Sent via AgentMail&rdquo; branding footer on outbound
              emails is acceptable for your prototype or personal project.
            </li>
            <li>
              Your team prefers a closed-source managed service and is already
              built around agentmail.to&apos;s client SDKs.
            </li>
          </ul>
        </div>
        <div class="rounded-xl border border-blue-500/30 bg-blue-500/[0.04] p-5">
          <h2 class="text-white font-semibold mb-2">
            When theagentmail.net wins
          </h2>
          <ul class="text-slate-300 text-sm space-y-2 list-disc list-inside leading-relaxed">
            <li>
              <strong class="text-white">4+ active inboxes:</strong> flat{" "}
              {planDetails.rental.priceDisplay}/mo prepaid avoids the $20/mo and
              $200/mo subscription jumps and halves extra-inbox cost ($1 vs $2).
            </li>
            <li>
              <strong class="text-white">Clean custom domains:</strong>{" "}
              <a
                href="/guides/custom-domains"
                class="text-blue-400 hover:text-blue-300"
              >
                ${planDetails.limits.customDomainMonthlyCostDollars}/mo per
                domain
              </a>{" "}
              (up to 5/org) with zero branding footer.
            </li>
            <li>
              <strong class="text-white">
                Open-source auditability &amp; self-hosting:
              </strong>{" "}
              100% MIT on GitHub with{" "}
              <code class="text-slate-200">deno task dev:mock</code> for offline
              CI and E2E QA tests.
            </li>
            <li>
              <strong class="text-white">
                Read-only MCP keys &amp; Hermes Marketplace:
              </strong>{" "}
              server-side <code class="text-slate-200">scope: "read"</code> keys,
              official Hermes Agent plugin, and USDC/crypto + card prepaid
              billing.
            </li>
          </ul>
        </div>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-12 space-y-4">
        <h2 class="text-2xl font-bold text-white">
          Connect Hermes Agent, Claude Code, or Cursor in one command
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Install directly from the official Hermes Agent Plugin Marketplace or
          point any Streamable HTTP MCP client at{" "}
          <code class="text-slate-200">https://api.theagentmail.net/mcp</code>{" "}
          with an account-scoped or server-side{" "}
          <code class="text-slate-200">scope: "read"</code> key:
        </p>
        <CodeBlock lang="bash" code={setupSnippet} />
        <p class="text-xs text-slate-500">
          See the{" "}
          <a
            href="/guides/hermes-openclaw"
            class="text-blue-400 hover:text-blue-300"
          >
            Hermes / OpenClaw guide
          </a>{" "}
          and{" "}
          <a href="/guides/mcp" class="text-blue-400 hover:text-blue-300">
            Remote MCP guide
          </a>{" "}
          for full setup instructions.
        </p>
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
          100% MIT open-source agent email, {planDetails.rental.priceDisplay}
          /mo flat.
        </h2>
        <p class="text-slate-400 text-sm mb-6">
          Start with a free 30-day mailbox or fund 5 mailbox-months with a{" "}
          {planDetails.topup.priceDisplay} card/USDC prepaid deposit. Also see{" "}
          <a
            href="/compare/agentmail-vs-resend"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Resend
          </a>
          ,{" "}
          <a
            href="/compare/agentmail-vs-mailosaur"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Mailosaur
          </a>
          , and{" "}
          <a
            href="/compare/agentmail-vs-mailslurp"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs MailSlurp
          </a>
          .
        </p>
        <div class="flex flex-wrap gap-3 justify-center">
          <a
            href={ctaHref}
            onClick={() => trackCta("Create an inbox →", "bottom")}
            class="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Create an inbox →
          </a>
          <a
            href="/pricing"
            class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            Full pricing
          </a>
          <a
            href="/self-host"
            class="px-6 py-3 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            Self-host guide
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
