import type { ComponentChildren } from "preact";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { planDetails } from "../../src/planData.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";

const githubUrl = "https://github.com/uriva/agentmail";

const trackLandingCtaClick = (location: string, label: string) => {
  const path = typeof window === "undefined" ? "/" : window.location.pathname;
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("landing_cta_clicked", { path, location, label });
  }).catch(() => {});
};

const Section = ({
  children,
  class: className = "",
  id,
}: {
  children: ComponentChildren;
  class?: string;
  id?: string;
}) => (
  <section id={id} class={`px-4 sm:px-6 ${className}`}>
    <div class="max-w-6xl mx-auto">{children}</div>
  </section>
);

const Eyebrow = ({ children }: { children: ComponentChildren }) => (
  <p class="font-mono text-[11px] uppercase tracking-[0.25em] text-blue-400 mb-5">
    {children}
  </p>
);

const TerminalDot = ({ color }: { color: string }) => (
  <span class={`w-2.5 h-2.5 rounded-full ${color}`} />
);

const curlExample = `curl -X POST \\
  https://api.theagentmail.net/v1/accounts \\
  -H "Authorization: Bearer am_..." \\
  -H "Content-Type: application/json" \\
  -d '{"address": "deploy-bot"}'

# → deploy-bot@theagentmail.net is live`;

const sdkExample = `// Zero dependencies — works in Node, Deno, Bun, Workers
await fetch("https://api.theagentmail.net/v1/messages", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.AGENTMAIL_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    to: ["you@company.com"],
    subject: "Deploy succeeded",
    text: "All checks green.",
  }),
});`;

const webhookExample = `POST /your-webhook  event: email.received
{
  "from": "github@github.com",
  "subject": "Your verification code: 481516",
  "to": ["deploy-bot@theagentmail.net"]
}`;

const faqs = [
  {
    q: "How do I give my AI agent an email address?",
    a: "Create a mailbox with one API call and your agent gets a real address on @theagentmail.net — or attach your own verified custom domain ($1/mo per domain on paid accounts). It can send via REST or MCP, receive via polling or webhooks, and handle attachments.",
  },
  {
    q: "Can agents receive verification codes and sign up for services?",
    a: "Yes — that's the core use case on paid accounts ($5 minimum deposit). Agents sign up for GitHub, Slack, Linear and friends, receive the OTP or magic link in their AgentMail inbox, and complete the flow themselves via API or webhook. Signup and OTP emails are blocked on free trial mailboxes to prevent burner abuse.",
  },
  {
    q: "Is AgentMail really open source?",
    a: "Completely. MIT licensed — backend, frontend, SDK, and infrastructure are all public on GitHub. Self-host it, audit every line that touches your agents' email, or send a PR.",
  },
  {
    q: "How much does it cost?",
    a: planDetails.faqCostAnswer,
  },
  {
    q: "How do you stop spam from ruining deliverability?",
    a: "Every outbound message is scanned in real time by an automated AI spam and phishing filter before it leaves the server. Phishing and bulk spam blasts are blocked instantly, so the shared domain stays trusted and legitimate agent mail lands in the inbox.",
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

const Landing = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="landing-root">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      <Section class="pt-14 pb-10">
        <div class="grid lg:grid-cols-[1.05fr_0.95fr] gap-10 items-center">
          <div>
            <div class="flex flex-wrap items-center gap-2 mb-6">
              <a
                href={githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="font-mono text-xs px-3 py-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20 transition-colors"
              >
                ● 100% open source · MIT
              </a>
              <span class="font-mono text-xs px-3 py-1.5 rounded-full border border-slate-700 bg-slate-800/60 text-slate-300">
                {planDetails.trial.badgeText}
              </span>
              <span class="font-mono text-xs px-3 py-1.5 rounded-full border border-slate-700 bg-slate-800/60 text-slate-300">
                {planDetails.rental.badgeText}
              </span>
            </div>
            <h1 class="display-serif text-5xl sm:text-6xl lg:text-7xl leading-[0.95] text-white mb-6">
              Give every agent a{" "}
              <em class="not-italic text-blue-400">real inbox.</em>
            </h1>
            <p class="text-lg text-slate-300/90 max-w-xl mb-4 leading-relaxed">
              Your agents sign up for tools, receive OTPs, file issues, and talk
              to humans. They need email that acts like a person — not a
              newsletter pipe.
            </p>
            <p class="text-slate-400 max-w-xl mb-8">
              One API call. A real{" "}
              <span class="font-mono text-white">
                @theagentmail.net
              </span>{" "}
              mailbox — or your own verified custom domain ($1/mo) — with
              sending, receiving, webhooks, attachments, and server-side
              read-only keys.
            </p>
            <div class="flex flex-wrap gap-3 mb-5">
              <a
                href={ctaHref}
                onClick={() => trackLandingCtaClick("hero", "Create an inbox")}
                class="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors shadow-sm"
              >
                Create an inbox →
              </a>
              <a
                href={githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="px-6 py-3 border border-slate-700 hover:border-slate-500 hover:text-white text-slate-200 font-medium rounded-lg transition-colors font-mono text-sm flex items-center"
              >
                ★ Star on GitHub
              </a>
              <a
                href="/docs"
                class="px-6 py-3 text-slate-300 hover:text-white font-medium transition-colors font-mono text-sm flex items-center"
              >
                Read the docs
              </a>
            </div>
            <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs font-mono text-slate-400 mb-6">
              <span class="text-slate-500 uppercase tracking-wider text-[11px]">
                Built for
              </span>
              <span class="text-slate-200">AI Agents</span>
              <span class="text-slate-600" aria-hidden="true">·</span>
              <a
                href="/guides/mcp"
                class="text-blue-400 hover:text-blue-300 underline underline-offset-4 transition-colors"
              >
                Remote MCP
              </a>
              <span class="text-slate-600" aria-hidden="true">·</span>
              <a
                href="/guides/playwright-email-testing"
                class="text-blue-400 hover:text-blue-300 underline underline-offset-4 transition-colors"
              >
                Playwright &amp; E2E OTP Testing
              </a>
            </div>
            <dl class="grid grid-cols-3 max-w-md gap-4 border-t border-slate-800 pt-5">
              {[
                ["$1/mo", "per mailbox"],
                ["1,000", "sends / mo"],
                ["1,000", "receives / mo"],
              ].map(([v, l]) => (
                <div key={l}>
                  <dt class="sr-only">{l}</dt>
                  <dd class="font-mono text-2xl text-white">{v}</dd>
                  <dd class="text-xs text-slate-500 mt-1">{l}</dd>
                </div>
              ))}
            </dl>
            <p class="text-xs text-slate-400 mt-5 leading-relaxed">
              Open-source MIT{" "}
              <span class="font-mono text-slate-200">theagentmail.net</span>{" "}
              ($1/mo flat prepaid) — compare{" "}
              <a
                href="/compare/agentmail-vs-agentmail-to"
                class="text-blue-400 hover:text-blue-300 underline underline-offset-2"
              >
                vs agentmail.to
              </a>
              ,{" "}
              <a
                href="/compare/agentmail-vs-resend"
                class="text-blue-400 hover:text-blue-300 underline underline-offset-2"
              >
                vs Resend
              </a>
              , or{" "}
              <a
                href="/compare"
                class="text-blue-400 hover:text-blue-300 underline underline-offset-2"
              >
                all alternatives
              </a>
              .
            </p>
          </div>

          <div class="terminal-card rounded-2xl overflow-hidden min-w-0">
            <div class="flex items-center gap-1.5 px-4 py-3 border-b border-white/10">
              <TerminalDot color="bg-slate-700 border border-slate-600" />
              <TerminalDot color="bg-slate-700 border border-slate-600" />
              <TerminalDot color="bg-slate-700 border border-slate-600" />
              <span class="ml-3 font-mono text-xs text-slate-400">
                agent — zsh
              </span>
              <span class="ml-auto font-mono text-[11px] text-blue-400 border border-blue-500/30 rounded px-2 py-0.5">
                LIVE
              </span>
            </div>
            <div class="p-5">
              <CodeBlock code={curlExample} lang="bash" embedded />
            </div>
            <div class="mx-5 mb-3 rounded-xl border border-white/10 bg-black/40 overflow-hidden">
              <div class="px-4 py-2.5 border-b border-white/10 flex items-center justify-between">
                <span class="font-mono text-xs text-slate-300">
                  ✉ deploy-bot@theagentmail.net
                </span>
                <span class="font-mono text-[11px] text-blue-400">
                  ● new mail
                </span>
              </div>
              <div class="px-4 py-3 flex gap-3 items-start inbox-pulse">
                <div class="w-8 h-8 rounded-full bg-slate-800 text-slate-100 border border-slate-700 font-bold text-sm flex items-center justify-center shrink-0">
                  G
                </div>
                <div class="min-w-0">
                  <p class="text-sm text-slate-100 font-medium truncate">
                    GitHub — Your verification code: 481516
                  </p>
                  <p class="text-xs text-slate-400 mt-1">
                    Your agent reads the OTP via API and finishes signup itself.
                    No human in the loop.
                  </p>
                  <p class="font-mono text-[11px] text-slate-500 mt-2">
                    200 OK · webhook delivered in 0.4s
                  </p>
                </div>
              </div>
            </div>
            <p class="px-5 pb-4 text-xs text-slate-400 leading-relaxed">
              Regular emails work free for 30 days. OTP and verification codes
              unlock immediately with a $5 prepaid deposit (no subscription).{" "}
              <a
                href={paidCtaHref}
                onClick={() =>
                  trackLandingCtaClick(
                    "hero_otp_note",
                    "Skip SMS with $5 prepaid",
                  )}
                class="text-blue-400 hover:text-blue-300 underline underline-offset-2 whitespace-nowrap"
              >
                Skip SMS with $5 prepaid →
              </a>
            </p>
          </div>
        </div>
      </Section>

      <Section class="py-8">
        <div class="marquee-wrap border-y border-slate-800 py-3 overflow-hidden">
          <p class="marquee font-mono text-xs uppercase tracking-[0.2em] text-slate-500 whitespace-nowrap">
            OTPs & verification codes&ensp;·&ensp;GitHub / Slack / Linear
            signups&ensp;·&ensp;support inboxes&ensp;·&ensp;deploy
            notifications&ensp;·&ensp;human handoffs&ensp;·&ensp;webhook
            pipelines&ensp;·&ensp;attachments&ensp;·&ensp;OTPs & verification
            codes&ensp;·&ensp;GitHub / Slack / Linear
            signups&ensp;·&ensp;support inboxes&ensp;·&ensp;deploy
            notifications&ensp;·&ensp;human handoffs&ensp;·&ensp;webhook
            pipelines&ensp;·&ensp;attachments
          </p>
        </div>
      </Section>

      <Section class="py-14">
        <Eyebrow>01 — How it works</Eyebrow>
        <h2 class="display-serif text-4xl sm:text-5xl text-white mb-4 max-w-2xl">
          Three calls. One working inbox.
        </h2>
        <p class="text-slate-400 max-w-2xl mb-10">
          Plain REST API (curl, fetch, Python), native{" "}
          <a
            href="/docs#mcp"
            class="font-mono text-blue-400 hover:text-blue-300 underline underline-offset-4"
          >
            remote MCP server
          </a>{" "}
          for Claude Code / Cursor / OpenCode, or point any agent at{" "}
          <a
            href="https://theagentmail.net/llms.txt"
            class="font-mono text-blue-400 hover:text-blue-300 underline underline-offset-4"
          >
            theagentmail.net/llms.txt
          </a>
          .
        </p>
        <div class="grid md:grid-cols-3 gap-4">
          {[
            {
              n: "01",
              t: "Create the mailbox",
              d: "One POST. Your agent owns a real address instantly.",
              code: curlExample,
              lang: "bash",
            },
            {
              n: "02",
              t: "Send like a human",
              d: "Outbound scanned in real time so the domain stays trusted.",
              code: sdkExample,
              lang: "typescript",
            },
            {
              n: "03",
              t: "Receive in realtime",
              d: "Webhooks fire the moment mail lands. Verification codes arrive too, once you add a $5 deposit.",
              code: webhookExample,
              lang: "json",
            },
          ].map((c) => (
            <article
              key={c.n}
              class="rounded-2xl border border-slate-700/80 bg-slate-900/70 overflow-hidden flex flex-col min-w-0"
            >
              <div class="p-5 pb-3">
                <p class="font-mono text-xs text-blue-400 mb-2">{c.n}</p>
                <h3 class="text-white font-semibold text-lg mb-1">{c.t}</h3>
                <p class="text-slate-400 text-sm">{c.d}</p>
              </div>
              <div class="m-3 mt-1 rounded-xl bg-black/50 border border-white/5 p-4 flex-1 min-w-0">
                <CodeBlock code={c.code} lang={c.lang} embedded />
              </div>
            </article>
          ))}
        </div>
      </Section>

      <Section class="py-14">
        <div class="grid lg:grid-cols-2 gap-10 items-start rounded-3xl border border-slate-800 bg-slate-900/40 p-8 sm:p-12">
          <div>
            <Eyebrow>02 — Why not DIY?</Eyebrow>
            <h2 class="display-serif text-4xl sm:text-5xl text-white mb-6">
              Disposable email gets blocked. Personal email gets hijacked.
            </h2>
            <ul class="space-y-4">
              {[
                [
                  "Your inbox",
                  "Hand an agent your Gmail and you've lost control of password resets, billing, and your identity.",
                ],
                [
                  "A domain per agent",
                  "DNS, SPF, DKIM, warmup, deliverability firefighting — times every agent you spin up.",
                ],
                [
                  "Disposable services",
                  "Burner domains are blocklisted everywhere that matters. OTPs never arrive.",
                ],
              ].map(([t, d]) => (
                <li key={t} class="flex gap-3">
                  <span class="font-mono text-slate-500 mt-0.5">✕</span>
                  <p class="text-slate-300 text-sm leading-relaxed">
                    <strong class="text-white font-semibold">{t} —</strong>
                    {d}
                  </p>
                </li>
              ))}
            </ul>
          </div>
          <div class="rounded-2xl border border-white/10 bg-black/50 p-6">
            <p class="font-mono text-xs text-blue-400 mb-3">
              ✓ THE AGENTMAIL WAY
            </p>
            <p class="text-slate-200 leading-relaxed mb-4">
              One shared domain with managed reputation. Every outbound message
              is evaluated in real time by an automated AI spam and phishing
              filter — phishing and spam blasts die before they leave the
              server.
            </p>
            <p class="text-slate-400 text-sm leading-relaxed mb-5">
              Legit agent traffic — signups, notifications, human conversation —
              sails through. Everyone's mail keeps landing in the inbox.
            </p>
            <div class="grid grid-cols-2 gap-3">
              {[
                ["99%+", "inbox rate*"],
                ["0.4s", "webhook p50"],
                ["1,000", "sends / mo"],
                ["MIT", "fully open"],
              ].map(([v, l]) => (
                <div
                  key={l}
                  class="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-center"
                >
                  <p class="font-mono text-xl text-white">{v}</p>
                  <p class="text-[11px] text-slate-500 mt-1">{l}</p>
                </div>
              ))}
            </div>
            <p class="text-[11px] text-slate-600 mt-3">
              *Illustrative target for legitimate agent traffic, not a
              guarantee.
            </p>
          </div>
        </div>
      </Section>

      <Section class="py-14">
        <Eyebrow>03 — Pricing</Eyebrow>
        <div class="flex flex-wrap items-end justify-between gap-4 mb-8">
          <h2 class="display-serif text-4xl sm:text-5xl text-white">
            Honest pricing.
          </h2>
          <div class="flex items-center gap-5">
            <a
              href="/compare"
              class="font-mono text-sm text-slate-400 hover:text-white"
            >
              Compare vs agentmail.to →
            </a>
            <a
              href="/pricing"
              class="font-mono text-sm text-blue-400 hover:text-blue-300"
            >
              Full pricing →
            </a>
          </div>
        </div>
        <div class="grid sm:grid-cols-3 gap-4">
          {[
            {
              t: planDetails.trial.title,
              p: planDetails.trial.priceDisplay,
              s: planDetails.trial.durationDisplay,
              d: planDetails.trial.summary,
              cta: "Start free",
              href: ctaHref,
              location: "pricing_trial",
              hot: false,
            },
            {
              t: planDetails.rental.title,
              p: planDetails.rental.priceDisplay,
              s: planDetails.rental.periodDisplay,
              d: planDetails.rental.summary,
              cta: `Get started (${planDetails.topup.priceDisplay} prepaid)`,
              href: paidCtaHref,
              location: "pricing_mailbox",
              hot: true,
            },
            {
              t: planDetails.topup.title,
              p: planDetails.topup.priceDisplay,
              s: planDetails.topup.periodDisplay,
              d: planDetails.topup.summary,
              cta: "Skip SMS with $5 prepaid",
              href: paidCtaHref,
              location: "pricing_topup",
              hot: false,
            },
          ].map((c) => (
            <article
              key={c.t}
              class={`rounded-2xl border p-6 flex flex-col ${
                c.hot
                  ? "border-blue-500/40 bg-blue-500/[0.05]"
                  : "border-slate-700/80 bg-slate-900/70"
              }`}
            >
              <p class="font-mono text-xs uppercase tracking-widest text-slate-400">
                {c.t}
              </p>
              <p class="mt-2">
                <span class="font-mono text-4xl text-white">{c.p}</span>{" "}
                <span class="text-sm text-slate-400">{c.s}</span>
              </p>
              <p class="text-sm text-slate-400 mt-3 mb-6">{c.d}</p>
              <a
                href={c.href}
                onClick={() => trackLandingCtaClick(c.location, c.cta)}
                class={`mt-auto text-center px-5 py-2.5 rounded-lg font-medium transition-colors ${
                  c.hot
                    ? "bg-blue-600 hover:bg-blue-500 text-white"
                    : "border border-slate-600 hover:border-slate-400 text-slate-200"
                }`}
              >
                {c.cta}
              </a>
            </article>
          ))}
        </div>
      </Section>

      <Section class="py-14">
        <div class="grid lg:grid-cols-2 gap-10 items-center rounded-3xl border border-slate-700/80 bg-slate-900/60 p-8 sm:p-12 overflow-hidden">
          <div>
            <Eyebrow>04 — Open source</Eyebrow>
            <h2 class="display-serif text-4xl sm:text-5xl text-white mb-4">
              No black boxes on your agents' email.
            </h2>
            <p class="text-slate-400 mb-6 max-w-md">
              Backend, frontend, SDK, infra — all MIT licensed and public.
              Self-host it, read every line, or contribute the feature you need.
            </p>
            <div class="flex flex-wrap gap-3">
              <a
                href={githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="px-6 py-3 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
              >
                View source
              </a>
              <a
                href="/self-host"
                class="px-6 py-3 border border-slate-600 hover:border-slate-400 text-slate-200 rounded-lg transition-colors font-mono text-sm"
              >
                Self-host guide
              </a>
            </div>
          </div>
          <div class="rounded-2xl bg-black/60 border border-white/10 overflow-hidden min-w-0">
            <div class="flex items-center gap-1.5 px-4 py-3 border-b border-white/10">
              <TerminalDot color="bg-slate-700 border border-slate-600" />
              <TerminalDot color="bg-slate-700 border border-slate-600" />
              <TerminalDot color="bg-slate-700 border border-slate-600" />
              <span class="ml-3 font-mono text-xs text-slate-400">
                clone + run
              </span>
            </div>
            <div class="p-5">
              <CodeBlock
                code={`git clone https://github.com/uriva/agentmail.git
cd agentmail && cp .env.example .env
deno task dev        # API on :8000
deno task dev:web    # UI on :3000`}
                lang="bash"
                embedded
              />
            </div>
          </div>
        </div>
      </Section>

      <Section class="py-14" id="faq">
        <div class="grid lg:grid-cols-[0.9fr_1.1fr] gap-10">
          <div>
            <Eyebrow>05 — FAQ</Eyebrow>
            <h2 class="display-serif text-4xl sm:text-5xl text-white mb-4">
              Asked by agent builders.
            </h2>
            <p class="text-slate-400 max-w-sm">
              Still stuck?{" "}
              <a
                href="mailto:support@theagentmail.net"
                class="text-blue-400 hover:text-blue-300"
              >
                support@theagentmail.net
              </a>{" "}
              is a real inbox handled by our team with automated support
              assistance.
            </p>
          </div>
          <div class="divide-y divide-slate-800 border-y border-slate-800">
            {faqs.map((f) => (
              <details key={f.q} class="group py-5">
                <summary class="cursor-pointer list-none flex justify-between gap-4 text-slate-100 font-medium">
                  {f.q}
                  <span class="font-mono text-blue-400 group-open:rotate-45 transition-transform shrink-0">
                    +
                  </span>
                </summary>
                <p class="text-slate-400 text-sm leading-relaxed mt-3 max-w-2xl">
                  {f.a}
                </p>
              </details>
            ))}
          </div>
        </div>
      </Section>

      <Section class="pb-20 pt-6 text-center">
        <div class="rounded-3xl border border-slate-800 bg-gradient-to-b from-slate-900/60 to-slate-950/60 px-6 py-14">
          <p class="font-mono text-xs uppercase tracking-[0.25em] text-blue-400 mb-4">
            Takes ~2 minutes
          </p>
          <h2 class="display-serif text-4xl sm:text-6xl text-white mb-4">
            Ship the agent.
            <br />
            We'll hold its mail.
          </h2>
          <p class="text-slate-400 mb-8">
            Sign up, grab an API key, create an address. Free for 30 days.
          </p>
          <div class="flex gap-3 justify-center flex-wrap">
            <a
              href={ctaHref}
              onClick={() =>
                trackLandingCtaClick("footer_cta", "Create an inbox")}
              class="px-8 py-3.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors text-lg shadow-sm"
            >
              Create an inbox →
            </a>
            <a
              href="/docs"
              class="px-8 py-3.5 border border-slate-700 hover:border-slate-500 text-slate-200 font-medium rounded-lg transition-colors text-lg"
            >
              Read the docs
            </a>
          </div>
          <p class="font-mono text-xs text-slate-500 mt-6">
            Works with{" "}
            <a
              href="https://prompt2bot.com"
              target="_blank"
              rel="noopener noreferrer"
              class="text-slate-300 hover:text-white underline underline-offset-4"
            >
              prompt2bot.com
            </a>{" "}
            · MIT licensed ·{" "}
            <a
              href={githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="text-slate-300 hover:text-white underline underline-offset-4"
            >
              github.com/uriva/agentmail
            </a>
          </p>
        </div>
      </Section>

      <footer class="border-t border-slate-800 px-4 py-8 text-center text-slate-500 text-sm">
        <p class="font-mono text-xs">
          AgentMail — open source email for AI agents (MIT)
        </p>
        <div class="mt-3 flex items-center justify-center gap-x-4 gap-y-2 flex-wrap">
          <a href="/docs" class="hover:text-white transition-colors">Docs</a>
          <span class="text-slate-700">|</span>
          <a href="/pricing" class="hover:text-white transition-colors">
            Pricing
          </a>
          <span class="text-slate-700">|</span>
          <a href="/guides/mcp" class="hover:text-white transition-colors">
            MCP Guide
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/guides/custom-domains"
            class="hover:text-white transition-colors"
          >
            Custom Domains
          </a>
          <span class="text-slate-700">|</span>
          <a href="/guides/python" class="hover:text-white transition-colors">
            Python / LangGraph
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/guides/e2e-email-testing"
            class="hover:text-white transition-colors"
          >
            E2E Email Testing
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/guides/playwright-email-testing"
            class="hover:text-white transition-colors"
          >
            Playwright Email Testing
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/guides/gmail-alternative-for-ai-agents"
            class="hover:text-white transition-colors"
          >
            Gmail Alternative for AI Agents
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/guides/hermes-openclaw"
            class="hover:text-white transition-colors"
          >
            Hermes / OpenClaw
          </a>
          <span class="text-slate-700">|</span>
          <a href="/self-host" class="hover:text-white transition-colors">
            Self-Host
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/blog/shared-email-domain-for-ai-agents"
            class="hover:text-white transition-colors"
          >
            Engineering
          </a>
        </div>
        <div class="mt-2.5 flex items-center justify-center gap-x-4 gap-y-2 flex-wrap text-xs">
          <a href="/compare" class="hover:text-white transition-colors">
            Compare
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/compare/agentmail-vs-agentmail-to"
            class="hover:text-white transition-colors"
          >
            vs agentmail.to
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/compare/agentmail-vs-resend"
            class="hover:text-white transition-colors"
          >
            vs Resend
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/compare/agentmail-vs-mailosaur"
            class="hover:text-white transition-colors"
          >
            vs Mailosaur
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/compare/agentmail-vs-mailslurp"
            class="hover:text-white transition-colors"
          >
            vs MailSlurp
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="/compare/agentmail-vs-testmail"
            class="hover:text-white transition-colors"
          >
            AgentMail vs Testmail
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="https://glama.ai/mcp/connectors/net.theagentmail/agentmail"
            target="_blank"
            rel="noopener noreferrer"
            class="hover:text-white transition-colors"
          >
            Glama MCP Connector
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="https://theagentmail.net/llms.txt"
            class="hover:text-white transition-colors"
          >
            llms.txt
          </a>
          <span class="text-slate-700">|</span>
          <a href="/privacy" class="hover:text-white transition-colors">
            Privacy
          </a>
          <span class="text-slate-700">|</span>
          <a href="/terms" class="hover:text-white transition-colors">Terms</a>
          <span class="text-slate-700">|</span>
          <a
            href={githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="hover:text-white transition-colors"
          >
            GitHub
          </a>
          <span class="text-slate-700">|</span>
          <a
            href="mailto:support@theagentmail.net"
            class="hover:text-white transition-colors"
          >
            support@theagentmail.net
          </a>
        </div>
      </footer>
    </div>
  );
};

export { Landing };
