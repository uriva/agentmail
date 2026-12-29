import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { getPosthog } from "./posthog.ts";

const trackCta = (label: string, location: string) => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("guide_cta_clicked", {
      path: "/guides/gmail-alternative-for-ai-agents",
      label,
      location,
    });
  }).catch(() => {});
};

const claudeMcpSnippet = `# Connect Claude Code directly to your agent's inbox (zero local install)
claude mcp add --transport http agentmail https://api.theagentmail.net/mcp \\
  --header "Authorization: Bearer $AGENTMAIL_KEY"

# Or add to Cursor / OpenCode / Windsurf MCP config:
# {
#   "mcpServers": {
#     "agentmail": {
#       "url": "https://api.theagentmail.net/mcp",
#       "headers": { "Authorization": "Bearer am_..." }
#     }
#   }
# }`;

const curlSnippet = `# 1. Create a dedicated mailbox (org key)
curl -X POST https://api.theagentmail.net/v1/accounts \\
  -H "Authorization: Bearer $AGENTMAIL_ORG_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"address": "ops-agent@theagentmail.net", "displayName": "Ops Agent"}'

# 2. Mint a single-mailbox API key (pass "scope": "read" for read-only)
curl -X POST https://api.theagentmail.net/v1/accounts/ACCOUNT_ID/api-keys \\
  -H "Authorization: Bearer $AGENTMAIL_ORG_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "ops-runtime", "scope": "read_write"}'

# 3. Send an email using the scoped account key (am_...)
curl -X POST https://api.theagentmail.net/v1/messages \\
  -H "Authorization: Bearer $AGENTMAIL_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "to": ["team@yourcompany.com"],
    "subject": "Nightly sync summary",
    "text": "Processed 42 records with zero errors."
  }'

# 4. Read inbox messages & full body (bodyText / bodyHtml)
curl https://api.theagentmail.net/v1/messages \\
  -H "Authorization: Bearer $AGENTMAIL_KEY"

curl https://api.theagentmail.net/v1/messages/MESSAGE_ID \\
  -H "Authorization: Bearer $AGENTMAIL_KEY"`;

const pythonSnippet = `import os
import requests

API = "https://api.theagentmail.net"
HEADERS = {"Authorization": f"Bearer {os.environ['AGENTMAIL_KEY']}"}

# Send an email from your agent's dedicated inbox
requests.post(
    f"{API}/v1/messages",
    headers=HEADERS,
    json={
        "to": ["you@yourcompany.com"],
        "subject": "Agent report ready",
        "text": "Summary attached in the dashboard.",
    },
    timeout=15,
).raise_for_status()

# Read inbound replies (no OAuth token refresh, no IMAP polling loops)
messages = requests.get(f"{API}/v1/messages", headers=HEADERS, timeout=15).json()["data"]
for m in messages[:5]:
    if m["direction"] == "inbound":
        full = requests.get(
            f"{API}/v1/messages/{m['id']}", headers=HEADERS, timeout=15
        ).json()["data"]
        print(full["from"], full["subject"], full["bodyText"])`;

const failureModes = [
  {
    title: "Account suspension on automated login",
    detail:
      "Google flags headless browsers, datacenter IPs, and non-human signup patterns. Fresh Gmail accounts created for agents routinely hit phone re-verification loops or silent suspension right when an automation starts relying on them.",
  },
  {
    title: "OAuth consent walls & 7-day token expiry",
    detail:
      "Gmail API scopes (gmail.readonly, gmail.send) are classified as Restricted. Apps left in Testing expire refresh tokens every 7 days; moving to Production requires Google verification and CASA Tier 2 security assessment.",
  },
  {
    title: "App Password deprecation & 2FA lockouts",
    detail:
      "App Passwords require 2-Step Verification, are disabled by policy in many Google Workspace domains, and still leave you maintaining brittle IMAP/SMTP polling connections.",
  },
  {
    title: "Prompt-injection blast radius",
    detail:
      "Handing an AI agent credentials to a human Gmail account exposes years of billing emails, password resets, and private threads. One malicious inbound email can trigger unauthorized reads or sends across the entire account.",
  },
] as const;

const comparisonRows = [
  [
    "Authentication",
    "Static Bearer API key (am_...) scoped to 1 inbox",
    "OAuth 2.0 refresh dance or 2FA App Password",
  ],
  [
    "Read-only isolation",
    'Server-side scope: "read" (403 on sends/writes & MCP)',
    "OAuth scope requires app review; App Passwords are full-access",
  ],
  [
    "Inbound delivery",
    "Real-time HMAC-SHA256 webhooks + REST + Remote MCP",
    "IMAP polling or Google Cloud Pub/Sub watch setup",
  ],
  [
    "Custom domains",
    "$1/mo per domain (up to 5/org, DKIM/SPF/MX via API)",
    "Google Workspace per-seat subscription ($7+/seat/mo)",
  ],
  [
    "Per-agent cost",
    "1 free 30d trial, then $1/mo flat ($5 prepaid, never expires)",
    "Free personal accounts risk suspension; Workspace bills per seat",
  ],
  [
    "Self-hosting",
    "100% MIT open source (Cloudflare Workers + local mock)",
    "Proprietary, closed source",
  ],
] as const;

const faqs = [
  {
    q: "Why did my AI agent's Gmail account get suspended?",
    a: "Consumer Gmail accounts are built for interactive human use. Logging in from cloud VMs, running automated IMAP/SMTP loops, or creating accounts specifically for bots trips Google's anti-abuse systems and leads to phone-verification locks or permanent suspension. Dedicated API mailboxes avoid consumer login flows entirely.",
  },
  {
    q: "Can my agent use our own domain instead of @theagentmail.net?",
    a: "Yes. On paid accounts ($5 minimum prepaid deposit), you can connect up to 5 custom domains or subdomains (e.g. agents.yourdomain.com) for $1/mo per domain from the same prepaid balance. Using a subdomain avoids touching your root domain's Google Workspace or Microsoft 365 MX records.",
  },
  {
    q: "How do I stop a prompt-injected agent from sending spam from its inbox?",
    a: 'Two layers: first, give read-only agents an account-scoped key with scope: "read" so the server returns 403 FORBIDDEN on POST /v1/messages and omits send_email from MCP. Second, every outbound message on @theagentmail.net is checked by a real-time spam/phishing filter, and account-scoped MCP keys cannot register forwarding webhooks.',
  },
  {
    q: "Can the agent receive signup codes and service verification emails?",
    a: "Free 30-day trial mailboxes include normal email and webhooks while blocking inbound signup/OTP verification emails to prevent burner abuse. Adding the $5 minimum prepaid balance (5 mailbox-months at $1/mo, never expires, card or USDC) unlocks all verification, OTP, and activation emails immediately.",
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

export const GuideGmailAlternative = () => {
  const { user } = useAuth();
  const ctaHref = user ? "/app" : "/login";

  return (
    <div class="max-w-3xl mx-auto py-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
        Gmail Alternative for AI Agents
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
        Dedicated email for AI agents — without Gmail OAuth walls or
        suspensions.
      </h1>
      <p class="text-slate-400 text-lg leading-relaxed mb-6">
        If your agent&apos;s Gmail account just got suspended, hit a 7-day OAuth
        token expiry, or got locked behind 2FA and App Password restrictions,
        switch it to a dedicated{" "}
        <span class="font-mono text-slate-200">@theagentmail.net</span> or
        custom-domain inbox over REST, HMAC webhooks, or hosted Remote MCP —{" "}
        <strong class="text-white">
          {planDetails.rental.priceDisplay}/mo prepaid
        </strong>{" "}
        and MIT open source.
      </p>

      <div class="flex flex-wrap items-center gap-3 mb-8">
        <a
          href={ctaHref}
          onClick={() => trackCta("Get free inbox →", "hero")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Get free inbox →
        </a>
        <a
          href="/guides/mcp"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Remote MCP guide
        </a>
        <a
          href="/docs"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          API reference
        </a>
      </div>

      <div class="mb-10">
        <h2 class="text-xl font-semibold text-white mb-4">
          Why Gmail breaks when you attach an AI agent to it
        </h2>
        <div class="grid sm:grid-cols-2 gap-4">
          {failureModes.map((item) => (
            <div
              key={item.title}
              class="rounded-xl border border-slate-700 bg-slate-900/60 p-5"
            >
              <h3 class="text-white font-semibold text-sm mb-1.5">
                {item.title}
              </h3>
              <p class="text-slate-400 text-xs leading-relaxed">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-8 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">How AgentMail works instead:</strong> Each
        agent gets its own isolated mailbox (
        <code class="text-slate-200">agent@theagentmail.net</code> or{" "}
        <code class="text-slate-200">agent@agents.yourdomain.com</code>) and a
        single-mailbox Bearer key (<code class="text-slate-200">am_...</code>).
        Start with 1 free {planDetails.limits.trialDays}-day inbox, then pay{" "}
        {planDetails.rental.priceDisplay}/mo per active mailbox from a{" "}
        {planDetails.topup.priceDisplay} prepaid balance that never expires
        ({planDetails.limits.paid.sendsPerMonth.toLocaleString()} sends &amp;{" "}
        {planDetails.limits.paid.receivesPerMonth.toLocaleString()} receives/mo,
        200/day cap; signup/OTP emails unlock immediately with the{" "}
        {planDetails.topup.priceDisplay} deposit).
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          1. Connect Claude Code or Cursor via Remote MCP
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Point any Streamable HTTP MCP client at{" "}
          <code class="text-slate-200">https://api.theagentmail.net/mcp</code>{" "}
          with an account-scoped key. Pass a{" "}
          <code class="text-slate-200">scope: "read"</code> key to remove{" "}
          <code class="text-slate-200">send_email</code> server-side:
        </p>
        <CodeBlock lang="bash" code={claudeMcpSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          2. Provision, send, and read with curl
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          No OAuth client secrets, no token refresh cron jobs. Create an inbox
          with your org key, mint a scoped key for the agent, and call standard
          REST endpoints:
        </p>
        <CodeBlock lang="bash" code={curlSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          3. Send and read from Python (no Google SDK)
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Plain <code class="text-slate-200">requests</code> against{" "}
          <code class="text-slate-200">/v1/messages</code>. Need push delivery
          instead of polling? Register an HTTPS webhook via{" "}
          <code class="text-slate-200">POST /v1/webhooks</code> (signed with{" "}
          <code class="text-slate-200">X-AgentMail-Signature-256</code> and
          retried up to 3 times with exponential backoff):
        </p>
        <CodeBlock lang="python" code={pythonSnippet} />
      </div>

      <div class="mb-10">
        <h2 class="text-xl font-semibold text-white mb-4">
          Gmail vs AgentMail for autonomous agents
        </h2>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Dimension</th>
                <th class="p-3.5 text-blue-400 font-semibold">AgentMail</th>
                <th class="p-3.5 text-slate-300 font-medium">
                  Gmail / Google Workspace
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([label, ours, gmail]) => (
                <tr key={label}>
                  <td class="p-3.5 text-slate-300 font-medium">{label}</td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{gmail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
          Give your agent its own inbox in under 2 minutes.
        </h2>
        <p class="text-slate-400 text-sm mb-5">
          1 mailbox free for {planDetails.limits.trialDays} days (no card), then{" "}
          {planDetails.rental.priceDisplay}/mo flat prepaid — or self-host the
          MIT repo with <code class="text-slate-200">deno task dev:mock</code>.
        </p>
        <div class="flex flex-wrap gap-3">
          <a
            href={ctaHref}
            onClick={() => trackCta("Get free inbox →", "bottom")}
            class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Get free inbox →
          </a>
          <a
            href="/guides/custom-domains"
            class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
          >
            Custom domains ($1/mo)
          </a>
          <a
            href="/guides/python"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            Python &amp; LangGraph guide
          </a>
          <a
            href="/self-host"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            Self-host &amp; local mock
          </a>
          <a
            href="/pricing"
            class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
          >
            Pricing
          </a>
        </div>
      </div>
    </div>
  );
};
