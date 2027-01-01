import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const trackCta = captureCtaClick("guide_cta_clicked", "/guides/mcp");

const claudeCmd = `claude mcp add --transport http agentmail https://api.theagentmail.net/mcp \\
  --header "Authorization: Bearer am_..."`;

const jsonConfig = `{
  "mcpServers": {
    "agentmail": {
      "url": "https://api.theagentmail.net/mcp",
      "headers": {
        "Authorization": "Bearer am_..."
      }
    }
  }
}`;

const toolsList = [
  ["get_mailbox", "Account or Org", "Inspect mailbox address, status, expiration, and quota usage."],
  ["list_messages", "Account or Org", "List recent inbound and outbound messages, newest first."],
  ["get_message", "Account or Org", "Read full plain-text/HTML body, threading headers, and attachment metadata."],
  ["send_email", "Read & Send key", "Send email with threading headers (scanned in real time for spam/phishing; omitted on read-only keys)."],
  ["get_attachment_url", "Account or Org", "Generate a 1-hour signed download URL for an attachment."],
  ["list_webhooks", "Account or Org", "List inbound webhook subscriptions for delivered email and trial verification block notices (read-only)."],
  ["create_webhook / delete_webhook", "Org Read & Send", "Manage inbound HTTPS webhooks (restricted from account-scoped and read-only keys to prevent prompt-injected inbox forwarding)."],
  ["list_mailboxes / get_balance", "Org key only", "List organization mailboxes and check prepaid balance."],
  ["create_mailbox", "Org Read & Send", "Provision new mailboxes on @theagentmail.net or a verified custom domain from your prepaid balance."],
  ["list_domains", "Org key only", "List custom domains, verification status, and required DNS records."],
  ["add_domain / verify_domain / delete_domain", "Org Read & Send", "Register a custom domain ($1/mo per domain from balance), trigger DNS verification, or remove an unused domain (paid orgs)."],
] as const;

const mcpFaqs = [
  {
    q: "How do I connect Claude Code, Cursor, or OpenClaw to AgentMail's remote MCP server?",
    a: 'Point any Streamable HTTP MCP client at https://api.theagentmail.net/mcp with an Authorization: Bearer am_... header. In Claude Code, run claude mcp add --transport http agentmail https://api.theagentmail.net/mcp --header "Authorization: Bearer am_...". No local bridge or npm package is needed.',
  },
  {
    q: "Can I give an MCP agent read-only email access so it cannot send mail?",
    a: 'Yes. Create an account-scoped API key with Read-only scope ("scope": "read") in the dashboard or via API. AgentMail enforces read-only server-side on MCP: send_email is omitted from tools/list and write calls return 403 FORBIDDEN.',
  },
  {
    q: "Which MCP tools are exposed to account keys vs org keys?",
    a: "Account-scoped keys expose single-mailbox tools (get_mailbox, list_messages, get_message, send_email on read-write keys, get_attachment_url, list_webhooks) and cannot create forwarding webhooks or view other mailboxes. Org-scoped keys add list_mailboxes, create_mailbox, get_balance, create_webhook, delete_webhook, and custom domain tools.",
  },
  {
    q: "How much does AgentMail's remote MCP server cost?",
    a: "Remote MCP is included with every inbox. Your first @theagentmail.net mailbox is free for 30 days (no card required), then $1/month per active inbox and $1/month per custom domain from a $5 prepaid balance that never expires. You can also self-host the MIT-licensed server.",
  },
] as const;

const mcpFaqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: mcpFaqs.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
};

const relatedLinks = [
  {
    href: "/guides/hermes-openclaw",
    title: "Hermes Agent & OpenClaw Guide →",
    desc: "Official Hermes plugin, MCP config, and AgentSkill setup.",
  },
  {
    href: "/guides/e2e-email-testing",
    title: "E2E & QA Email Testing Guide →",
    desc: "Let Playwright, pytest, or coding agents verify OTPs and reset links.",
  },
  {
    href: "/compare/agentmail-vs-agentmail-to",
    title: "theagentmail.net vs agentmail.to →",
    desc: "Open-source MIT flat $1/mo pricing vs $20–$200/mo tiers.",
  },
  {
    href: "/pricing",
    title: "AgentMail Pricing →",
    desc: "Free 30-day inbox (no card), then $1/mo flat prepaid.",
  },
] as const;

export const GuideMcp = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-3xl mx-auto py-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(mcpFaqSchema) }}
      />

      <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
        MCP Integration Guide
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
        Remote MCP server for AI agent email.
      </h1>
      <p class="text-slate-400 text-lg leading-relaxed mb-6">
        Give Claude Code, Claude Desktop, Cursor, Windsurf, OpenCode, or
        OpenClaw a dedicated{" "}
        <span class="font-mono text-slate-200">@theagentmail.net</span>{" "}
        mailbox over Streamable HTTP MCP. No local bridge, no npm install, no
        DNS setup.
      </p>
      <div class="flex flex-wrap items-center gap-3 mb-8">
        <a
          href={ctaHref}
          onClick={() => trackCta("Get a free 30-day inbox →", "hero", "free")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Get a free 30-day inbox →
        </a>
        <a
          href={paidCtaHref}
          onClick={() => trackCta("Skip SMS ($5 prepaid)", "hero", "paid")}
          class="px-5 py-2.5 border border-emerald-500/50 hover:border-emerald-400 text-emerald-300 hover:text-emerald-200 font-medium rounded-lg transition-colors"
        >
          Skip SMS ({planDetails.topup.priceDisplay} prepaid)
        </a>
        <a
          href="/docs#mcp"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          MCP API reference
        </a>
        <a
          href="https://glama.ai/mcp/connectors/net.theagentmail/agentmail"
          target="_blank"
          rel="noopener noreferrer"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          Glama MCP Connector ↗
        </a>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          1. Create an inbox &amp; scoped API key
        </h2>
        <p class="text-slate-400 text-sm">
          Sign in at{" "}
          <a href={ctaHref} class="text-blue-400 hover:text-blue-300">
            theagentmail.net/app
          </a>
          , claim your free 30-day mailbox, click{" "}
          <span class="text-white font-medium">API Key</span> on that mailbox,
          and generate an account-scoped key (<code class="text-white">am_...</code>).
        </p>
        <h2 class="text-lg font-semibold text-white pt-2">
          2. Connect Claude Code in one command
        </h2>
        <CodeBlock lang="bash" code={claudeCmd} />
        <h2 class="text-lg font-semibold text-white pt-2">
          Or paste into Cursor / OpenCode / MCP JSON config
        </h2>
        <CodeBlock lang="json" code={jsonConfig} />
        <p class="text-slate-400 text-xs pt-1">
          Published in the Official MCP Registry as{" "}
          <code class="text-slate-200">net.theagentmail/agentmail</code> and
          listed on{" "}
          <a
            href="https://glama.ai/mcp/connectors/net.theagentmail/agentmail"
            target="_blank"
            rel="noopener noreferrer"
            class="text-blue-400 hover:text-blue-300 underline"
          >
            Glama MCP Connectors
          </a>{" "}
          (browse tools, inspect quality score, or test online via{" "}
          <a
            href="https://glama.ai/mcp/inspector"
            target="_blank"
            rel="noopener noreferrer"
            class="text-blue-400 hover:text-blue-300 underline"
          >
            Glama MCP Inspector
          </a>
          ).
        </p>
      </div>

      <div class="mb-10">
        <h2 class="text-2xl font-bold text-white mb-4">Available MCP tools</h2>
        <div class="overflow-x-auto rounded-xl border border-slate-700 bg-slate-900/50">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-300 font-medium">Tool</th>
                <th class="p-3.5 text-slate-300 font-medium">Scope</th>
                <th class="p-3.5 text-slate-300 font-medium">Description</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {toolsList.map(([name, scope, desc]) => (
                <tr key={name}>
                  <td class="p-3.5 font-mono text-xs text-blue-300">{name}</td>
                  <td class="p-3.5 text-xs text-slate-400 whitespace-nowrap">
                    {scope}
                  </td>
                  <td class="p-3.5 text-slate-300 text-xs">{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-800/40 p-6 mb-10">
        <h2 class="text-lg font-semibold text-white mb-2">
          Why scoped per-mailbox keys matter
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed">
          Incoming emails are untrusted input. Passing an account-scoped token
          to the remote MCP server guarantees your agent can only access its own
          single mailbox — it cannot list neighboring inboxes, create forwarding
          webhooks, read billing details, or touch your personal Gmail. For
          read-only pilots, select <span class="text-white font-medium">Read-only</span>{" "}
          (or pass <code class="text-white">{`"scope": "read"`}</code>) to also
          remove <code class="text-white">send_email</code> server-side.
        </p>
      </div>

      <div class="mb-10">
        <h2 class="text-xl font-semibold text-white mb-4">Common questions</h2>
        <div class="divide-y divide-slate-800 border-y border-slate-800">
          {mcpFaqs.map((f) => (
            <div key={f.q} class="py-4">
              <h3 class="text-slate-100 font-medium mb-1.5">{f.q}</h3>
              <p class="text-slate-400 text-sm leading-relaxed">{f.a}</p>
            </div>
          ))}
        </div>
      </div>

      <div class="mb-10">
        <h2 class="text-xl font-semibold text-white mb-4">
          Related Guides &amp; Comparisons
        </h2>
        <div class="grid sm:grid-cols-2 gap-3">
          {relatedLinks.map((item) => (
            <a
              key={item.href}
              href={item.href}
              class="rounded-xl border border-slate-700 bg-slate-900/50 hover:border-slate-500 p-4 transition-colors block"
            >
              <p class="text-blue-400 text-sm font-medium mb-1">{item.title}</p>
              <p class="text-slate-400 text-xs leading-relaxed">{item.desc}</p>
            </a>
          ))}
        </div>
      </div>

      <div class="flex flex-wrap gap-3">
        <a
          href={ctaHref}
          onClick={() => trackCta("Create a free inbox →", "bottom", "free")}
          class="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Create a free inbox →
        </a>
        <a
          href={paidCtaHref}
          onClick={() => trackCta("Skip SMS ($5 prepaid)", "bottom", "paid")}
          class="px-6 py-3 border border-emerald-500/50 hover:border-emerald-400 text-emerald-300 hover:text-emerald-200 font-medium rounded-lg transition-colors"
        >
          Skip SMS ({planDetails.topup.priceDisplay} prepaid)
        </a>
        <a
          href="/docs#mcp"
          class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 rounded-lg transition-colors"
        >
          Full API &amp; MCP docs
        </a>
        <a
          href="https://github.com/uriva/agentmail/blob/main/src/handlers/mcp.ts"
          target="_blank"
          rel="noopener noreferrer"
          class="px-6 py-3 border border-slate-700 hover:border-slate-500 text-slate-300 font-mono text-sm rounded-lg transition-colors"
        >
          Read mcp.ts source
        </a>
      </div>
    </div>
  );
};
