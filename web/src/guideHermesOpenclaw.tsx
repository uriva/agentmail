import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const trackCta = captureCtaClick(
  "guide_cta_clicked",
  "/guides/hermes-openclaw",
);

const hermesPluginInstall = `# Install the official plugin from the Hermes Plugin Marketplace
hermes plugins install theagentmail`;

const hermesYaml = `# ~/.hermes/config.yaml
mcp_servers:
  agentmail:
    url: https://api.theagentmail.net/mcp
    headers:
      Authorization: "Bearer \${AGENTMAIL_KEY}"`;

const skillsInstall = `# Install the AgentSkill in Hermes Agent, OpenClaw, Claude Code, or Cursor
npx skills add uriva/agentmail --skill theagentmail`;

const hermesWellKnown = `# Or install directly from theagentmail.net well-known skills endpoint
hermes skills install https://theagentmail.net`;

export const GuideHermesOpenclaw = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-3xl mx-auto py-6">
      <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
        Hermes Agent &amp; OpenClaw Guide
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
        Give Hermes Agent or OpenClaw a real email inbox.
      </h1>
      <p class="text-slate-400 text-lg leading-relaxed mb-6">
        Connect your persistent personal agent to a dedicated{" "}
        <span class="font-mono text-slate-200">@theagentmail.net</span>{" "}
        mailbox with our official{" "}
        <a
          href="https://hermes-agent.nousresearch.com/marketplace/theagentmail"
          target="_blank"
          rel="noopener noreferrer"
          class="text-blue-400 hover:text-blue-300"
        >
          Hermes Plugin Marketplace
        </a>{" "}
        plugin, Streamable HTTP MCP, or standard AgentSkill. Scoped per-mailbox
        keys, real-time AI spam filtering, $1/month flat, 100% MIT open source.
      </p>
      <div class="flex flex-wrap items-center gap-3 mb-8">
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
          href="/guides/mcp"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Remote MCP guide
        </a>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-5">
        <div>
          <h2 class="text-lg font-semibold text-white mb-2">
            1. Mint an account-scoped API key
          </h2>
          <p class="text-slate-400 text-sm">
            Create your free 30-day inbox at{" "}
            <a
              href={ctaHref}
              onClick={() => trackCta("theagentmail.net/app", "inline")}
              class="text-blue-400 hover:text-blue-300"
            >
              theagentmail.net/app
            </a>
            , click <span class="text-white font-medium">API Key</span> on that
            mailbox, and save the <code class="text-white">am_...</code>{" "}
            key. Account-scoped keys can only read and send from that one
            mailbox.
          </p>
        </div>

        <div>
          <h2 class="text-lg font-semibold text-white mb-2">
            2. Hermes Agent: official Marketplace plugin (recommended)
          </h2>
          <p class="text-slate-400 text-sm mb-3">
            Install the zero-dependency Python plugin straight from the{" "}
            <a
              href="https://hermes-agent.nousresearch.com/marketplace/theagentmail"
              target="_blank"
              rel="noopener noreferrer"
              class="text-blue-400 hover:text-blue-300"
            >
              Hermes Plugin Marketplace
            </a>{" "}
            and paste your <code class="text-white">AGENTMAIL_API_KEY</code>{" "}
            when prompted. Gives Hermes 8 native mailbox tools plus a{" "}
            <code class="text-white">pre_tool_call</code> approval prompt before
            creating persistent webhooks:
          </p>
          <CodeBlock lang="bash" code={hermesPluginInstall} />
        </div>

        <div>
          <h2 class="text-lg font-semibold text-white mb-2">
            3. Or connect via Streamable HTTP remote MCP
          </h2>
          <p class="text-slate-400 text-sm mb-3">
            Prefer MCP instead of a plugin? Add six lines to{" "}
            <code class="text-white">~/.hermes/config.yaml</code> (exporting{" "}
            <code class="text-white">AGENTMAIL_KEY</code>) to connect directly
            to our remote MCP endpoint:
          </p>
          <CodeBlock lang="yaml" code={hermesYaml} />
        </div>

        <div>
          <h2 class="text-lg font-semibold text-white mb-2">
            4. OpenClaw / Claude Code / Cursor: install the AgentSkill
          </h2>
          <p class="text-slate-400 text-sm mb-3">
            Prefer skill-driven HTTP calls or webhooks? Install the{" "}
            <code class="text-white">theagentmail</code> skill from GitHub or
            our well-known endpoint:
          </p>
          <CodeBlock lang="bash" code={skillsInstall} className="mb-3" />
          <CodeBlock lang="bash" code={hermesWellKnown} />
        </div>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-800/40 p-6 mb-8">
        <h2 class="text-lg font-semibold text-white mb-2">
          Built for persistent autonomous agents
        </h2>
        <ul class="text-slate-300 text-sm space-y-2 list-disc list-inside">
          <li>
            Exact reply threading (<code class="text-white">inReplyTo</code> +{" "}
            <code class="text-white">references</code>) so Gmail and Outlook
            keep conversations in one thread.
          </li>
          <li>
            HMAC-SHA256 signed <code class="text-white">email.received</code>{" "}
            webhooks for event-driven agent wakes without IMAP polling.
          </li>
          <li>
            $1/month per active mailbox ($5 prepaid balance never expires) vs
            $200/mo platform tiers. Full OTP/verification delivery unlocks with
            your first $5 deposit.
          </li>
        </ul>
      </div>

      <div class="flex flex-wrap gap-3">
        <a
          href={ctaHref}
          onClick={() => trackCta("Create a free inbox →", "bottom")}
          class="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Create a free inbox →
        </a>
        <a
          href="https://hermes-agent.nousresearch.com/marketplace/theagentmail"
          target="_blank"
          rel="noopener noreferrer"
          class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 rounded-lg transition-colors"
        >
          Hermes Marketplace
        </a>
        <a
          href="/guides/mcp"
          class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 rounded-lg transition-colors"
        >
          Remote MCP guide
        </a>
        <a
          href="https://github.com/uriva/agentmail"
          target="_blank"
          rel="noopener noreferrer"
          class="px-6 py-3 border border-slate-700 hover:border-slate-500 text-slate-300 font-mono text-sm rounded-lg transition-colors"
        >
          MIT source on GitHub
        </a>
      </div>
    </div>
  );
};
