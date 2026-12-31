import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";
import { planDetails } from "../../src/planData.ts";

const trackCompareCtaClick = (label: string) => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("compare_cta_clicked", {
      path: "/compare",
      label,
      location: "hero",
    });
  }).catch(() => {});
};

const githubUrl = "https://github.com/uriva/agentmail";

const rows = [
  [
    "License & transparency",
    "100% open source (MIT)",
    "Closed-source SaaS",
    "DIY / varies",
  ],
  [
    "Self-hostable",
    "Yes (Cloudflare Workers + Resend)",
    "Enterprise BYO cloud only",
    "Manual DNS + SMTP/IMAP",
  ],
  [
    "Free tier",
    "1 mailbox free for 30 days (SMS check)",
    "3 free inboxes + 1 custom domain (branding footer, new-recipient ramp)",
    "Free on personal Gmail",
  ],
  [
    "Custom domains",
    "$1/mo per domain (up to 5/org, no branding footer, same $5 balance)",
    "1 free (with branding footer), $2/mo extra on $20+ plans",
    "Manual DNS + SPF/DKIM/MX",
  ],
  [
    "Paid pricing",
    "$1/mo per mailbox ($5 prepaid, never expires)",
    "Developer $20/mo (10 inboxes), Startup $200/mo (150), +$2/extra inbox",
    "$10–15/yr domain + email host",
  ],
  [
    "No-SMS / Crypto billing",
    "Skip SMS with $5 prepaid card or crypto (USDC)",
    "Card subscription on paid tiers",
    "Domain registrar billing",
  ],
  [
    "150 mailboxes / mo",
    "$150/mo (no platform fee)",
    "$200/mo Startup plan",
    "High DNS & warmup overhead",
  ],
  [
    "500 mailboxes / mo",
    "$500/mo flat",
    "$900/mo ($200 + 350 × $2)",
    "Deliverability firefighting",
  ],
  [
    "Security & read-only scope",
    "Real-time AI spam filter + server-side read-only API/MCP keys + local mock mode",
    "Account-level enforcement & recipient ramp",
    "None (domain gets burned)",
  ],
  [
    "Agent integrations",
    "Official Hermes plugin, Remote MCP (/mcp), REST API, webhooks, /llms.txt",
    "SDK, REST API & MCP",
    "IMAP/SMTP boilerplate",
  ],
] as const;

const scaleRows = [
  ["10 inboxes", "$10/mo", "$20/mo (Developer, 10 included)", "Save $10/mo"],
  [
    "100 inboxes",
    "$100/mo",
    "$200/mo (Developer + 90 × $2, or Startup)",
    "Save $100/mo",
  ],
  [
    "1,000 inboxes",
    "$1,000/mo",
    "$1,900/mo (Startup + 850 × $2)",
    "Save $900/mo",
  ],
] as const;

const alternatives = [
  {
    name: "agentmail.to",
    bestFor: "1–3 free closed-source hobby inboxes.",
    tradeoff: 'Free tier includes a "Sent via AgentMail" footer; paid plans jump to $20/mo (10) and $200/mo (150) + $2/extra. theagentmail.net stays flat at $1/mo with $1/mo custom domains.',
    href: "/compare/agentmail-vs-agentmail-to",
    cta: "Read theagentmail.net vs agentmail.to →",
  },
  {
    name: "Resend Inbound & Nylas",
    bestFor: "Building your own mailbox stack (Resend) or syncing users' existing Gmail/Outlook accounts via OAuth (Nylas).",
    tradeoff: "AgentMail runs on Resend underneath, adding isolated per-agent mailboxes, Remote MCP, signed webhooks, attachment URLs, and abuse guards at $1/mo flat.",
    href: "/compare/agentmail-vs-resend",
    cta: "Read AgentMail vs Resend & Nylas →",
  },
  {
    name: "Mailosaur",
    bestFor: "Dedicated QA/E2E email & SMS testing suites.",
    tradeoff: "Recurring closed-source QA subscriptions; AgentMail handles OTP and magic-link E2E tests for $1/mo prepaid with read-only CI keys.",
    href: "/compare/agentmail-vs-mailosaur",
    cta: "Read AgentMail vs Mailosaur →",
  },
  {
    name: "MailSlurp",
    bestFor: "QA teams needing SMS testing and official multi-language QA SDKs.",
    tradeoff: "Recurring QA subscription plans; AgentMail offers flat $1/mo prepaid inboxes, HMAC webhooks, Remote MCP, and MIT local mock mode (deno task dev:mock).",
    href: "/compare/agentmail-vs-mailslurp",
    cta: "Read AgentMail vs MailSlurp →",
  },
  {
    name: "Testmail.app",
    bestFor: "Receive-only QA tests using unlimited catch-all tags and GraphQL livequery.",
    tradeoff: "$9–$39+/mo subscriptions, receive-only, no native MCP; AgentMail adds two-way send + receive, custom domains, REST/webhooks/MCP, and $1/mo prepaid pricing.",
    href: "/compare/agentmail-vs-testmail",
    cta: "Read AgentMail vs Testmail.app →",
  },
] as const;

const guideLinks = [
  { href: "/guides/custom-domains", label: "Custom domains ($1/mo)" },
  { href: "/guides/e2e-email-testing", label: "E2E & QA email testing" },
  { href: "/guides/playwright-email-testing", label: "Playwright email testing" },
  {
    href: "/guides/gmail-alternative-for-ai-agents",
    label: "Gmail alternative for AI agents",
  },
  { href: "/guides/mcp", label: "Remote MCP server" },
  { href: "/guides/hermes-openclaw", label: "Hermes & OpenClaw" },
  { href: "/guides/python", label: "Python & LangGraph" },
  { href: "/self-host", label: "Self-hosting & local mock" },
] as const;

const faqs = [
  {
    q: "How is theagentmail.net different from agentmail.to?",
    a: "theagentmail.net (github.com/uriva/agentmail) is an independent, 100% MIT open-source email infrastructure for AI agents. For 1–3 hosted hobby inboxes, agentmail.to's free tier is cheaper. theagentmail.net wins when you want MIT open-source self-hosting, flat $1/mo prepaid pricing for mailboxes and custom domains (no branding footer, no $20/mo or $200/mo subscription jump), server-side read-only API/MCP keys, crypto (USDC) deposits, or the official Hermes Agent Marketplace plugin.",
  },
  {
    q: "Why does the free trial require phone verification and block OTP emails?",
    a: "Disposable burner abuse destroys shared email deliverability for everyone. Requiring phone verification for the 30-day free trial (or skipping SMS with a $5 prepaid card/USDC deposit, which gives 5 mailbox-months and never expires) keeps @theagentmail.net trusted by GitHub, Slack, Linear, and major inbox providers.",
  },
  {
    q: "Can I self-host AgentMail on my own domain?",
    a: "Yes. The entire backend, frontend, Durable Object security guards, and spam filter are MIT licensed on GitHub. Clone the repo, point EMAIL_DOMAIN at your domain on Resend, and deploy to Cloudflare Workers.",
  },
];

const compareFaqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faqs.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
};

export const Compare = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-4xl mx-auto py-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(compareFaqSchema) }}
      />

      <div class="mb-10">
        <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
          Compare · AgentMail Alternatives
        </p>
        <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
          AgentMail Alternatives: theagentmail.net vs agentmail.to, Mailosaur,
          MailSlurp &amp; Resend.
        </h1>
        <p class="text-slate-400 text-lg max-w-3xl leading-relaxed">
          Comparing AgentMail alternatives for AI agents and E2E email testing?
          Open-source AgentMail at{" "}
          <span class="font-mono text-slate-200">theagentmail.net</span> (MIT)
          costs{" "}
          <strong class="text-white">
            {planDetails.rental.priceDisplay}/mo prepaid
          </strong>{" "}
          ({planDetails.topup.priceDisplay} minimum, no subscription) instead of
          $20–$100+/mo SaaS tiers from agentmail.to, Mailosaur, MailSlurp, or
          DIY Resend stacks.
        </p>
        <div class="flex flex-wrap items-center gap-3 mt-6">
          <a
            href={ctaHref}
            onClick={() => trackCompareCtaClick("Create a free inbox →")}
            class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Create a free inbox →
          </a>
          <a
            href={paidCtaHref}
            onClick={() => trackCompareCtaClick("Skip SMS ($5 prepaid)")}
            class="px-5 py-2.5 border border-emerald-500/50 hover:border-emerald-400 text-emerald-300 hover:text-emerald-200 font-medium rounded-lg transition-colors"
          >
            Skip SMS ({planDetails.topup.priceDisplay} prepaid)
          </a>
          <a
            href="/pricing"
            class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            See $1/mo pricing
          </a>
        </div>
      </div>

      <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60 mb-12">
        <table class="w-full text-left border-collapse text-sm">
          <thead>
            <tr class="border-b border-slate-700 bg-slate-800/60">
              <th class="p-4 text-slate-400 font-medium">Feature</th>
              <th class="p-4 text-blue-400 font-semibold">
                AgentMail (theagentmail.net)
              </th>
              <th class="p-4 text-slate-300 font-medium">agentmail.to</th>
              <th class="p-4 text-slate-400 font-medium">
                DIY (Gmail / own domain)
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800">
            {rows.map(([label, ours, competitor, diy]) => (
              <tr key={label} class="hover:bg-slate-800/30">
                <td class="p-4 text-slate-300 font-medium">{label}</td>
                <td class="p-4 text-white font-medium">{ours}</td>
                <td class="p-4 text-slate-400">{competitor}</td>
                <td class="p-4 text-slate-400">{diy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div class="grid sm:grid-cols-3 gap-4 mb-12">
        <div class="rounded-xl border border-slate-700 bg-slate-800/40 p-5">
          <h2 class="text-white font-semibold mb-2">No platform tax</h2>
          <p class="text-slate-400 text-sm leading-relaxed">
            Pay {planDetails.rental.priceDisplay}/mo per active mailbox from a{" "}
            {planDetails.topup.priceDisplay} prepaid balance that never expires.
            Run 1 agent or 500 without jumping to a $200/mo plan.
          </p>
        </div>
        <div class="rounded-xl border border-slate-700 bg-slate-800/40 p-5">
          <h2 class="text-white font-semibold mb-2">MIT open source</h2>
          <p class="text-slate-400 text-sm leading-relaxed">
            Audit every line of the worker, webhook verification, and spam
            filter on GitHub. Start hosted on{" "}
            <span class="font-mono text-slate-200">@theagentmail.net</span> and
            self-host whenever you want.
          </p>
        </div>
        <div class="rounded-xl border border-slate-700 bg-slate-800/40 p-5">
          <h2 class="text-white font-semibold mb-2">Built-in abuse guard</h2>
          <p class="text-slate-400 text-sm leading-relaxed">
            Every outbound email is scanned in real time for phishing and spam
            blasts before leaving the server, protecting deliverability for
            legitimate agent workflows.
          </p>
        </div>
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-2">
          10 / 100 / 1,000 inbox pricing math
        </h2>
        <p class="text-slate-400 text-sm mb-4">
          Compare flat {planDetails.rental.priceDisplay}/mo prepaid pricing on{" "}
          <span class="font-mono text-slate-200">theagentmail.net</span> against{" "}
          <span class="font-mono text-slate-200">agentmail.to</span>. See the
          full breakdown in{" "}
          <a
            href="/compare/agentmail-vs-resend"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Resend vs Nylas
          </a>
          .
        </p>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Scale</th>
                <th class="p-3.5 text-blue-400 font-semibold">
                  theagentmail.net
                </th>
                <th class="p-3.5 text-slate-300 font-medium">agentmail.to</th>
                <th class="p-3.5 text-emerald-400 font-medium">Savings</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {scaleRows.map(([scale, ours, theirs, savings]) => (
                <tr key={scale} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-200 font-medium">{scale}</td>
                  <td class="p-3.5 text-white font-semibold">{ours}</td>
                  <td class="p-3.5 text-slate-400">{theirs}</td>
                  <td class="p-3.5 text-emerald-400 font-medium">{savings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-4">
          How AgentMail compares to alternatives
        </h2>
        <div class="grid sm:grid-cols-2 gap-4">
          {alternatives.map((alt) => (
            <div
              key={alt.name}
              class="rounded-xl border border-slate-700 bg-slate-900/60 p-5 flex flex-col"
            >
              <h3 class="text-white font-semibold mb-1.5">{alt.name}</h3>
              <p class="text-slate-300 text-xs leading-relaxed mb-2">
                <strong>Best for:</strong> {alt.bestFor}
              </p>
              <p class="text-slate-400 text-xs leading-relaxed mb-3 flex-1">
                {alt.tradeoff}
              </p>
              <a
                href={alt.href}
                class="text-blue-400 hover:text-blue-300 text-xs font-medium"
              >
                {alt.cta}
              </a>
            </div>
          ))}
        </div>
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-3">
          Implementation guides
        </h2>
        <div class="flex flex-wrap gap-2">
          {guideLinks.map((g) => (
            <a
              key={g.href}
              href={g.href}
              class="px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900/60 hover:border-slate-500 text-slate-300 hover:text-white text-xs font-medium transition-colors"
            >
              {g.label} →
            </a>
          ))}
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
          Give your agent an inbox in 2 minutes
        </h2>
        <p class="text-slate-400 text-sm mb-6">
          1 mailbox free for 30 days, then $1/mo. Or point your agent at{" "}
          <a
            href="https://theagentmail.net/llms.txt"
            class="text-blue-400 hover:text-blue-300 font-mono"
          >
            /llms.txt
          </a>
          .
        </p>
        <div class="flex flex-wrap gap-3 justify-center">
          <a
            href={ctaHref}
            class="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Create an inbox →
          </a>
          <a
            href="/docs"
            class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            Read API docs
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
