import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";
import { planDetails } from "../../src/planData.ts";

const trackDocsCtaClick = (label: string, location: string) => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("docs_cta_clicked", { path: "/docs", label, location });
  }).catch(() => {});
};

const Section = ({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: preact.ComponentChildren;
}) => (
  <section id={id} class="scroll-mt-20 mb-16">
    <h2 class="text-2xl font-bold text-white mb-6 pb-2 border-b border-slate-700">
      {title}
    </h2>
    {children}
  </section>
);

const Endpoint = ({
  method,
  path,
  description,
  children,
}: {
  method: string;
  path: string;
  description: string;
  children?: preact.ComponentChildren;
}) => {
  const methodColor = method === "GET"
    ? "text-green-400 bg-green-400/10"
    : method === "POST"
    ? "text-blue-400 bg-blue-400/10"
    : method === "DELETE"
    ? "text-red-400 bg-red-400/10"
    : "text-yellow-400 bg-yellow-400/10";
  return (
    <div class="mb-8 last:mb-0">
      <div class="flex items-center gap-3 mb-2 flex-wrap">
        <span
          class={`font-mono text-xs font-bold px-2 py-0.5 rounded ${methodColor} w-16 text-center`}
        >
          {method}
        </span>
        <code class="text-sm text-white">{path}</code>
      </div>
      <p class="text-slate-400 text-sm mb-3">{description}</p>
      {children}
    </div>
  );
};

const TocLink = ({ href, children }: { href: string; children: string }) => (
  <a
    href={href}
    class="text-slate-400 hover:text-white transition-colors text-sm"
  >
    {children}
  </a>
);

const Docs = () => {
  const { user } = useAuth();
  const ctaHref = buildLoginHref(Boolean(user));
  const paidCtaHref = buildLoginHref(Boolean(user), "paid");

  return (
    <div class="max-w-3xl mx-auto">
      <h1 class="text-4xl font-bold text-white mb-2">API Documentation</h1>
      <p class="text-slate-400 mb-6">
        Base URL:{" "}
        <code class="text-white bg-slate-800 px-2 py-0.5 rounded">
          https://api.theagentmail.net
        </code>{" "}
        ·{" "}
        <a
          href="https://theagentmail.net/openapi.json"
          class="text-blue-400 hover:text-blue-300 font-mono text-sm"
        >
          OpenAPI 3.1 JSON
        </a>
      </p>

      <div class="mb-8 p-5 rounded-xl border border-blue-500/30 bg-blue-500/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p class="text-white font-medium text-sm">
            Ready to test the REST API or Remote MCP?
          </p>
          <p class="text-slate-400 text-xs mt-1">
            Free {planDetails.limits.trialDays}-day{" "}
            <span class="font-mono text-slate-200">@theagentmail.net</span>{" "}
            trial (SMS check), or skip SMS &amp; unlock OTP emails right away
            with {planDetails.topup.priceDisplay} prepaid (
            {planDetails.rental.priceDisplay}/mo flat).
          </p>
        </div>
        <div class="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          <a
            href={ctaHref}
            onClick={() =>
              trackDocsCtaClick("Get a free 30-day inbox →", "hero")}
            class="text-center px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors"
          >
            Get a free 30-day inbox →
          </a>
          <a
            href={paidCtaHref}
            onClick={() => trackDocsCtaClick("Skip SMS ($5 prepaid)", "hero")}
            class="text-center px-4 py-2.5 border border-emerald-500/50 hover:border-emerald-400 text-emerald-300 hover:text-emerald-200 text-sm font-medium rounded-lg transition-colors"
          >
            Skip SMS ({planDetails.topup.priceDisplay} prepaid)
          </a>
        </div>
      </div>

    {/* Table of contents */}
    <nav class="mb-12 p-6 bg-slate-800/50 border border-slate-700 rounded-xl">
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <TocLink href="#getting-started">Getting started</TocLink>
        <TocLink href="#authentication">Authentication</TocLink>
        <TocLink href="#accounts">Accounts</TocLink>
        <TocLink href="#domains">Custom Domains</TocLink>
        <TocLink href="#messages">Messages</TocLink>
        <TocLink href="#attachments">Attachments</TocLink>
        <TocLink href="#webhooks">Webhooks</TocLink>
        <TocLink href="#billing">Billing & Limits</TocLink>
        <TocLink href="#organizations">Organizations</TocLink>
        <TocLink href="#errors">Errors</TocLink>
        <TocLink href="#mcp">Remote MCP Server</TocLink>
        <TocLink href="#sdk">TypeScript &amp; Python</TocLink>
        <TocLink href="#opencode">Agent Skills &amp; llms.txt</TocLink>
      </div>
    </nav>

    {/* Getting started */}
    <Section id="getting-started" title="Getting started">
      <div class="text-slate-400 space-y-4 text-sm">
        <p>
          AgentMail gives your AI agent its own email address. Here's how to set
          it up.
        </p>

        <div class="p-4 bg-slate-800/50 rounded-lg border border-slate-700">
          <h4 class="text-white font-medium mb-2">
            1. Sign in and create an org
          </h4>
          <p>
            <a href="/login" class="text-blue-400 hover:text-blue-300">
              Sign in
            </a>{" "}
            with your work or personal email (disposable domains aren't
            supported). Then
            create an organization from the{" "}
            <a href="/app" class="text-blue-400 hover:text-blue-300">
              dashboard
            </a>
            . You'll need an org admin token for the next step -- generate one
            from the Admin section.
          </p>
        </div>

        <div class="p-4 bg-slate-800/50 rounded-lg border border-slate-700">
          <h4 class="text-white font-medium mb-2">
            2. Create an email account for your agent
          </h4>
          <CodeBlock
            code={`curl -X POST https://api.theagentmail.net/v1/accounts \\
  -H "Authorization: Bearer am_..." \\
  -H "Content-Type: application/json" \\
  -d '{"address": "my-agent@theagentmail.net"}'`}
          />
        </div>

        <div class="p-4 bg-slate-800/50 rounded-lg border border-slate-700">
          <h4 class="text-white font-medium mb-2">
            3. Create a token scoped to that account
          </h4>
          <p class="mb-3">
            Use the account ID from the previous response. This token only has
            access to this one mailbox -- safe to give to your agent.
          </p>
          <CodeBlock
            code={`curl -X POST https://api.theagentmail.net/v1/accounts/ACCOUNT_ID/api-keys \\
  -H "Authorization: Bearer am_..." \\
  -H "Content-Type: application/json" \\
  -d '{"name": "my-agent-key"}'`}
          />
          <p class="text-slate-500 text-xs mt-2">
            Save the <code class="text-white">key</code>{" "}
            from the response. It's only shown once.
          </p>
        </div>

        <div class="p-4 bg-slate-800/50 rounded-lg border border-slate-700">
          <h4 class="text-white font-medium mb-2">
            4. Give your agent the token and this docs page
          </h4>
          <p>
            Pass the account token and{" "}
            <code class="text-white">
              https://theagentmail.net/docs
            </code>{" "}
            to your AI agent. It can read the API reference and start sending
            and receiving email on its own.
          </p>
        </div>

        <p class="text-xs text-slate-500 pt-1">
          Evaluating alternatives or QA email testing suites? Compare{" "}
          <a href="/compare" class="text-blue-400 hover:text-blue-300">
            AgentMail vs alternatives
          </a>{" "}
          and{" "}
          <a
            href="/compare/agentmail-vs-mailslurp"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs MailSlurp
          </a>
          .
        </p>
      </div>
    </Section>

    {/* Authentication */}
    <Section id="authentication" title="Authentication">
      <div class="text-slate-400 space-y-3 text-sm">
        <p>
          All API endpoints require a Bearer token in the Authorization header.
        </p>
        <CodeBlock code={`Authorization: Bearer am_...`} />
        <p>There are two types of tokens:</p>
        <div class="space-y-4 mt-4">
          <div class="p-4 bg-slate-800/50 rounded-lg border border-slate-700">
            <h4 class="text-white font-medium mb-1">Org tokens</h4>
            <p>
              Full access to all accounts in your organization. Create and
              delete accounts, send and receive email, manage webhooks, and
              manage balance. Created from the dashboard.
            </p>
          </div>
          <div class="p-4 bg-slate-800/50 rounded-lg border border-slate-700">
            <h4 class="text-white font-medium mb-1">Account tokens</h4>
            <p>
              Scoped to a single email account. Can send and receive email,
              manage webhooks, and view account info. Cannot access other
              accounts or create new ones (returns 403). Created
              programmatically via{" "}
              <code class="text-white">
                POST /v1/accounts/:id/api-keys
              </code>
              .
            </p>
            <p class="mt-2">
              Pass <code class="text-white">{`"scope": "read"`}</code>{" "}
              when creating a key (or select <strong>Read-only</strong>{" "}
              in the dashboard) to enforce server-side read-only access: writes
              like{" "}
              <code class="text-white">POST /v1/messages</code>, webhook
              mutations, and MCP <code class="text-white">send_email</code>{" "}
              are blocked with <code class="text-white">403 FORBIDDEN</code>.
            </p>
            <p class="mt-2">
              Account tokens can use shortcut routes that omit the account ID --
              the server infers it from the token. For example,{" "}
              <code class="text-white">POST /v1/messages</code> instead of{" "}
              <code class="text-white">
                POST /v1/accounts/:accountId/messages
              </code>
              . See each endpoint section for the shortcut path.
            </p>
          </div>
        </div>
      </div>
    </Section>

    {/* Accounts */}
    <Section id="accounts" title="Accounts">
      <Endpoint
        method="POST"
        path="/v1/accounts"
        description={`Create a new email account. First account is free for ${planDetails.limits.trialDays} days upon phone verification. Additional accounts cost ${planDetails.rental.priceDisplay}/month from your prepaid balance.`}
      >
        <p class="text-xs text-slate-500 mb-2">Request body</p>
        <CodeBlock
          lang="json"
          code={`{
  "address": "my-agent@theagentmail.net",
  "displayName": "My Agent"  // optional
}`}
        />
        <p class="text-xs text-slate-500 mt-4 mb-2">Response (201)</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "id": "abc123",
    "address": "my-agent@theagentmail.net",
    "displayName": "My Agent",
    "createdAt": 1709136000000,
    "expiresAt": 1711728000000,
    "isFrozen": false,
    "sendsThisMonth": 0
  }
}`}
        />
        <p class="text-slate-500 text-xs mt-2">
          Reserved addresses (<code>uri</code>,{" "}
          <code>support</code>) cannot be created on{" "}
          <code>@theagentmail.net</code>. Once you verify a custom domain (see
          {" "}
          <a href="#domains" class="text-blue-400 hover:text-blue-300">
            Custom Domains
          </a>
          ), you can pass a full address like{" "}
          <code>contact@yourdomain.com</code>{" "}
          and use any local-part on your domain.
        </p>
        <p class="text-slate-500 text-xs mt-2">
          Mailboxes on your own verified domain skip the outbound content judge
          by default, since that mail does not leave from the shared pool, and
          accept <code>skipOutboundScan: false</code> to put them back under it.
          {" "}
          <code>@theagentmail.net</code>{" "}
          mailboxes are always judged, and the hardcoded scam-phrase list
          applies to every mailbox.
        </p>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/v1/accounts"
        description="List all email accounts in your organization."
      >
        <p class="text-xs text-slate-500 mb-2">Response</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": [
    {
      "id": "abc123",
      "address": "my-agent@theagentmail.net",
      "displayName": "My Agent",
      "createdAt": 1709136000000,
      "expiresAt": 1711728000000,
      "isFrozen": false,
      "sendsThisMonth": 0
    }
  ]
}`}
        />
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/v1/accounts"
        description="Turn the outbound content judge on or off for every mailbox on the domains you name."
      >
        <p class="text-xs text-slate-500 mb-2">
          Body:{" "}
          <code>
            {`{ "domains": ["yourdomain.com"], "skipOutboundScan": true }`}
          </code>
        </p>
        <p class="text-slate-500 text-xs mt-2">
          Handy for mailboxes created before the opt-out existed. Mailboxes on
          {" "}
          <code>@theagentmail.net</code> are never changed and come back under
          {" "}
          <code>skipped</code>.
        </p>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/v1/accounts/:accountId"
        description="Get details for a specific account. With an account token: GET /v1/account"
      />

      <Endpoint
        method="DELETE"
        path="/v1/accounts/:accountId"
        description="Delete an email account. With an account token: DELETE /v1/account"
      >
        <p class="text-slate-500 text-xs">
          Permanently deletes the mailbox along with its messages, attachments,
          and webhooks. The address becomes available for reuse.
        </p>
      </Endpoint>
    </Section>

    {/* Custom Domains */}
    <Section id="domains" title="Custom Domains">
      <div class="text-slate-400 text-sm space-y-3 mb-6">
        <p>
          Paid organizations ({planDetails.topup.priceDisplay}{" "}
          minimum deposit) can connect up to 5 custom domains (or subdomains
          such as <code class="text-white">agents.yourdomain.com</code>) for
          {" "}
          <strong class="text-white">
            ${planDetails.limits.customDomainMonthlyCostDollars}/month per
            domain
          </strong>{" "}
          from the same prepaid balance (auto-renews every 30 days, with a{" "}
          {planDetails.limits.customDomainGraceDays}-day grace period if
          paused). Mailboxes on verified custom domains cost the standard{" "}
          {planDetails.rental.priceDisplay}/month from your prepaid balance.
        </p>
        <p class="text-xs text-slate-500">
          Tip: If your root domain already receives email in Google Workspace or
          Microsoft 365, use a subdomain like{" "}
          <code class="text-white">agents.yourdomain.com</code>{" "}
          so the inbound MX record does not conflict with your existing mail.
          See the step-by-step{" "}
          <a
            href="/guides/custom-domains"
            class="text-blue-400 hover:text-blue-300"
          >
            Custom Domains Guide →
          </a>
        </p>
      </div>

      <Endpoint
        method="POST"
        path="/v1/domains"
        description="Register a custom domain (org token required) and retrieve the DKIM, SPF, and Receiving MX DNS records to publish."
      >
        <p class="text-xs text-slate-500 mb-2">Request body</p>
        <CodeBlock
          lang="json"
          code={`{
  "name": "agents.yourdomain.com"
}`}
        />
        <p class="text-xs text-slate-500 mt-4 mb-2">Response (201)</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "id": "dom_123",
    "name": "agents.yourdomain.com",
    "status": "not_started",
    "verified": false,
    "records": [
      { "record": "DKIM", "name": "resend._domainkey", "type": "TXT", "value": "p=...", "status": "not_started" },
      { "record": "SPF", "name": "send", "type": "MX", "value": "feedback-smtp...", "priority": 10, "status": "not_started" },
      { "record": "SPF", "name": "send", "type": "TXT", "value": "v=spf1 include:amazonses.com ~all", "status": "not_started" },
      { "record": "Receiving", "name": "agents.yourdomain.com", "type": "MX", "value": "inbound-smtp...", "priority": 10, "status": "not_started" }
    ],
    "createdAt": 1709136000000,
    "verifiedAt": null
  }
}`}
        />
      </Endpoint>

      <Endpoint
        method="POST"
        path="/v1/domains/:domainId/verify"
        description="Trigger DNS verification for a custom domain and return its latest status and per-record statuses."
      />

      <Endpoint
        method="GET"
        path="/v1/domains"
        description="List all custom domains registered for your organization. Use GET /v1/domains/:domainId to refresh a pending domain's status."
      />

      <Endpoint
        method="DELETE"
        path="/v1/domains/:domainId"
        description="Remove a custom domain (delete any mailboxes on that domain first)."
      />
    </Section>

    {/* Messages */}
    <Section id="messages" title="Messages">
      <Endpoint
        method="POST"
        path="/v1/accounts/:accountId/messages"
        description={`Send an email from this account. ${planDetails.limits.sendsPerMonthPerMailbox.toLocaleString()} sends/month included per mailbox. With an account token: POST /v1/messages`}
      >
        <p class="text-xs text-slate-500 mb-2">Request body</p>
        <CodeBlock
          lang="json"
          code={`{
  "to": ["human@example.com"],
  "cc": ["other@example.com"],       // optional
  "bcc": ["hidden@example.com"],     // optional
  "subject": "Hello from my agent",
  "text": "Plain text body",
  "html": "<p>HTML body</p>",        // optional
  "inReplyTo": "<msgid@example>",    // optional, for threading
  "references": "<msgid@example>",   // optional
  "attachments": [                   // optional
    {
      "filename": "report.pdf",
      "contentType": "application/pdf",
      "content": "base64-encoded-data"
    }
  ]
}`}
        />
        <p class="text-xs text-slate-500 mt-4 mb-2">Response (201)</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "id": "msg_123",
    "from": "my-agent@theagentmail.net",
    "to": ["human@example.com"],
    "subject": "Hello from my agent",
    "status": "sent",
    "timestamp": 1709136000000
  }
}`}
        />
      </Endpoint>

      <Endpoint
        method="GET"
        path="/v1/accounts/:accountId/messages"
        description="List all messages (inbound and outbound) for this account, sorted by most recent first. With an account token: GET /v1/messages"
      >
        <p class="text-xs text-slate-500 mb-2">Response</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": [
    {
      "id": "msg_123",
      "from": "sender@gmail.com",
      "to": ["my-agent@theagentmail.net"],
      "subject": "Re: Hello",
      "direction": "inbound",
      "status": "received",
      "timestamp": 1709137000000
    }
  ]
}`}
        />
      </Endpoint>

      <Endpoint
        method="GET"
        path="/v1/accounts/:accountId/messages/:messageId"
        description="Get a single message with full body content and attachment metadata. With an account token: GET /v1/messages/:messageId"
      >
        <p class="text-xs text-slate-500 mb-2">Response</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "id": "msg_123",
    "from": "sender@gmail.com",
    "to": ["my-agent@theagentmail.net"],
    "subject": "Re: Hello",
    "bodyText": "Full message body...",
    "bodyHtml": "<p>Full HTML body...</p>",
    "direction": "inbound",
    "status": "received",
    "timestamp": 1709137000000,
    "attachments": [
      {
        "id": "att_456",
        "filename": "photo.jpg",
        "contentType": "image/jpeg",
        "size": 245000
      }
    ]
  }
}`}
        />
      </Endpoint>
    </Section>

    {/* Attachments */}
    <Section id="attachments" title="Attachments">
      <Endpoint
        method="GET"
        path="/v1/accounts/:accountId/messages/:messageId/attachments/:attachmentId"
        description="Get a signed download URL for an attachment. The URL is valid for 1 hour. With an account token: GET /v1/messages/:messageId/attachments/:attachmentId"
      >
        <p class="text-xs text-slate-500 mb-2">Response</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "url": "https://storage.googleapis.com/...",
    "filename": "photo.jpg",
    "contentType": "image/jpeg",
    "expiresAt": 1709140600000
  }
}`}
        />
      </Endpoint>
    </Section>

    {/* Webhooks */}
    <Section id="webhooks" title="Webhooks">
      <div class="text-slate-400 text-sm mb-6">
        <p>
          Register a webhook URL to get notified when your account receives
          email. Delivered messages send an email.received event; blocked free
          trial verification emails send a content-free email.blocked event with
          the mailbox, reason, and unlock path.
        </p>
      </div>

      <Endpoint
        method="POST"
        path="/v1/accounts/:accountId/webhooks"
        description="Register a webhook for inbound email notifications. With an account token: POST /v1/webhooks"
      >
        <p class="text-xs text-slate-500 mb-2">Request body</p>
        <CodeBlock
          lang="json"
          code={`{
  "url": "https://my-agent.example.com/inbox"
}`}
        />
        <p class="text-xs text-slate-500 mt-4 mb-2">Response (201)</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "id": "wh_789",
    "url": "https://my-agent.example.com/inbox",
    "secret": "whsec_abc123...",
    "active": true,
    "createdAt": 1709136000000
  }
}`}
        />
        <p class="text-slate-500 text-xs mt-2">
          Save the <code class="text-white">secret</code>{" "}
          -- it's only returned on creation. Use it to verify webhook
          signatures.
        </p>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/v1/accounts/:accountId/webhooks"
        description="List all webhooks for this account. With an account token: GET /v1/webhooks"
      />

      <Endpoint
        method="DELETE"
        path="/v1/accounts/:accountId/webhooks/:webhookId"
        description="Delete a webhook. With an account token: DELETE /v1/webhooks/:webhookId"
      />

      <div class="mt-8 p-6 bg-slate-800/50 border border-slate-700 rounded-xl">
        <h4 class="text-white font-medium mb-3">Webhook delivery format</h4>
        <p class="text-slate-400 text-sm mb-3">
          When an email arrives, we POST a JSON payload to your webhook URL:
        </p>
        <CodeBlock
          lang="json"
          code={`{
  "event": "email.received",
  "data": {
    "id": "msg_123",
    "account_id": "abc123",
    "account_address": "my-agent@theagentmail.net",
    "from": "sender@gmail.com",
    "to": ["my-agent@theagentmail.net"],
    "cc": ["other@example.com"],
    "subject": "Hello",
    "text": "Message body...",
    "html": "<p>Message body...</p>",
    "messageId": "<external-msgid@gmail.com>",
    "inReplyTo": "",
    "references": "",
    "attachments": [
      {
        "id": "att_456",
        "filename": "doc.pdf",
        "contentType": "application/pdf",
        "size": 12345
      }
    ]
  },
  "timestamp": 1709137000000
}`}
        />
        <p class="text-slate-400 text-sm mt-5 mb-3">
          A trial verification email is not delivered. Instead, the webhook
          receives this content-free event with the mailbox and the $5 unlock
          path; it never includes the blocked email's sender, subject, or body.
        </p>
        <CodeBlock
          lang="json"
          code={`{
  "event": "email.blocked",
  "data": {
    "id": "msg_123",
    "account_id": "abc123",
    "account_address": "my-agent@theagentmail.net",
    "reason": "trial_verification",
    "mailbox": "my-agent@theagentmail.net",
    "message": "This verification email was blocked because free trial mailboxes do not receive signup, OTP, or account activation emails.",
    "unlockUrl": "https://theagentmail.net/app",
    "nextStep": "Add a one-time $5 prepaid balance, then click Resend in your app."
  },
  "timestamp": 1709137000000
}`}
        />
      </div>

      <div class="mt-6 p-6 bg-slate-800/50 border border-slate-700 rounded-xl">
        <h4 class="text-white font-medium mb-3">Signature verification</h4>
        <p class="text-slate-400 text-sm mb-3">
          Every webhook delivery includes these headers:
        </p>
        <ul class="text-slate-400 text-sm mb-3 list-disc list-inside space-y-1">
          <li>
            <code class="text-white">X-AgentMail-Signature-256</code> —{" "}
            <code class="text-white">v1=&lt;hex&gt;</code> HMAC-SHA256 digest of
            {" "}
            <code class="text-white">{`\${timestamp}.\${body}`}</code>
          </li>
          <li>
            <code class="text-white">X-AgentMail-Timestamp</code>{" "}
            — millisecond timestamp of when the delivery was sent
          </li>
        </ul>
        <p class="text-slate-400 text-sm mb-3">
          Verify the timestamp-bound signature in constant time using your
          webhook secret, and reject requests outside a 5-minute window to
          prevent replay attacks. Failed deliveries are retried up to 3 times
          with exponential backoff (1s, 2s, 4s; 10s per-attempt timeout). For
          strict ordering or reconciliation, poll{" "}
          <code class="text-white">GET /v1/messages</code>.
        </p>
        <CodeBlock
          lang="typescript"
          code={`import { createHmac, timingSafeEqual } from "crypto";

const verifyWebhook = (
  body: string,
  signature256: string | null,
  timestamp: string | null,
  secret: string,
) => {
  if (!signature256?.startsWith("v1=") || !timestamp) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
    return false;
  }
  const expected = createHmac("sha256", secret)
    .update(\`\${timestamp}.\${body}\`)
    .digest("hex");
  const provided = signature256.slice(3).toLowerCase();
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"));
};

// In your webhook handler:
// const body = await req.text();
// const sig = req.headers.get("x-agentmail-signature-256");
// const ts = req.headers.get("x-agentmail-timestamp");
// if (!verifyWebhook(body, sig, ts, process.env.AGENTMAIL_WEBHOOK_SECRET!)) {
//   return new Response("Unauthorized", { status: 401 });
// }`}
        />
      </div>
    </Section>

    {/* Billing & Limits */}
    <Section id="billing" title="Billing & Limits">
      <div class="text-slate-400 text-sm space-y-3 mb-6">
        <p>
          AgentMail offers straightforward mailbox rentals with transparent
          volume allowances:
        </p>
        <ul class="list-disc list-inside space-y-1 text-slate-300">
          <li>
            <strong>Free trial:</strong> {planDetails.trial.summary}
          </li>
          <li>
            <strong>Rental:</strong> {planDetails.rental.priceDisplay}
            {planDetails.rental.periodDisplay}. {planDetails.topup.priceDisplay}
            {" "}
            minimum deposit into your prepaid wallet ({planDetails.topup.summary
              .toLowerCase()}).
          </li>
          <li>
            <strong>
              Paid Mailbox Limits ({planDetails.rental.priceDisplay}/mo):
            </strong>{" "}
            {planDetails.limits.paid.sendsPerMonth.toLocaleString()}{" "}
            sends/month and{" "}
            {planDetails.limits.paid.receivesPerMonth.toLocaleString()}{" "}
            receives/month (capped at {planDetails.limits.paid.sendsPerDay}{" "}
            sends/day and {planDetails.limits.paid.receivesPerDay}{" "}
            receives/day). Daily limits reset at 00:00 UTC. Contact support if
            you need custom limits.
          </li>
          <li>
            <strong>Trial Mailbox Limits:</strong>{" "}
            {planDetails.limits.trial.sendsPerDay} sends/day (up to{" "}
            {planDetails.limits.trial.sendsPerMonth}/mo) and{" "}
            {planDetails.limits.trial.receivesPerDay} receives/day (up to{" "}
            {planDetails.limits.trial.receivesPerMonth}/mo). Inbound signup,
            OTP, and account activation emails are blocked on free trials until
            a {planDetails.topup.priceDisplay} deposit is added.
          </li>
          <li>
            <strong>Webhooks:</strong>{" "}
            Real-time webhooks (up to 5 per mailbox) for all accepted emails.
          </li>
        </ul>
      </div>

      <div class="text-slate-400 text-sm space-y-3 mb-6">
        <h4 class="text-white font-medium">Real-time outbound protection</h4>
        <p>
          Every outbound email is inspected in real time by an automated AI spam
          and phishing filter before leaving the server. Phishing, credential
          harvesting, deceptive impersonation, and unsolicited mass spam are
          immediately blocked with a{" "}
          <code class="text-white">400 Bad Request</code> (code{" "}
          <code class="text-white">SPAM_REJECTED</code>). Mailboxes on{" "}
          <code class="text-white">@theagentmail.net</code>{" "}
          share one sending reputation and are always inspected; mailboxes on a
          domain you own are not, because that mail is not an unsolicited blast
          from a shared pool. A small hardcoded scam-phrase list rejects known
          scam copy for every mailbox, owned domains included.
        </p>
      </div>

      <Endpoint
        method="POST"
        path="/v1/billing/checkout"
        description={`Create a Stripe checkout session to top up ${planDetails.topup.priceDisplay} into your organization's prepaid balance.`}
      >
        <p class="text-xs text-slate-500 mb-2">
          Request body (optional; redirect URLs must be on{" "}
          <code>https://theagentmail.net</code>)
        </p>
        <CodeBlock
          lang="json"
          code={`{
  "successUrl": "https://theagentmail.net/app?checkout=success&session_id={CHECKOUT_SESSION_ID}",
  "cancelUrl": "https://theagentmail.net/app?checkout=cancelled"
}`}
        />
        <p class="text-xs text-slate-500 mt-4 mb-2">Response (200)</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "checkoutUrl": "https://checkout.stripe.com/c/pay/cs_..."
  }
}`}
        />
      </Endpoint>

      <Endpoint
        method="GET"
        path="/v1/billing/balance"
        description="Check your organization's prepaid wallet balance."
      >
        <p class="text-xs text-slate-500 mb-2">Response</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "balance": 5.0,
    "admin": false,
    "trialUsed": true
  }
}`}
        />
      </Endpoint>
    </Section>

    {/* Organizations */}
    <Section id="organizations" title="Organizations">
      <div class="text-slate-400 text-sm space-y-3 mb-6">
        <p>
          Each organization has one billing user (the creator) and can have
          additional admins. Balance and accounts belong to the organization,
          not individual users.
        </p>
        <p>
          Organizations are managed from the dashboard. By default, each user
          can create one organization. Contact{" "}
          <a
            href="mailto:support@theagentmail.net"
            class="text-blue-400 hover:text-blue-300"
          >
            support@theagentmail.net
          </a>{" "}
          to create additional organizations.
        </p>
      </div>

      <h4 class="text-white font-medium mb-3">Account API keys</h4>
      <Endpoint
        method="POST"
        path="/v1/accounts/:accountId/api-keys"
        description="Create a token scoped to a single account. Useful for giving an agent access to only its own mailbox without exposing org-level access."
      >
        <p class="text-xs text-slate-500 mb-2">Request body</p>
        <CodeBlock
          lang="json"
          code={`{
  "name": "My agent's key",  // optional
  "scope": "read_write"      // optional: "read_write" (default) or "read"
}`}
        />
        <p class="text-xs text-slate-500 mt-4 mb-2">Response (201)</p>
        <CodeBlock
          lang="json"
          code={`{
  "data": {
    "id": "key_123",
    "key": "am_abc123...",
    "prefix": "am_abc1234",
    "name": "My agent's key",
    "scope": "read_write",
    "createdAt": 1709136000000
  }
}`}
        />
        <p class="text-slate-500 text-xs mt-2">
          The full key is only returned once. Store it securely.
        </p>
      </Endpoint>
    </Section>

    {/* Errors */}
    <Section id="errors" title="Errors">
      <div class="text-slate-400 text-sm mb-4">
        <p>All errors return a JSON object with an error message and code:</p>
      </div>
      <CodeBlock
        lang="json"
        code={`{
  "error": "Human-readable error message",
  "code": "MACHINE_READABLE_CODE"
}`}
      />
      <div class="mt-6 space-y-2">
        {[
          [
            "400",
            "SPAM_REJECTED",
            "Outbound message blocked by real-time spam/phishing scan (or RESERVED_ADDRESS on account creation)",
          ],
          ["401", "UNAUTHORIZED", "Missing or invalid API key / token"],
          [
            "402",
            "INSUFFICIENT_BALANCE",
            "Insufficient prepaid balance (or ACCOUNT_EXPIRED if mailbox is frozen/expired)",
          ],
          [
            "403",
            "FORBIDDEN",
            "Account-scoped token accessing org-level endpoint (or PHONE_VERIFICATION_REQUIRED on trial)",
          ],
          ["404", "NOT_FOUND", "Resource not found"],
          ["409", "ADDRESS_EXISTS", "Email address is already in use"],
          [
            "429",
            "SEND_LIMIT_REACHED",
            "Monthly or daily (DAILY_SEND_LIMIT_REACHED) send limit exceeded",
          ],
          ["500", "INTERNAL_ERROR", "Something went wrong on our end"],
        ].map(([status, code, desc]) => (
          <div
            key={code}
            class="flex items-start gap-3 py-2 px-3 bg-slate-800/30 rounded"
          >
            <span class="text-yellow-400 font-mono text-sm w-8 shrink-0">
              {status}
            </span>
            <code class="text-white text-sm w-36 shrink-0">{code}</code>
            <span class="text-slate-400 text-sm">{desc}</span>
          </div>
        ))}
      </div>
    </Section>

    {/* Remote MCP Server */}
    <Section id="mcp" title="Remote MCP Server">
      <div class="text-slate-400 text-sm space-y-3 mb-4">
        <p>
          Connect Claude Code, Claude Desktop, OpenCode, Cursor, Windsurf, or
          any Streamable HTTP MCP client directly to{" "}
          <code class="text-white">https://api.theagentmail.net/mcp</code>{" "}
          — no local bridge or npm install required.
        </p>
        <p class="text-xs text-slate-500">
          Pass an account-scoped API key to restrict the agent to a single
          mailbox (<code class="text-white">get_mailbox</code>,{" "}
          <code class="text-white">list_messages</code>,{" "}
          <code class="text-white">get_message</code>,{" "}
          <code class="text-white">send_email</code>,{" "}
          <code class="text-white">get_attachment_url</code>,{" "}
          <code class="text-white">list_webhooks</code>). Use a{" "}
          <code class="text-white">scope: "read"</code>{" "}
          key to enforce server-side read-only MCP access (omits{" "}
          <code class="text-white">send_email</code>{" "}
          and rejects write tool calls with 403). Org keys also expose{" "}
          <code class="text-white">list_mailboxes</code>,{" "}
          <code class="text-white">create_mailbox</code>,{" "}
          <code class="text-white">list_domains</code>,{" "}
          <code class="text-white">add_domain</code>,{" "}
          <code class="text-white">verify_domain</code>,{" "}
          <code class="text-white">delete_domain</code>,{" "}
          <code class="text-white">get_balance</code>,{" "}
          <code class="text-white">create_webhook</code>, and{" "}
          <code class="text-white">delete_webhook</code>.
        </p>
      </div>
      <p class="text-xs text-slate-500 mb-2">Claude Code (one command)</p>
      <CodeBlock
        code={`claude mcp add --transport http agentmail https://api.theagentmail.net/mcp \\
  --header "Authorization: Bearer am_..."`}
      />
      <p class="text-xs text-slate-500 mt-5 mb-2">
        Cursor / OpenCode / MCP JSON config
      </p>
      <CodeBlock
        lang="json"
        code={`{
  "mcpServers": {
    "agentmail": {
      "url": "https://api.theagentmail.net/mcp",
      "headers": {
        "Authorization": "Bearer am_..."
      }
    }
  }
}`}
      />
    </Section>

    {/* SDK & Zero-Dep Snippets */}
    <Section id="sdk" title="TypeScript & Python Examples">
      <div class="text-slate-400 text-sm mb-4 space-y-2">
        <p>
          No SDK package is required. The REST API works out of the box with
          built-in <code class="text-white">fetch</code>{" "}
          in TypeScript/Node/Deno/Bun or{" "}
          <code class="text-white">requests</code> in Python.
        </p>
        <p class="text-xs text-slate-500">
          Prefer a typed wrapper? The MIT TypeScript client lives directly in{" "}
          <a
            href="https://github.com/uriva/agentmail/tree/main/sdk"
            target="_blank"
            rel="noopener noreferrer"
            class="text-blue-400 hover:text-blue-300"
          >
            github.com/uriva/agentmail/tree/main/sdk
          </a>{" "}
          (imported directly from the repo — not yet published to npm).
        </p>
      </div>
      <p class="text-xs text-slate-500 mb-2">
        Typed SDK from repo (<code class="text-white">sdk/src/index.ts</code>)
      </p>
      <CodeBlock
        lang="typescript"
        code={`import { AgentMailError, createClient } from "./sdk/src/index.ts";

const client = createClient({
  apiKey: Deno.env.get("AGENTMAIL_KEY")!, // or process.env.AGENTMAIL_KEY
});

try {
  // Send an email (account-scoped key omits accountId)
  await client.messages.send({
    to: ["human@example.com"],
    subject: "Hello from my agent",
    text: "Sent with the typed repo client.",
  });

  // List messages & fetch a full thread
  const messages = await client.messages.list();
  const detail = await client.messages.get(messages[0].id);

  // Register an inbound webhook
  const webhook = await client.webhooks.create({
    url: "https://my-agent.example.com/inbox",
  });
  console.log(detail.subject, webhook.secret);
} catch (err) {
  if (err instanceof AgentMailError) {
    console.error(err.status, err.code, err.message);
  }
}`}
      />
      <p class="text-xs text-slate-500 mt-5 mb-2">
        TypeScript (zero dependencies)
      </p>
      <CodeBlock
        lang="typescript"
        code={`const headers = {
  Authorization: \`Bearer \${process.env.AGENTMAIL_KEY}\`,
  "Content-Type": "application/json",
};

// Send an email (account-scoped key)
await fetch("https://api.theagentmail.net/v1/messages", {
  method: "POST",
  headers,
  body: JSON.stringify({
    to: ["human@example.com"],
    subject: "Hello from my agent",
    text: "This email was sent by an AI agent.",
  }),
});

// Check inbox
const { data: messages } = await fetch(
  "https://api.theagentmail.net/v1/messages",
  { headers },
).then((r) => r.json());

// Register a webhook
await fetch("https://api.theagentmail.net/v1/webhooks", {
  method: "POST",
  headers,
  body: JSON.stringify({ url: "https://my-agent.example.com/inbox" }),
});`}
      />
      <p class="text-xs text-slate-500 mt-5 mb-2">Python (requests)</p>
      <CodeBlock
        lang="bash"
        code={`import os, requests

HEADERS = {"Authorization": f"Bearer {os.environ['AGENTMAIL_KEY']}"}

# Send an email
requests.post(
    "https://api.theagentmail.net/v1/messages",
    headers=HEADERS,
    json={
        "to": ["human@example.com"],
        "subject": "Hello from my agent",
        "text": "This email was sent by an AI agent.",
    },
).raise_for_status()

# List inbox messages
messages = requests.get(
    "https://api.theagentmail.net/v1/messages",
    headers=HEADERS,
).json()["data"]`}
      />
    </Section>

    {/* Agent Skills & llms.txt */}
    <Section id="opencode" title="Agent Skills & llms.txt">
      <div class="text-slate-400 text-sm space-y-3">
        <p>
          Point any AI coding agent (Claude Code, OpenCode, Cursor, OpenClaw,
          Codex) at{" "}
          <a
            href="https://theagentmail.net/llms.txt"
            class="text-blue-400 hover:text-blue-300 font-mono"
          >
            https://theagentmail.net/llms.txt
          </a>{" "}
          with an account-scoped API key and it can immediately send, read, and
          wire up webhooks without extra docs.
        </p>
        <p>
          Need a machine-readable schema for codegen, Postman, or tool calling?
          Fetch the static OpenAPI 3.1 spec at{" "}
          <a
            href="https://theagentmail.net/openapi.json"
            class="text-blue-400 hover:text-blue-300 font-mono"
          >
            https://theagentmail.net/openapi.json
          </a>
          .
        </p>
        <p>
          Install the standard AgentSkill for Claude Code, OpenCode, Cursor,
          Codex, and other compatible agents:
        </p>
      </div>
      <div class="mt-4">
        <CodeBlock code={`npx skills add uriva/agentmail --skill theagentmail`} />
      </div>
    </Section>

    {/* Guides & Comparisons */}
    <Section id="guides" title="Guides & Comparisons">
      <div class="grid sm:grid-cols-2 gap-4 text-sm">
        <div class="p-5 bg-slate-800/40 border border-slate-700 rounded-xl">
          <h3 class="text-white font-medium mb-3">Guides</h3>
          <ul class="space-y-2">
            <li>
              <a href="/guides/mcp" class="text-blue-400 hover:text-blue-300">
                Remote MCP Server Guide →
              </a>
            </li>
            <li>
              <a
                href="/guides/custom-domains"
                class="text-blue-400 hover:text-blue-300"
              >
                Custom Domains Guide ($1/mo, zero footer) →
              </a>
            </li>
            <li>
              <a
                href="/guides/e2e-email-testing"
                class="text-blue-400 hover:text-blue-300"
              >
                E2E &amp; QA Email Testing Guide →
              </a>
            </li>
            <li>
              <a
                href="/guides/playwright-email-testing"
                class="text-blue-400 hover:text-blue-300"
              >
                Playwright Email &amp; OTP Testing Guide →
              </a>
            </li>
            <li>
              <a
                href="/guides/gmail-alternative-for-ai-agents"
                class="text-blue-400 hover:text-blue-300"
              >
                Gmail Alternative for AI Agents →
              </a>
            </li>
            <li>
              <a
                href="/guides/hermes-openclaw"
                class="text-blue-400 hover:text-blue-300"
              >
                Hermes Agent &amp; OpenClaw Guide →
              </a>
            </li>
            <li>
              <a
                href="/guides/python"
                class="text-blue-400 hover:text-blue-300"
              >
                Python &amp; LangGraph Guide →
              </a>
            </li>
            <li>
              <a href="/self-host" class="text-blue-400 hover:text-blue-300">
                Self-Host &amp; Local Mock Mode →
              </a>
            </li>
          </ul>
        </div>
        <div class="p-5 bg-slate-800/40 border border-slate-700 rounded-xl">
          <h3 class="text-white font-medium mb-3">Comparisons</h3>
          <ul class="space-y-2">
            <li>
              <a href="/compare" class="text-blue-400 hover:text-blue-300">
                Full Comparison Hub →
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
                AgentMail vs Testmail.app →
              </a>
            </li>
          </ul>
        </div>
      </div>
    </Section>
  </div>
  );
};

export { Docs };
