import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";
import { planDetails } from "../../src/planData.ts";

const trackPricingCtaClick = (cta: string, tier: string): void => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("pricing_cta_clicked", {
      path: "/pricing",
      cta,
      tier,
    });
  }).catch(() => {});
};

const { trial, rental, topup, limits } = planDetails;

const volumeCounts: readonly number[] = [1, 10, 100, 1000, 10000];

const volumeNote = (count: number): string => {
  const capacity =
    `${(count * rental.sendsPerMonth).toLocaleString()} sends & ${(count * rental.receivesPerMonth).toLocaleString()} receives/mo`;
  return count === 1
    ? `${capacity} · ${topup.priceDisplay} prepaid = 5 months`
    : count === 10000
    ? `${capacity} · flat linear rate, no platform fee`
    : capacity;
};

const pricingFaqs: readonly { readonly q: string; readonly a: string }[] = [
  {
    q: `How does AgentMail's ${rental.priceDisplay}/month prepaid billing work?`,
    a: `There is no monthly subscription or platform fee. Add a ${topup.priceDisplay} minimum prepaid deposit (card or crypto/USDC via Stripe Checkout) and your funds never expire. Each active mailbox deducts ${rental.priceDisplay}/month (5 mailbox-months per ${topup.priceDisplay} deposit) and includes ${rental.sendsDisplay}, ${rental.receivesDisplay}, real-time webhooks (up to 5 per mailbox), and attachments.`,
  },
  {
    q: "What does AgentMail cost for 100, 1,000, or 10,000 inboxes?",
    a: `On open-source AgentMail (theagentmail.net, separate from agentmail.to), pricing is strictly linear at ${rental.priceDisplay}/month per active inbox with zero platform fees: 1 inbox = $1/mo, 10 inboxes = $10/mo, 100 inboxes = $100/mo, 1,000 inboxes = $1,000/mo, and 10,000 inboxes = $10,000/mo. Every paid inbox includes ${rental.sendsDisplay} and ${rental.receivesDisplay}. For higher sending volume, email support@theagentmail.net or self-host the MIT-licensed stack.`,
  },
  {
    q: `How does the free ${limits.trialDays}-day trial work, and how do verification emails unlock?`,
    a: `${trial.summary} You can also skip SMS verification directly with a ${topup.priceDisplay} prepaid deposit (card or USDC), which immediately unlocks inbound signup, OTP, and activation emails for all future messages.`,
  },
  {
    q: "How much do custom domains cost on AgentMail?",
    a: `Custom domains cost $${limits.customDomainMonthlyCostDollars}/month per domain (up to 5 custom domains per org) on paid accounts, deducted from the same ${topup.priceDisplay} minimum prepaid balance with zero branding footer and a ${limits.customDomainGraceDays}-day renewal grace period. Mailboxes on your custom domain still cost ${rental.priceDisplay}/month each.`,
  },
];

const pricingFaqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: pricingFaqs.map((f) => ({
    "@type": "Question",
    name: f.q,
    acceptedAnswer: { "@type": "Answer", text: f.a },
  })),
};

const Pricing = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-3xl mx-auto">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(pricingFaqSchema) }}
      />
      <h1 class="text-3xl font-bold text-white mb-4 text-center">
        AgentMail Pricing
      </h1>
      <p class="text-slate-400 text-center mb-10 max-w-2xl mx-auto">
        Start with a free {limits.trialDays}-day inbox (no card required), then{" "}
        {rental.priceDisplay}/month per active inbox and $
        {limits.customDomainMonthlyCostDollars}/month custom domains. Skip
        $20–$200/mo subscriptions — {topup.priceDisplay} prepaid minimum,
        balance never expires. 100% open source (MIT).
      </p>
      <div class="grid sm:grid-cols-2 gap-6 max-w-2xl mx-auto">
        <div class="bg-slate-800/50 border border-slate-700 rounded-xl p-8 flex flex-col">
          <div class="text-slate-400 text-sm uppercase tracking-wide mb-2">
            {trial.name}
          </div>
          <div class="text-4xl font-bold text-white mb-1">
            {trial.priceDisplay}
          </div>
          <div class="text-slate-500 text-sm mb-6">
            for {trial.durationMonths} month
          </div>
          <ul class="text-slate-300 text-sm space-y-3 mb-8">
            {trial.features.map((f) => <li key={f}>{f}</li>)}
          </ul>
          <a
            href={ctaHref}
            onClick={() =>
              trackPricingCtaClick(
                `Start ${limits.trialDays}-day free trial →`,
                "trial",
              )}
            class="mt-auto text-center px-5 py-2.5 rounded-lg border border-slate-600 hover:border-slate-400 text-slate-100 font-medium transition-colors"
          >
            Start {limits.trialDays}-day free trial →
          </a>
          <p class="text-slate-500 text-xs mt-3 text-center">
            Requires one-time SMS check · regular email only
          </p>
        </div>
        <div class="bg-slate-800/50 border border-blue-600 rounded-xl p-8 flex flex-col">
          <div class="text-blue-400 text-sm uppercase tracking-wide mb-2">
            {rental.name}
          </div>
          <div class="text-4xl font-bold text-white mb-1">
            {rental.priceDisplay}
          </div>
          <div class="text-slate-500 text-sm mb-6">
            {rental.periodDisplayLong}
          </div>
          <ul class="text-slate-300 text-sm space-y-3 mb-6">
            {rental.features.map((f) => <li key={f}>{f}</li>)}
          </ul>
          <a
            href={paidCtaHref}
            onClick={() =>
              trackPricingCtaClick(
                `Get started (${topup.priceDisplay} prepaid) →`,
                "paid",
              )}
            class="mt-auto text-center px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors shadow-sm"
          >
            Get started ({topup.priceDisplay} prepaid) →
          </a>
          <p class="text-emerald-300/90 text-xs mt-3 text-center">
            Skip SMS &amp; unlock OTP/verification emails immediately
          </p>
          <p class="text-slate-400 text-xs mt-4">
            Need higher sending volume? Contact{" "}
            <a
              href="mailto:support@theagentmail.net"
              onClick={() =>
                trackPricingCtaClick("support@theagentmail.net", "high_volume")}
              class="text-blue-400 hover:text-blue-300"
            >
              support@theagentmail.net
            </a>
          </p>
        </div>
      </div>
      <div class="mt-8 bg-slate-800/30 border border-slate-700 rounded-xl p-6 max-w-2xl mx-auto">
        <h2 class="text-white font-medium mb-1 text-center">
          Flat-rate volume pricing (1, 10, 100, 1,000 &amp; 10,000 inboxes)
        </h2>
        <p class="text-slate-400 text-xs text-center mb-4">
          Open-source{" "}
          <span class="font-mono text-slate-200">theagentmail.net</span>{" "}
          (MIT) charges a flat {rental.priceDisplay}/month prepaid per active
          inbox — no platform fees, no tier jumps, and separate from{" "}
          <a
            href="/compare/agentmail-vs-agentmail-to"
            class="text-blue-400 hover:text-blue-300 underline underline-offset-2"
          >
            agentmail.to
          </a>
          . Pause anytime.
        </p>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 text-slate-400">
                <th class="py-2 pr-4 font-medium">Active inboxes</th>
                <th class="py-2 pr-4 font-medium">Monthly cost</th>
                <th class="py-2 font-medium">Included capacity</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {volumeCounts.map((count) => (
                <tr key={count}>
                  <td class="py-2.5 pr-4 text-slate-200 font-medium">
                    {count.toLocaleString()}{" "}
                    {count === 1 ? "inbox" : "inboxes"}
                  </td>
                  <td class="py-2.5 pr-4 text-blue-400 font-semibold">
                    ${(count * limits.mailboxMonthlyCostDollars).toLocaleString()}
                    /mo
                  </td>
                  <td class="py-2.5 text-slate-400 text-xs">
                    {volumeNote(count)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="text-slate-500 text-xs mt-3 text-center">
          Optional custom domains: ${limits.customDomainMonthlyCostDollars}/mo
          each (up to 5 per org), deducted from the same {topup.priceDisplay}{" "}
          minimum prepaid balance.
        </p>
      </div>
      <div class="mt-8 bg-slate-800/30 border border-slate-700 rounded-xl p-6 max-w-2xl mx-auto">
        <h2 class="text-white font-medium mb-4 text-center">
          Pricing FAQ
        </h2>
        <div class="divide-y divide-slate-800">
          {pricingFaqs.map((f) => (
            <div key={f.q} class="py-4 first:pt-0 last:pb-0">
              <h3 class="text-slate-100 text-sm font-medium mb-1.5">{f.q}</h3>
              <p class="text-slate-400 text-xs leading-relaxed">{f.a}</p>
            </div>
          ))}
        </div>
      </div>
      <div class="mt-8 bg-slate-800/30 border border-slate-700 rounded-xl p-6 max-w-2xl mx-auto">
        <h2 class="text-white font-medium mb-3 text-center">
          Compare plans &amp; explore guides
        </h2>
        <div class="grid sm:grid-cols-2 gap-4 text-sm">
          <div>
            <p class="font-mono text-[11px] uppercase tracking-wider text-slate-500 mb-2">
              Comparisons
            </p>
            <ul class="space-y-1.5">
              <li>
                <a href="/compare" class="text-blue-400 hover:text-blue-300">
                  Full comparison overview →
                </a>
              </li>
              <li>
                <a
                  href="/compare/agentmail-vs-agentmail-to"
                  class="text-blue-400 hover:text-blue-300"
                >
                  theagentmail.net vs agentmail.to →
                </a>
              </li>
              <li>
                <a
                  href="/compare/agentmail-vs-resend"
                  class="text-blue-400 hover:text-blue-300"
                >
                  AgentMail vs Resend &amp; Nylas →
                </a>
              </li>
              <li>
                <a
                  href="/compare/agentmail-vs-mailosaur"
                  class="text-blue-400 hover:text-blue-300"
                >
                  AgentMail vs Mailosaur →
                </a>
              </li>
              <li>
                <a
                  href="/compare/agentmail-vs-mailslurp"
                  class="text-blue-400 hover:text-blue-300"
                >
                  AgentMail vs MailSlurp →
                </a>
              </li>
              <li>
                <a
                  href="/compare/agentmail-vs-testmail"
                  class="text-blue-400 hover:text-blue-300"
                >
                  AgentMail vs Testmail →
                </a>
              </li>
            </ul>
          </div>
          <div>
            <p class="font-mono text-[11px] uppercase tracking-wider text-slate-500 mb-2">
              Guides
            </p>
            <ul class="space-y-1.5">
              <li>
                <a
                  href="/guides/custom-domains"
                  class="text-blue-400 hover:text-blue-300"
                >
                  Custom domains ($1/mo, zero footer) →
                </a>
              </li>
              <li>
                <a
                  href="/guides/e2e-email-testing"
                  class="text-blue-400 hover:text-blue-300"
                >
                  E2E &amp; QA email testing →
                </a>
              </li>
              <li>
                <a
                  href="/guides/playwright-email-testing"
                  class="text-blue-400 hover:text-blue-300"
                >
                  Playwright email testing →
                </a>
              </li>
              <li>
                <a
                  href="/guides/gmail-alternative-for-ai-agents"
                  class="text-blue-400 hover:text-blue-300"
                >
                  Gmail alternative for AI agents →
                </a>
              </li>
              <li>
                <a href="/guides/mcp" class="text-blue-400 hover:text-blue-300">
                  Remote MCP server →
                </a>
              </li>
              <li>
                <a
                  href="/guides/hermes-openclaw"
                  class="text-blue-400 hover:text-blue-300"
                >
                  Hermes Agent &amp; OpenClaw →
                </a>
              </li>
              <li>
                <a
                  href="/guides/python"
                  class="text-blue-400 hover:text-blue-300"
                >
                  Python &amp; LangGraph →
                </a>
              </li>
            </ul>
          </div>
        </div>
      </div>
      <div class="mt-8 bg-slate-800/30 border border-slate-700 rounded-xl p-6 max-w-2xl mx-auto">
        <h3 class="text-white font-medium mb-3 text-center">
          vs. buying your own domain
        </h3>
        <div class="grid grid-cols-3 gap-4 text-sm">
          <div class="text-slate-500" />
          <div class="text-slate-400 text-center font-medium">Own domain</div>
          <div class="text-blue-400 text-center font-medium">AgentMail</div>

          <div class="text-slate-400">Setup time</div>
          <div class="text-slate-300 text-center">30–60 min</div>
          <div class="text-blue-400 text-center">2 seconds (API)</div>

          <div class="text-slate-400">DNS & DKIM/SPF</div>
          <div class="text-slate-300 text-center">Manual config</div>
          <div class="text-blue-400 text-center">Zero config</div>

          <div class="text-slate-400">Cost for 1 agent</div>
          <div class="text-slate-300 text-center">$10–$15/yr + provider</div>
          <div class="text-blue-400 text-center">$1/month</div>

          <div class="text-slate-400">Inbound & webhooks</div>
          <div class="text-slate-300 text-center">Build your own parser</div>
          <div class="text-blue-400 text-center">Included (JSON API)</div>

          <div class="text-slate-400">Deliverability warmup</div>
          <div class="text-slate-300 text-center">Cold start (days/weeks)</div>
          <div class="text-blue-400 text-center">Established reputation</div>
        </div>
      </div>
      <p class="text-slate-500 text-xs text-center mt-8">
        All free trials, prepaid balances, and mailbox rentals are subject to
        our{" "}
        <a href="/terms" class="text-blue-400 hover:text-blue-300 underline">
          Terms of Service
        </a>{" "}
        and{" "}
        <a href="/privacy" class="text-blue-400 hover:text-blue-300 underline">
          Privacy Policy
        </a>
        .
      </p>
    </div>
  );
};

export { Pricing };
