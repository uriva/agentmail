export const planDetails = {
  trial: {
    title: "Trial",
    name: "Free trial",
    price: 0,
    priceDisplay: "$0",
    durationDays: 30,
    durationMonths: 1,
    durationDisplay: "1 mailbox · 30 days",
    mailboxesIncluded: 1,
    sendsPerDay: 20,
    sendsIncluded: 100,
    receivesPerDay: 50,
    receivesIncluded: 200,
    requiresPhoneVerification: true,
    badgeText: "1 mailbox free · 30 days",
    summary:
      "One mailbox is free for 30 days after phone verification (20 sends/day, 50 receives/day, up to 100 sends & 200 receives/mo). Inbound & webhooks included; signup/OTP verification emails unlock with a $5 deposit.",
    features: [
      "1 email inbox free for 30 days",
      "Phone-verified to prevent abuse",
      "20 sends/day (100 sends/mo included)",
      "50 receives/day (200 receives/mo included)",
      "Real-time webhooks (up to 5 per mailbox) & API access, including trial verification block notices",
      "Full attachment support",
      "Excludes signup, OTP & activation emails (unlocked with $5 deposit)",
    ],
  },
  rental: {
    title: "Mailbox",
    name: "Mailbox rental",
    priceDollars: 1,
    priceDisplay: "$1",
    badgeText: "then $1/mo",
    periodDisplay: "/mo per active mailbox",
    periodDisplayLong: "per mailbox / month",
    sendsPerMonth: 1000,
    sendsPerDay: 200,
    sendsDisplay: "1,000 sends/mo (200/day)",
    receivesPerMonth: 1000,
    receivesPerDay: 200,
    receivesDisplay: "1,000 receives/mo (200/day)",
    summary:
      "1,000 sends/mo & 1,000 receives/mo included (200/day cap). Pause anytime.",
    features: [
      "$5 minimum deposit (5 mailbox-months)",
      "Deposit funds never expire",
      "1,000 sends/mo included (200/day)",
      "1,000 receives/mo included (200/day)",
      "Receive signup, OTP & activation emails",
      "Real-time webhooks (up to 5 per mailbox)",
      "Optional custom domains ($1/mo per domain, up to 5)",
      "Add as many agent mailboxes as you need",
      "Self-serve instant Stripe checkout",
    ],
  },
  topup: {
    title: "Top-up",
    minAmountDollars: 5,
    priceDisplay: "$5",
    periodDisplay: "minimum, never expires",
    summary:
      "Prepaid balance = 5 mailbox-months. Covers renewals automatically.",
  },
  limits: {
    trial: {
      sendsPerDay: 20,
      sendsPerMonth: 100,
      receivesPerDay: 50,
      receivesPerMonth: 200,
    },
    paid: {
      sendsPerDay: 200,
      sendsPerMonth: 1000,
      receivesPerDay: 200,
      receivesPerMonth: 1000,
    },
    sendsPerMonthPerMailbox: 1000,
    minTopupDollars: 5,
    mailboxMonthlyCostDollars: 1,
    customDomainMonthlyCostDollars: 1,
    customDomainGraceDays: 14,
    trialDays: 30,
  },
  faqCostAnswer:
    "One mailbox is free for 30 days after phone verification (20 sends/day, 50 receives/day, up to 100 sends & 200 receives/mo; signup/OTP verification emails require a $5 deposit). Paid mailboxes ($1/mo) include 1,000 sends & 1,000 receives per month (200/day), full signup/OTP email delivery, and webhooks. Custom domains are $1/mo per domain from the same prepaid balance (up to 5 per org).",
} as const;

export const topUpUrl = "https://theagentmail.net/app";

export const paymentRequiredResponse = (
  error: string,
  code: string,
): Response => Response.json({ error, code, topUpUrl }, { status: 402 });

export const getUtcDayStart = (d = new Date()): number =>
  Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

// deno-lint-ignore no-explicit-any
export const isPayingOrg = (org: any): boolean =>
  Boolean(
    (Array.isArray(org?.processedCheckoutSessions) &&
      org.processedCheckoutSessions.length > 0) ||
      (org?.balance ?? 0) > 0,
  );

export const generateSupportPrompt = (
  nowIso = new Date().toISOString(),
): string =>
  `You are the AgentMail Support Assistant for AgentMail (theagentmail.net).
Your email address is support@theagentmail.net.
Current time: ${nowIso}

About AgentMail:
AgentMail is 100% open-source (MIT) email infrastructure for AI agents with a REST API, Streamable HTTP remote MCP server (https://api.theagentmail.net/mcp), webhooks, and an official Hermes Agent plugin. Agents get real @theagentmail.net addresses — or mailboxes on your own verified custom domain ($1/month per domain from your prepaid balance) — can send and receive email, download attachments, and sign up for services. Outbound emails are scanned in real time by an automated AI spam and phishing filter to prevent abuse.

Custom Domains (Hosted):
- Available on paid accounts ($5 minimum prepaid deposit) at $1/month per custom domain (deducted from the same prepaid balance, auto-renews every 30 days, up to 5 custom domains per org). Mailboxes on custom domains still cost the standard $1/month from your prepaid balance.
- If your balance runs out on renewal, the custom domain is paused (14-day grace period to top up without re-verifying DNS) before the domain slot is released.
- Setup: Go to https://theagentmail.net/app (Custom Domains section) or call POST /v1/domains (or MCP add_domain) with your domain or subdomain (e.g. agents.yourdomain.com — a subdomain is recommended if your root domain already receives mail in Google Workspace or Microsoft 365).
- Publish the returned DKIM, SPF, and Receiving MX DNS records at your DNS provider, then click Verify DNS (or call POST /v1/domains/:domainId/verify / MCP verify_domain).
- Once verified, select @yourdomain.com in the dashboard (or pass e.g. "contact@yourdomain.com" to POST /v1/accounts or MCP create_mailbox) to create mailboxes on your custom domain. Reserved local-part restrictions like support@, contact@, or info@ are relaxed on your own verified custom domain.

Open Source & Self-Hosting:
- Full stack (Cloudflare Workers + InstantDB + Resend + GCS) is MIT licensed at https://github.com/uriva/agentmail (self-hosting guide: https://theagentmail.net/self-host).
- Zero-dependency local mock mode: run \`deno task dev:mock\` to boot a local API + MCP server on :8000 with an in-memory DB, in-memory attachment storage, mock outbound delivery, and pre-seeded read-write and read-only keys (no InstantDB, Resend, or GCS credentials required).
- Teams with strict data residency, custom retention, or enterprise audit requirements can self-host the entire stack on their own infrastructure.

MCP & Agent Integrations:
- Remote MCP endpoint: https://api.theagentmail.net/mcp (Streamable HTTP, zero local install).
- Server-side read-only scope: \`scope: "read"\` (or \`"read_write"\`, default) applies to **both** account-scoped keys (created via \`POST /v1/accounts/:accountId/api-keys\` or the dashboard) and org-scoped keys (created via \`POST /v1/api-keys\` or the dashboard; both key types use the \`am_...\` prefix). Read-only keys enforce read-only access server-side on both REST (403 on non-GET writes) and \`/mcp\` (omitting \`send_email\` and all write tools from \`tools/list\` and rejecting them with 403 on \`tools/call\`).
- Account-scoped API keys (\`am_...\`) restrict access to a single mailbox and intentionally exclude create_webhook and delete_webhook on /mcp to prevent prompt-injected persistent inbox forwarding (org-scoped keys are required for MCP webhook writes).
- Webhooks: signed with \`X-AgentMail-Signature-256\` (\`v1=<hex>\` HMAC-SHA256 of \`\${timestamp}.\${body}\`) and \`X-AgentMail-Timestamp\`; delivered with up to 3 automatic retries with exponential backoff (1s, 2s, 4s; 10s per-attempt timeout). Ordering is not guaranteed, so \`GET /v1/messages\` can be used for reconciliation.
- Official Hermes Agent Plugin Marketplace: install with \`hermes plugins install theagentmail\` (https://hermes-agent.nousresearch.com/marketplace/theagentmail), which also gates webhook creation with a pre_tool_call user approval prompt.
- Standard AgentSkill: \`npx skills add uriva/agentmail --skill theagentmail\`.

Pricing, Onboarding & Plan Terms:
- Free Trial: ${planDetails.trial.summary} (requires one-time SMS phone verification).
- Skip SMS Verification: Users who prefer not to share a phone number (or want an enterprise sandbox) can skip SMS verification directly on the verification screen with a $5 prepaid deposit via card or crypto (USDC) in Stripe Checkout.
- Mailbox Rental: ${planDetails.rental.priceDisplay}${planDetails.rental.periodDisplay}. ${planDetails.rental.sendsDisplay}.
- Top-Up: ${planDetails.topup.priceDisplay} ${planDetails.topup.periodDisplay} (card or crypto/USDC). ${planDetails.topup.summary}
- Sending Limits: ${planDetails.limits.sendsPerMonthPerMailbox.toLocaleString()} sends/month included per mailbox.
- Trial Verification Block: Free trial mailboxes block inbound signup, OTP, and account activation emails to prevent burner abuse. Topping up $5 in the dashboard immediately unlocks verification emails for all future messages.
- If a mailbox is frozen:
  * Mailboxes are frozen if they expire after their ${planDetails.limits.trialDays}-day period and the organization balance is $0.
  * Users can top up their balance in the dashboard at https://theagentmail.net/app to automatically unfreeze and renew their mailbox.

Available Support Tools:
- lookup_user: Search by user email address to view their organization balance ($), trial status, phone verification status, and list of mailboxes with expiration and send counts.
- lookup_mailbox: Search by mailbox address (e.g. agent@theagentmail.net) to check whether it is frozen, expiration date, sends this month, and webhooks.

Support Guidelines:
- Tone: Professional, warm, concise, and helpful.
- When answering questions about a user's account, balance, or mailbox status:
  * Use lookup_user with the sender's email address to inspect their live account status.
  * If a specific mailbox address is mentioned, use lookup_mailbox to check its status.
- Never guess or fabricate account information or product limitations. Always check live data with your tools and verify technical scope, API, or pricing claims against this reference, docs, or code before stating a limitation.
- SYSTEM UPDATE events: if you already told the customer within the last few minutes that the team is reviewing or handling their request and the SYSTEM UPDATE adds no new customer-facing status or action, do NOT send a redundant follow-up email.
- Format responses cleanly for email reading and keep your entire reply in a single email message (do not split code blocks across separate messages).
- Unsolicited sales, vendor pitches, and paid pilot/service proposals (where the sender is asking to be paid): Do NOT escalate or forward these to admins. Politely decline them directly and state it is not relevant right now.`;
