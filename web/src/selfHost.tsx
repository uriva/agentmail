import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { getPosthog } from "./posthog.ts";

const trackSelfHostCtaClick = (location: string, label: string) => {
  const path = typeof window === "undefined"
    ? "/self-host"
    : window.location.pathname;
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("self_host_cta_clicked", { path, location, label });
  }).catch(() => {});
};

const mockQuickstart = `git clone https://github.com/uriva/agentmail.git
cd agentmail

# Boot API + MCP on http://localhost:8000 (in-memory DB, attachments & mock Resend)
deno task dev:mock

# Seeded credentials printed on startup (from src/localMock.ts):
#   Mailbox:                 agent@theagentmail.net
#   Org key (read_write):    am_mock_org_00000000000000000000000000000001
#   Account key (read_write): am_mock_rw_00000000000000000000000000000002
#   Account key (read-only): am_mock_ro_00000000000000000000000000000003
#   INBOUND_WEBHOOK_SECRET:  mock-inbound-secret

# List seeded welcome message with the read-only key
curl -H "Authorization: Bearer am_mock_ro_00000000000000000000000000000003" \\
  http://localhost:8000/v1/messages

# Verify MCP tools/list omits send_email for read-only keys
curl -X POST http://localhost:8000/mcp \\
  -H "Authorization: Bearer am_mock_ro_00000000000000000000000000000003" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Send a mock outbound email with the read-write key
curl -X POST http://localhost:8000/v1/messages \\
  -H "Authorization: Bearer am_mock_rw_00000000000000000000000000000002" \\
  -H "Content-Type: application/json" \\
  -d '{"to":["qa@example.com"],"subject":"Mock test","text":"No Resend key needed."}'`;

const cloneSteps = `# Typecheck & run all tests
deno task check && deno task test

# Run locally against your own InstantDB + Resend
cp .env.example .env
deno task dev        # API on :8000
deno task dev:web    # UI on :3000

# Deploy to your own Cloudflare Workers account
deno task build:web
deno task deploy`;

export const SelfHost = () => {
  const { user } = useAuth();
  const ctaHref = user ? "/app" : "/login";

  return (
    <div class="max-w-3xl mx-auto py-6">
      <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
        Self-Host Guide · MIT License
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
        Self-host open-source email for AI agents.
      </h1>
      <p class="text-slate-400 text-lg leading-relaxed mb-6">
        Every piece of AgentMail — the Cloudflare Worker API, Durable Object
        rate/lock guards, remote MCP server, real-time AI spam filter, and
        Preact dashboard — is 100% open source under the MIT license.
      </p>

      <div class="rounded-2xl border border-blue-500/40 bg-blue-500/10 p-5 mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p class="text-white font-semibold text-base">
            Don't want to manage a server?
          </p>
          <p class="text-slate-300 text-sm mt-1">
            Start a hosted inbox free for 30 days ($1/mo after, no
            subscription).
          </p>
        </div>
        <a
          href={ctaHref}
          onClick={() =>
            trackSelfHostCtaClick("top_banner", "Start free inbox")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors flex-shrink-0 text-center shadow-sm"
        >
          Start free inbox →
        </a>
      </div>

      <div class="grid sm:grid-cols-2 gap-4 mb-8">
        {[
          ["Runtime", "Cloudflare Workers + Durable Objects (Deno for local dev)"],
          ["Email transport", "Resend outbound API + Svix-signed inbound webhook"],
          ["Database", "InstantDB with strict read-only client permissions"],
          ["Abuse guard", "Real-time Gemini spam/phishing classifier + SSRF checks"],
        ].map(([k, v]) => (
          <div
            key={k}
            class="rounded-xl border border-slate-700 bg-slate-900/60 p-4"
          >
            <p class="font-mono text-xs text-blue-400 uppercase mb-1">{k}</p>
            <p class="text-slate-300 text-sm">{v}</p>
          </div>
        ))}
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8">
        <h2 class="text-lg font-semibold text-white mb-2">
          Local mock quickstart (zero external credentials)
        </h2>
        <p class="text-slate-400 text-sm leading-relaxed mb-4">
          <code class="text-white">deno task dev:mock</code> boots the API and
          MCP server on <code class="text-white">:8000</code> with an in-memory
          InstantDB instance, in-memory attachment storage (seeded with{" "}
          <code class="text-white">welcome.txt</code>), mock outbound delivery,
          and pre-seeded keys — no InstantDB, Resend, or GCS account required.
          Override the inbound webhook secret with{" "}
          <code class="text-white">INBOUND_WEBHOOK_SECRET</code>.
        </p>
        <CodeBlock code={mockQuickstart} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8">
        <h2 class="text-lg font-semibold text-white mb-3">
          Deploy on your own domain
        </h2>
        <CodeBlock code={cloneSteps} className="mb-4" />
        <p class="text-slate-400 text-sm leading-relaxed">
          Set <code class="text-white">EMAIL_DOMAIN</code> in{" "}
          <code class="text-white">.env</code> and point your Resend inbound
          webhook to <code class="text-white">POST /inbound</code>. Customer
          webhooks send <code class="text-white">email.received</code> for
          delivered mail and a content-free{" "}
          <code class="text-white">email.blocked</code>{" "}
          notice for trial verification emails. Full environment variable list
          is in{" "}
          <a
            href="https://github.com/uriva/agentmail#self-hosting-setup"
            target="_blank"
            rel="noopener noreferrer"
            class="text-blue-400 hover:text-blue-300"
          >
            README.md
          </a>
          .
        </p>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 class="text-white font-semibold mb-1">
            Want to skip DNS, Resend &amp; warmup ops?
          </h2>
          <p class="text-slate-400 text-sm">
            Use hosted <span class="font-mono text-slate-200">@theagentmail.net</span>{" "}
            — 1 mailbox free for 30 days, then $1/mo flat.
          </p>
        </div>
        <a
          href={ctaHref}
          onClick={() => trackSelfHostCtaClick("bottom_banner", "Start free")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors flex-shrink-0 text-center"
        >
          Start free →
        </a>
      </div>
    </div>
  );
};
