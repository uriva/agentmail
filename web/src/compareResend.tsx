import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const githubUrl = "https://github.com/uriva/agentmail";
const trackCta = captureCtaClick(
  "compare_cta_clicked",
  "/compare/agentmail-vs-resend",
);

const mcpQuickstart = `claude mcp add --transport http agentmail https://api.theagentmail.net/mcp \\
  --header "Authorization: Bearer am_..."`;

const comparisonRows = [
  [
    "Primary job",
    "Turnkey per-agent hosted mailboxes + MCP",
    "Transactional send API + inbound receiving primitive",
    "Enterprise unified mail / calendar / contacts API",
    "Hosted closed-source agent email SaaS",
  ],
  [
    "Open source / self-host",
    "100% MIT (Cloudflare Workers + Resend)",
    "Proprietary SaaS (API only)",
    "Proprietary SaaS",
    "Closed source (BYO cloud on enterprise)",
  ],
  [
    "Mailbox state & threading",
    "Built in (REST + dashboard + attachments)",
    "Build your own DB, threads & attachment storage",
    "Syncs connected user mailboxes (OAuth / IMAP)",
    "Built in",
  ],
  [
    "Remote MCP server",
    "Built in (/mcp, Streamable HTTP, zero install)",
    "None built in (DIY wrapper)",
    "Varies / check Nylas docs",
    "SDK, REST API & MCP",
  ],
  [
    "Read-only scoped keys",
    "Server-side scope: \"read\" for REST & MCP (403 on writes)",
    "Send/full-access API keys",
    "App/grant-level credentials",
    "Account-level enforcement & recipient ramp",
  ],
  [
    "Inbound webhooks",
    "HMAC-SHA256 signed (up to 5/mailbox, 3 retries)",
    "Svix inbound webhooks (you persist & fan out)",
    "Webhook notifications on synced accounts",
    "Built in",
  ],
  [
    "Custom domains",
    "$1/mo per domain (up to 5/org, zero branding footer)",
    "Included in your Resend plan (DNS setup via Resend)",
    "Uses customer's connected email domain",
    "1 free (with branding footer), $2/mo extra on $20+ plans",
  ],
  [
    "Pricing model",
    "1 free 30d, then $1/mo/inbox ($5 prepaid, never expires)",
    "Usage-based email volume (see resend.com/pricing)",
    "Custom / per-connected-account (see nylas.com/pricing)",
    "3 free (footer), Developer $20/mo (10), Startup $200/mo (150), +$2/extra",
  ],
  [
    "Local mock / CI testing",
    "deno task dev:mock (zero external creds)",
    "No mailbox mock server",
    "Sandbox testing",
    "Hosted test inboxes",
  ],
] as const;

const scaleRows = [
  [
    "10 inboxes",
    "$10/mo",
    "$20/mo (Developer plan, 10 included)",
    "Save $10/mo ($120/yr)",
  ],
  [
    "100 inboxes",
    "$100/mo",
    "$200/mo (Developer + 90 × $2, or Startup tier)",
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
    q: "Does AgentMail (theagentmail.net) compete with Resend or run on it?",
    a: "AgentMail runs on Resend for email delivery and inbound receiving. Think of Resend as the raw transport layer — great if you already have a database, mailbox isolation, attachment storage, abuse filtering, webhook fan-out, and an MCP server. AgentMail wraps that transport into turnkey per-agent mailboxes with Remote MCP (/mcp), server-side read-only keys, a dashboard, and flat $1/mo prepaid billing — and it's 100% MIT open source so you can self-host it on your own Resend account anytime.",
  },
  {
    q: "How much does AgentMail cost at 10, 100, or 1,000 inboxes?",
    a: "theagentmail.net charges a flat $1/mo per active mailbox from a $5 minimum prepaid balance that never expires (zero platform fee). That works out to $10/mo for 10 inboxes, $100/mo for 100 inboxes, and $1,000/mo for 1,000 inboxes. By comparison, agentmail.to prices Developer at $20/mo (10 inboxes), Startup at $200/mo (150 inboxes), and $2 per extra inbox — which is $20/mo for 10, $200/mo for 100, and $1,900/mo for 1,000 inboxes.",
  },
  {
    q: "When should I pick Resend directly instead of AgentMail?",
    a: "Pick Resend directly when you are sending app transactional emails (receipts, notifications, digests) from one product domain and don't need isolated per-agent mailboxes, a dashboard, Remote MCP tools, or scoped read-only agent keys. Pick AgentMail when you want each AI agent or QA runner to get a ready-to-use inbox in 2 minutes without building mailbox infrastructure yourself.",
  },
  {
    q: "When should I pick Nylas instead of AgentMail?",
    a: "Pick Nylas when your app needs to connect to your users' existing Gmail, Outlook, or Exchange accounts via OAuth and sync their calendar or contacts alongside email. Pick AgentMail when you are provisioning brand-new dedicated mailboxes owned by your AI agents on @theagentmail.net or your own custom domain.",
  },
  {
    q: "Can I migrate from hosted AgentMail to my own Resend account later?",
    a: "Yes. Every piece of AgentMail is MIT licensed on GitHub (uriva/agentmail). You can start hosted at $1/mo with zero DNS work, or self-host the exact same Cloudflare Workers + InstantDB + Resend stack on your own domain and credentials whenever you need custom residency or volume.",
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

export const CompareResend = () => {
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
          Compare · AgentMail vs Resend vs Nylas
        </p>
        <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
          AgentMail vs Resend: transport primitive vs turnkey agent mailboxes.
        </h1>
        <p class="text-slate-400 text-lg max-w-3xl leading-relaxed">
          Honest answer: <span class="font-mono text-slate-200">theagentmail.net</span>{" "}
          actually <strong class="text-white">runs on Resend</strong> for email
          delivery. Resend gives you the raw send/receive API; AgentMail turns
          it into isolated per-agent mailboxes with Remote MCP (
          <code class="text-slate-200">/mcp</code>), signed webhooks, server-side
          read-only keys, attachment storage, abuse guards, and flat{" "}
          {planDetails.rental.priceDisplay}/mo prepaid pricing.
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
            href="/self-host"
            class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            Self-host on Resend
          </a>
        </div>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-10 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">Short version:</strong> Use{" "}
        <strong class="text-white">Resend</strong> if you want to build mailbox
        infrastructure yourself. Use <strong class="text-white">Nylas</strong>{" "}
        if you need OAuth access to users&apos; existing Gmail/Outlook accounts,
        calendars, and contacts. Use{" "}
        <strong class="text-white">agentmail.to</strong> if you want 1–3 free
        closed-source hobby inboxes. Use{" "}
        <strong class="text-white">AgentMail (theagentmail.net)</strong> if
        you want MIT open-source agent mailboxes, Remote MCP, read-only keys,
        and flat {planDetails.rental.priceDisplay}/mo scaling.
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-4">
          Side-by-side: AgentMail vs Resend vs Nylas vs agentmail.to
        </h2>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Dimension</th>
                <th class="p-3.5 text-blue-400 font-semibold">
                  theagentmail.net
                </th>
                <th class="p-3.5 text-slate-300 font-medium">Resend</th>
                <th class="p-3.5 text-slate-300 font-medium">Nylas</th>
                <th class="p-3.5 text-slate-300 font-medium">agentmail.to</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([dim, ours, resend, nylas, other]) => (
                <tr key={dim} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-300 font-medium whitespace-nowrap">
                    {dim}
                  </td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{resend}</td>
                  <td class="p-3.5 text-slate-400">{nylas}</td>
                  <td class="p-3.5 text-slate-400">{other}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-slate-500 mt-2">
          Competitor pricing reflects published tiers at the time of writing:
          check resend.com/pricing and nylas.com/pricing for current quotes.
        </p>
      </div>

      <div class="mb-12">
        <h2 class="text-2xl font-bold text-white mb-2">
          Pricing math at 10, 100, and 1,000 inboxes
        </h2>
        <p class="text-slate-400 text-sm mb-4">
          Flat {planDetails.rental.priceDisplay}/mo per active mailbox from a{" "}
          {planDetails.topup.priceDisplay} prepaid balance (never expires, zero
          monthly platform fee) vs{" "}
          <span class="font-mono text-slate-300">agentmail.to</span>&apos;s
          published Developer ($20/mo for 10), Startup ($200/mo for 150), and
          +$2/extra inbox pricing.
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
                <th class="p-3.5 text-emerald-400 font-medium">Difference</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {scaleRows.map(([count, ours, theirs, diff]) => (
                <tr key={count} class="hover:bg-slate-800/30">
                  <td class="p-3.5 text-slate-200 font-medium">{count}</td>
                  <td class="p-3.5 text-white font-semibold">{ours}</td>
                  <td class="p-3.5 text-slate-400">{theirs}</td>
                  <td class="p-3.5 text-emerald-400 font-medium">{diff}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-xs text-slate-500 mt-2">
          Resend and Nylas are omitted from the inbox-count math because Resend
          prices by email volume (you build mailbox storage yourself) and Nylas
          uses custom/per-connected-account pricing.
        </p>
      </div>

      <div class="grid md:grid-cols-2 gap-4 mb-12">
        <div class="rounded-xl border border-slate-700 bg-slate-900/60 p-5">
          <h2 class="text-white font-semibold mb-2">
            What you skip by not rolling Resend Inbound DIY
          </h2>
          <ul class="text-slate-400 text-sm space-y-1.5 list-disc list-inside">
            <li>Per-agent mailbox &amp; thread schema + dashboard UI</li>
            <li>Signed attachment storage with 1-hour download URLs</li>
            <li>HMAC-SHA256 webhook fan-out with 3 exponential-backoff retries</li>
            <li>Remote Streamable HTTP MCP server with read-only scope</li>
            <li>Real-time AI outbound spam guard &amp; SSRF protection</li>
          </ul>
        </div>
        <div class="rounded-xl border border-slate-700 bg-slate-900/60 p-5">
          <h2 class="text-white font-semibold mb-2">
            Connect an agent in one command
          </h2>
          <p class="text-slate-400 text-sm mb-3">
            Start hosted with a free 30-day mailbox (or skip SMS with a{" "}
            {planDetails.topup.priceDisplay} card/USDC deposit), then attach
            Remote MCP:
          </p>
          <CodeBlock code={mcpQuickstart} />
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
          Built on Resend. Ready for agents in 2 minutes.
        </h2>
        <p class="text-slate-400 text-sm mb-6">
          Start free for 30 days, then $1/mo per mailbox. Or explore{" "}
          <a
            href="/guides/custom-domains"
            class="text-blue-400 hover:text-blue-300"
          >
            $1/mo custom domains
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
            href="/self-host"
            class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            Self-host on Resend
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
