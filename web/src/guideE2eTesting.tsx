import { planDetails } from "../../src/planData.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { useAuth } from "./db.ts";
import { buildLoginHref } from "./onboardingUx.ts";
import { captureCtaClick } from "./posthog.ts";

const trackCta = captureCtaClick(
  "guide_cta_clicked",
  "/guides/e2e-email-testing",
);

const playwrightSnippet = `import { expect, test } from "@playwright/test";

const API = "https://api.theagentmail.net";
const HEADERS = { Authorization: \`Bearer \${process.env.AGENTMAIL_KEY}\` };

const waitForEmail = async (subjectMatch: RegExp, sinceMs: number) => {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(\`\${API}/v1/messages\`, { headers: HEADERS });
    const { data } = await res.json();
    if (
      data.some(
        (m: { direction: string; status: string; timestamp: number }) =>
          m.direction === "inbound" &&
          m.status === "blocked" &&
          m.timestamp >= sinceMs,
      )
    ) {
      throw new Error(
        "Trial mailbox blocked OTP/verification email — unlock immediately with a $5 prepaid deposit (no subscription) at https://theagentmail.net/app?intent=paid",
      );
    }
    const match = data.find(
      (m: { direction: string; timestamp: number; subject: string }) =>
        m.direction === "inbound" &&
        m.timestamp >= sinceMs &&
        subjectMatch.test(m.subject),
    );
    if (match) {
      const full = await fetch(\`\${API}/v1/messages/\${match.id}\`, {
        headers: HEADERS,
      });
      return (await full.json()).data;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Timed out waiting for verification email");
};

test("password reset email delivers working link", async ({ page }) => {
  const startedAt = Date.now();
  await page.goto("https://staging.yourapp.com/forgot-password");
  await page.fill('input[type="email"]', "qa-bot@theagentmail.net");
  await page.click('button[type="submit"]');

  const msg = await waitForEmail(/reset your password/i, startedAt);
  const resetUrl = msg.bodyText.match(/https:\\/\\/staging\\.yourapp\\.com\\/reset\\?[^\\s]+/)?.[0];
  expect(resetUrl).toBeTruthy();

  await page.goto(resetUrl!);
  await expect(page.getByText("Choose a new password")).toBeVisible();
});`;

const playwrightOtpSnippet = `import { expect, test } from "@playwright/test";

const API = "https://api.theagentmail.net";
const HEADERS = { Authorization: \`Bearer \${process.env.AGENTMAIL_KEY}\` };

const waitForOtp = async (sinceMs: number) => {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(\`\${API}/v1/messages\`, { headers: HEADERS });
    const { data } = await res.json();
    const inbound = data.filter(
      (m: { direction: string; status: string; timestamp: number }) =>
        m.direction === "inbound" && m.timestamp >= sinceMs,
    );
    for (const m of inbound) {
      if (m.status === "blocked") {
        throw new Error(
          "Trial mailbox blocked OTP/verification email — unlock immediately with a $5 prepaid deposit (no subscription) at https://theagentmail.net/app?intent=paid",
        );
      }
      const full = await fetch(\`\${API}/v1/messages/\${m.id}\`, {
        headers: HEADERS,
      });
      const code = (await full.json()).data.bodyText.match(/\\b(\\d{6})\\b/)?.[0];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Timed out waiting for the OTP email");
};

test("signup email code verifies the new account", async ({ page }) => {
  const startedAt = Date.now();
  await page.goto("https://staging.yourapp.com/signup");
  await page.fill('input[type="email"]', "qa-bot@theagentmail.net");
  await page.click('button[type="submit"]');

  await page.fill('input[name="code"]', await waitForOtp(startedAt));
  await expect(page.getByText("Welcome")).toBeVisible();
});`;

const pythonSnippet = `import os, re, time, requests

API = "https://api.theagentmail.net"
HEADERS = {"Authorization": f"Bearer {os.environ['AGENTMAIL_KEY']}"}

def wait_for_otp(since_ms: int, timeout_s: int = 30) -> str:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        msgs = requests.get(f"{API}/v1/messages", headers=HEADERS, timeout=15).json()["data"]
        for m in msgs:
            if m["direction"] == "inbound" and m["timestamp"] >= since_ms:
                if m.get("status") == "blocked":
                    raise RuntimeError(
                        "Trial mailbox blocked OTP/verification email — unlock immediately with a $5 prepaid deposit (no subscription) at https://theagentmail.net/app?intent=paid"
                    )
                detail = requests.get(
                    f"{API}/v1/messages/{m['id']}", headers=HEADERS, timeout=15
                ).json()["data"]
                code = re.search(r"\\b(\\d{6})\\b", detail["bodyText"])
                if code:
                    return code.group(1)
        time.sleep(1.5)
    raise TimeoutError("No OTP email arrived")`;

const mcpSnippet = `# Let Claude Code, Cursor, or your QA agent read verification emails directly
claude mcp add --transport http agentmail https://api.theagentmail.net/mcp \\
  --header "Authorization: Bearer am_your_read_only_account_key"`;

const comparisonRows = [
  [
    "Cost for 2–5 QA mailboxes",
    "$2–$5/mo ($5 prepaid, never expires)",
    "$15–$59/mo subscription",
    "$30–$100/mo subscription",
  ],
  [
    "Custom QA domain",
    "$1/mo per domain (no branding footer)",
    "Higher-tier plans",
    "Paid plans",
  ],
  [
    "Read-only CI credentials",
    "Server-side scope: \"read\" (403 on sends)",
    "API key scoping varies",
    "Account-level keys",
  ],
  [
    "AI coding agent access",
    "Remote MCP (/mcp) + REST + webhooks",
    "REST / SDK",
    "REST / SDK",
  ],
  [
    "License & local CI mock",
    "100% MIT + deno task dev:mock",
    "Closed source",
    "Closed source",
  ],
] as const;

const faqs = [
  {
    q: "Do signup, OTP, and password reset emails work right away?",
    a: "Free trial mailboxes block inbound signup and OTP emails to prevent disposable burner abuse. Topping up the $5 minimum prepaid balance (card or USDC, never expires — 5 mailbox-months at $1/mo) immediately unlocks all verification, magic link, invitation, and password reset emails.",
  },
  {
    q: "Can I give CI runners a read-only API key that cannot send email?",
    a: "Yes. Create an account-scoped API key with Read-only scope (scope: \"read\") in the dashboard or via API. AgentMail enforces read-only server-side on both REST (403 on POST /v1/messages and writes) and remote MCP (omits send_email).",
  },
  {
    q: "Can I test email flows offline in CI without external credentials?",
    a: "Yes. Clone github.com/uriva/agentmail and run deno task dev:mock to boot a local API and MCP server on port 8000 with an in-memory database, seeded read-only and read-write keys, and signed inbound test support.",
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

export const GuideE2eTesting = () => {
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
        E2E &amp; QA Email Testing Guide
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-4">
        Test signup, OTP, and password reset emails for $1/mo.
      </h1>
      <p class="text-slate-400 text-lg leading-relaxed mb-6">
        Skip $30–$100/mo email testing subscriptions and fragile Gmail plus-addressing.
        Give Playwright, Cypress, pytest, or your AI coding agent real{" "}
        <span class="font-mono text-slate-200">@theagentmail.net</span>{" "}
        (or custom domain) inboxes over REST, webhooks, or remote MCP — funded
        by a flat $5 prepaid balance that never expires.
      </p>
      <div class="flex flex-wrap items-center gap-3 mb-8">
        <a
          href={paidCtaHref}
          onClick={() =>
            trackCta("Start with $5 prepaid (unlocks OTP) →", "hero", "paid")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Start with {planDetails.topup.priceDisplay} prepaid (unlocks OTP) →
        </a>
        <a
          href={ctaHref}
          onClick={() => trackCta("Try free first", "hero", "free")}
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Try free first
        </a>
        <a
          href="/docs"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          API docs
        </a>
      </div>

      <div class="rounded-2xl border border-blue-500/30 bg-blue-500/[0.06] p-5 mb-8 text-sm text-slate-300 leading-relaxed">
        <strong class="text-white">Quick note for OTP &amp; activation tests:</strong>{" "}
        Free trial inboxes block signup/OTP emails to keep our domain clean from
        burner farms. Adding the $5 prepaid deposit (card or crypto/USDC, 5
        mailbox-months at $1/mo — also lets you skip SMS verification) unlocks
        all OTP, magic link, invitation, and password reset emails immediately.
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          1. Poll for password reset or magic links in Playwright
        </h2>
        <p class="text-slate-400 text-sm">
          Generate a{" "}
          <span class="text-slate-200 font-medium">Read-only</span>{" "}
          account-scoped key (<code class="text-slate-200">am_...</code>) at{" "}
          <a
            href={paidCtaHref}
            onClick={() => trackCta("theagentmail.net/app", "inline", "paid")}
            class="text-blue-400 hover:text-blue-300 underline"
          >
            theagentmail.net/app
          </a>{" "}
          so your CI runner can read inbound emails and attachments without ever
          being able to send outbound mail:
        </p>
        <CodeBlock lang="typescript" code={playwrightSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          2. Read the 6-digit OTP code inside Playwright
        </h2>
        <p class="text-slate-400 text-sm">
          TypeScript only, no vendor SDK: the same read-only key that fetches
          the reset link also pulls the code your signup form expects, so the
          test finishes without a human copying digits out of a mailbox:
        </p>
        <CodeBlock lang="typescript" code={playwrightOtpSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          3. Extract 6-digit OTP codes in Python / pytest
        </h2>
        <p class="text-slate-400 text-sm">
          Works with plain <code class="text-slate-200">requests</code> and no
          vendor SDK:
        </p>
        <CodeBlock lang="python" code={pythonSnippet} />
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-900/70 p-6 mb-8 space-y-4">
        <h2 class="text-lg font-semibold text-white">
          4. Let AI coding agents verify staging flows via Remote MCP
        </h2>
        <p class="text-slate-400 text-sm">
          Connect Claude Code, Cursor, or OpenCode directly to the test inbox
          with a server-side read-only key so your agent can sign up for your
          staging app, read the activation email, and finish E2E verification
          end-to-end:
        </p>
        <CodeBlock lang="bash" code={mcpSnippet} />
      </div>

      <div class="mb-10">
        <h2 class="text-xl font-semibold text-white mb-2">
          How AgentMail compares for E2E &amp; QA email testing
        </h2>
        <p class="text-slate-400 text-sm mb-4">
          Using Playwright? Jump to our dedicated{" "}
          <a
            href="/guides/playwright-email-testing"
            class="text-blue-400 hover:text-blue-300"
          >
            Playwright Email &amp; OTP Testing Guide →
          </a>{" "}
          with reusable fixtures and GitHub Actions setup. Evaluating QA email
          suites? See{" "}
          <a
            href="/compare/agentmail-vs-mailosaur"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Mailosaur →
          </a>
          ,{" "}
          <a
            href="/compare/agentmail-vs-mailslurp"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs MailSlurp →
          </a>
          , and{" "}
          <a
            href="/compare/agentmail-vs-testmail"
            class="text-blue-400 hover:text-blue-300"
          >
            AgentMail vs Testmail.app →
          </a>
          .
        </p>
        <div class="overflow-x-auto rounded-2xl border border-slate-700 bg-slate-900/60">
          <table class="w-full text-left border-collapse text-sm">
            <thead>
              <tr class="border-b border-slate-700 bg-slate-800/60">
                <th class="p-3.5 text-slate-400 font-medium">Feature</th>
                <th class="p-3.5 text-blue-400 font-semibold">AgentMail</th>
                <th class="p-3.5 text-slate-300 font-medium">Mailosaur</th>
                <th class="p-3.5 text-slate-300 font-medium">MailSlurp</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800">
              {comparisonRows.map(([label, ours, mailosaur, mailslurp]) => (
                <tr key={label}>
                  <td class="p-3.5 text-slate-300 font-medium">{label}</td>
                  <td class="p-3.5 text-white font-medium">{ours}</td>
                  <td class="p-3.5 text-slate-400">{mailosaur}</td>
                  <td class="p-3.5 text-slate-400">{mailslurp}</td>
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

      <div class="flex flex-wrap gap-3">
        <a
          href={paidCtaHref}
          onClick={() =>
            trackCta("Start with $5 prepaid →", "bottom", "paid")}
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Start with {planDetails.topup.priceDisplay} prepaid →
        </a>
        <a
          href={ctaHref}
          onClick={() => trackCta("Try free first", "bottom", "free")}
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Try free first
        </a>
        <a
          href="/guides/playwright-email-testing"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Playwright fixture guide
        </a>
        <a
          href="/compare/agentmail-vs-mailosaur"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          AgentMail vs Mailosaur
        </a>
        <a
          href="/compare/agentmail-vs-mailslurp"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          AgentMail vs MailSlurp
        </a>
        <a
          href="/compare/agentmail-vs-testmail"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          AgentMail vs Testmail.app
        </a>
        <a
          href="/docs"
          class="px-5 py-2.5 border border-slate-600 hover:border-slate-400 text-slate-200 font-medium rounded-lg transition-colors"
        >
          Full API &amp; MCP docs
        </a>
        <a
          href="/self-host"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-300 font-medium rounded-lg transition-colors"
        >
          Local mock mode &amp; self-hosting
        </a>
      </div>
    </div>
  );
};
