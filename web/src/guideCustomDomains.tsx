import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const trackCta = captureCtaClick(
  "guide_cta_clicked",
  "/guides/custom-domains",
);

const addDomainCmd = `curl -X POST https://api.theagentmail.net/v1/domains \\
  -H "Authorization: Bearer $AGENTMAIL_ORG_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "agents.yourdomain.com"}'`;

const addDomainResponse = `{
  "data": {
    "id": "dom_123",
    "name": "agents.yourdomain.com",
    "status": "not_started",
    "verified": false,
    "records": [
      { "record": "DKIM", "name": "resend._domainkey", "type": "TXT", "value": "p=...", "status": "not_started" },
      { "record": "SPF", "name": "send", "type": "MX", "value": "feedback-smtp.us-east-1.amazonses.com", "priority": 10, "status": "not_started" },
      { "record": "SPF", "name": "send", "type": "TXT", "value": "v=spf1 include:amazonses.com ~all", "status": "not_started" },
      { "record": "Receiving", "name": "agents.yourdomain.com", "type": "MX", "value": "inbound-smtp.us-east-1.amazonaws.com", "priority": 10, "status": "not_started" }
    ],
    "createdAt": 1709136000000,
    "verifiedAt": null,
    "expiresAt": 1711728000000,
    "isFrozen": false
  }
}`;

const verifyDomainCmd = `curl -X POST https://api.theagentmail.net/v1/domains/dom_123/verify \\
  -H "Authorization: Bearer $AGENTMAIL_ORG_KEY"`;

const createMailboxCmd = `curl -X POST https://api.theagentmail.net/v1/accounts \\
  -H "Authorization: Bearer $AGENTMAIL_ORG_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"address": "contact@agents.yourdomain.com", "displayName": "Support Agent"}'`;

const toggleScanCmd = `# Optional: re-enable the outbound AI spam judge on an owned domain
curl -X PATCH https://api.theagentmail.net/v1/accounts \\
  -H "Authorization: Bearer $AGENTMAIL_ORG_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"domains": ["agents.yourdomain.com"], "skipOutboundScan": false}'`;

const domainPrice = planDetails.limits.customDomainMonthlyCostDollars;
const mailboxPrice = planDetails.limits.mailboxMonthlyCostDollars;
const minTopup = planDetails.limits.minTopupDollars;
const graceDays = planDetails.limits.customDomainGraceDays;

const faqs = [
  {
    q: "How much do custom domains cost on AgentMail?",
    a: `Managed custom domains cost $${domainPrice}/month per domain (up to 5 custom domains per org) deducted from the same $${minTopup} minimum prepaid balance that never expires. Mailboxes on verified custom domains still cost the standard $${mailboxPrice}/month each. There is zero branding footer and no $20/mo or $200/mo platform tier required.`,
  },
  {
    q: "Should I use my root domain or a subdomain like agents.yourdomain.com?",
    a: "If your root domain already receives mail in Google Workspace, Microsoft 365, or Fastmail, use a subdomain such as agents.yourdomain.com so the inbound MX record does not conflict with your existing inbox provider. Subdomains verify cleanly with automatic Resend DKIM, SPF, and Receiving MX records.",
  },
  {
    q: "What happens if my prepaid balance runs out on renewal?",
    a: `Custom domains auto-renew every 30 days from your prepaid balance. If your balance cannot cover renewal, the domain is paused with a ${graceDays}-day grace period — top up during those ${graceDays} days to resume immediately without re-verifying DNS.`,
  },
  {
    q: "Are reserved local-parts like support@ or info@ allowed on my custom domain?",
    a: "Yes. Reserved address restrictions apply only to the shared @theagentmail.net pool. On your own verified custom domain, you can create support@, contact@, info@, or any valid local-part. Outbound mail from owned domains also skips the AI spam judge by default (pass skipOutboundScan: false to keep it on), though the hardcoded scam-phrase list still applies to every mailbox.",
  },
  {
    q: "Can I manage custom domains through MCP?",
    a: "Yes. Org-scoped API keys (am_...) expose list_domains, add_domain, verify_domain, and delete_domain on https://api.theagentmail.net/mcp.",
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

export const GuideCustomDomains = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-3xl mx-auto py-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      <p class="font-mono text-xs uppercase tracking-[0.2em] text-blue-400 mb-3">
        Custom Domains Guide
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
        Managed custom domains for ${domainPrice}/mo — zero branding footer.
      </h1>
      <p class="text-slate-400 text-lg leading-relaxed mb-6">
        Put your AI agents on{" "}
        <span class="font-mono text-slate-200">@agents.yourdomain.com</span>{" "}
        with automatic Resend DKIM, SPF, and Receiving MX verification. Funded
        from the same ${minTopup} prepaid balance — up to 5 custom domains per
        organization, no platform fee, and no forced email footer.
      </p>
      <div class="flex flex-wrap items-center gap-3 mb-8">
        <a
          href={paidCtaHref}
          onClick={() =>
            trackCta(
              "Start with $5 prepaid (custom domains) →",
              "hero",
              "paid",
            )}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Start with {planDetails.topup.priceDisplay} prepaid (custom domains) →
        </a>
        <a
          href={ctaHref}
          onClick={() => trackCta("Try free first", "hero", "free")}
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Try free first
        </a>
        <a
          href="/docs#domains"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          Domains API reference
        </a>
      </div>

      <div class="grid sm:grid-cols-3 gap-4 mb-8">
        {[
          [`$${domainPrice}/mo`, "Per custom domain (up to 5/org)"],
          [`$${minTopup} prepaid`, "Never expires; covers domains & inboxes"],
          [`${graceDays}-day grace`, "Top up if paused without re-verifying DNS"],
        ].map(([stat, desc]) => (
          <div
            key={stat}
            class="rounded-xl border border-slate-700 bg-slate-900/60 p-4"
          >
            <p class="text-xl font-bold text-white mb-1">{stat}</p>
            <p class="text-slate-400 text-xs">{desc}</p>
          </div>
        ))}
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-8 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">Subdomain tip:</strong> Already receiving
        mail at <code class="text-slate-200">@yourdomain.com</code> in Google
        Workspace or Microsoft 365? Register a subdomain like{" "}
        <code class="text-slate-200">agents.yourdomain.com</code> so the
        Receiving MX record never collides with your team&apos;s primary email.
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          1. Register your domain (Dashboard or API)
        </h2>
        <p class="text-slate-400 text-sm">
          Paid organizations (with at least the ${minTopup} prepaid deposit,
          card or USDC) can add a domain in the{" "}
          <a
            href={paidCtaHref}
            onClick={() => trackCta("dashboard", "inline", "paid")}
            class="text-blue-400 hover:text-blue-300 underline"
          >
            dashboard
          </a>{" "}
          (Custom Domains section) or call{" "}
          <code class="text-slate-200">POST /v1/domains</code> with an
          org-scoped key (<code class="text-slate-200">am_...</code>). This
          deducts ${domainPrice} for the first 30-day cycle and returns the DNS
          records to publish:
        </p>
        <CodeBlock code={addDomainCmd} />
        <p class="text-xs text-slate-500">Response (201)</p>
        <CodeBlock lang="json" code={addDomainResponse} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          2. Publish DNS records &amp; trigger verification
        </h2>
        <p class="text-slate-400 text-sm">
          Add all returned <strong class="text-slate-200">DKIM</strong> (TXT),{" "}
          <strong class="text-slate-200">SPF</strong> (MX + TXT), and{" "}
          <strong class="text-slate-200">Receiving</strong> (MX) records at your
          DNS provider (Cloudflare, Route 53, Namecheap, etc.). Then click{" "}
          <span class="text-slate-200 font-medium">Verify DNS</span> in the
          dashboard or call:
        </p>
        <CodeBlock code={verifyDomainCmd} />
        <p class="text-slate-400 text-xs">
          Poll <code class="text-slate-200">GET /v1/domains/dom_123</code> (or{" "}
          <code class="text-slate-200">GET /v1/domains</code>) to check per-record
          status until <code class="text-slate-200">verified</code> is{" "}
          <code class="text-slate-200">true</code>. You can also remove an
          unused domain with{" "}
          <code class="text-slate-200">DELETE /v1/domains/:domainId</code>{" "}
          after deleting any mailboxes on it.
        </p>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          3. Create mailboxes on your verified domain
        </h2>
        <p class="text-slate-400 text-sm">
          Once verified, pick your domain from the dropdown in the dashboard or
          pass a full address to{" "}
          <code class="text-slate-200">POST /v1/accounts</code>. Reserved
          local-parts like <code class="text-slate-200">support@</code>,{" "}
          <code class="text-slate-200">contact@</code>, and{" "}
          <code class="text-slate-200">info@</code> are allowed on your own
          verified domain:
        </p>
        <CodeBlock code={createMailboxCmd} />
        <p class="text-slate-400 text-xs">
          Mailboxes on your own verified domain cost the standard $
          {mailboxPrice}/mo and skip the shared-pool outbound AI spam judge by
          default (the hardcoded scam-phrase list still applies). Pass{" "}
          <code class="text-slate-200">skipOutboundScan: false</code> on
          creation or toggle it in bulk later:
        </p>
        <CodeBlock code={toggleScanCmd} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/60 p-6 mb-8">
        <h2 class="text-lg font-semibold text-white mb-2">
          Keeping custom domains active on your prepaid balance
        </h2>
        <ul class="text-slate-400 text-sm space-y-2 list-disc list-inside">
          <li>
            Your ${minTopup} minimum prepaid deposit never expires and covers
            both custom domains (${domainPrice}/mo) and mailboxes ($
            {mailboxPrice}/mo) from one balance. For example, 1 custom domain +
            4 agent mailboxes = $5/mo total.
          </li>
          <li>
            Domains auto-renew every 30 days. If your balance runs out, the
            domain pauses for a {graceDays}-day grace period — top up within{" "}
            {graceDays} days to restore sending and receiving without touching
            DNS records.
          </li>
          <li>
            Common API error codes:{" "}
            <code class="text-slate-200">402 PAYMENT_REQUIRED</code> (deposit
            needed),{" "}
            <code class="text-slate-200">400 DOMAIN_NOT_VERIFIED</code> (finish
            DNS checks),{" "}
            <code class="text-slate-200">409 DOMAIN_EXISTS</code>, and{" "}
            <code class="text-slate-200">409 DOMAIN_IN_USE</code> (delete
            mailboxes before removing the domain).
          </li>
        </ul>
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

      <div class="flex flex-wrap gap-3">
        <a
          href={paidCtaHref}
          onClick={() =>
            trackCta("Add a custom domain ($5 prepaid) →", "bottom", "paid")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Add a custom domain ({planDetails.topup.priceDisplay} prepaid) →
        </a>
        <a
          href={ctaHref}
          onClick={() => trackCta("Try free first", "bottom", "free")}
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Try free first
        </a>
        <a
          href="/docs#domains"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Domains API reference
        </a>
        <a
          href="/compare/agentmail-vs-resend"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          AgentMail vs Resend
        </a>
      </div>
    </div>
  );
};
