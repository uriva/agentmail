import prerenderIso from "preact-iso/prerender";
import { locationStub } from "preact-iso/prerender";
import { App_ } from "./main.tsx";

type RouteMeta = {
  readonly title: string;
  readonly description: string;
};

const defaultMeta: RouteMeta = {
  title: "AgentMail — $1/mo Open-Source Email API & MCP for AI Agents",
  description:
    "Open-source (MIT) email API & remote MCP for AI agents and QA tests. Real @theagentmail.net or custom-domain inboxes, free for 30 days, then $1/mo.",
};

const noIndexRoutes = new Set([
  "/404",
  "/login",
  "/signup",
  "/sign-up",
  "/register",
  "/auth/signup",
  "/app",
]);

const loginMeta: RouteMeta = {
  title: "Sign in — AgentMail",
  description:
    "Sign in to your AgentMail account to manage AI agent mailboxes, API keys, webhooks, and custom domains.",
};

const routeMeta: Record<string, RouteMeta> = {
  "/": defaultMeta,
  "/docs": {
    title: "AgentMail API & Remote MCP Docs — theagentmail.net",
    description:
      "AgentMail REST API, hosted Remote MCP, HMAC webhooks, and read-only keys quickstart. Start with a free 30-day inbox (no card), then $1/mo flat (MIT).",
  },
  "/pricing": {
    title: "AgentMail Pricing: Free 30-Day Inbox (No Card) & $1/mo Flat",
    description:
      "Free 30-day inbox (no card), then $1/mo per inbox & custom domain. Skip $20–$200/mo subscriptions—prepaid balance never expires. 100% MIT open source.",
  },
  "/compare": {
    title:
      "AgentMail Alternatives: vs agentmail.to, Mailosaur, MailSlurp & Resend",
    description:
      "Compare open-source AgentMail (theagentmail.net, $1/mo prepaid, MIT) vs agentmail.to, Mailosaur, MailSlurp & Resend ($20–$100+/mo alternatives).",
  },
  "/compare/agentmail-vs-resend": {
    title: "AgentMail vs Resend vs Nylas — 10 / 100 / 1,000 Inbox Pricing",
    description:
      "AgentMail runs on Resend for delivery while adding turnkey per-agent mailboxes, Remote MCP, read-only keys, and flat $1/mo pricing ($1,000/mo at 1,000 inboxes).",
  },
  "/compare/agentmail-vs-mailosaur": {
    title: "AgentMail vs Mailosaur & MailSlurp — $1/mo E2E Email Testing",
    description:
      "Compare AgentMail ($1/mo prepaid, MIT open source, Remote MCP) vs Mailosaur and MailSlurp for Playwright, Cypress, and CI OTP email testing.",
  },
  "/compare/agentmail-vs-mailslurp": {
    title: "AgentMail vs MailSlurp — $1/mo E2E & CI Email Testing (MIT)",
    description:
      "Compare AgentMail ($1/mo prepaid, MIT open source, Remote MCP, local mock) vs MailSlurp for Playwright, pytest, and CI OTP email testing.",
  },
  "/compare/agentmail-vs-testmail": {
    title: "AgentMail vs Testmail.app — $1/mo Two-Way Email API & MCP",
    description:
      "Compare AgentMail ($1/mo prepaid, send + receive, REST, webhooks, Remote MCP, MIT) vs Testmail.app ($9–$39/mo receive-only GraphQL QA inboxes).",
  },
  "/compare/agentmail-vs-agentmail-to": {
    title: "theagentmail.net vs agentmail.to — Open-Source Agent Email",
    description:
      "Fair comparison of open-source AgentMail ($1/mo flat, MIT, zero-footer custom domains, read-only MCP keys) vs agentmail.to ($0–$200/mo tiers).",
  },
  "/guides/custom-domains": {
    title: "Custom Domains Guide ($1/mo, Zero Footer) — AgentMail",
    description:
      "Connect up to 5 custom domains per org for $1/mo each from your $5 prepaid balance. Automatic Resend DKIM/SPF/MX verification and API/MCP reference.",
  },
  "/guides/mcp": {
    title: "Remote MCP Server for AI Agent Email — AgentMail",
    description:
      "Connect Claude Code, Cursor, Hermes Agent, OpenClaw, or OpenCode to a dedicated @theagentmail.net inbox via Streamable HTTP MCP.",
  },
  "/guides/hermes-openclaw": {
    title: "Give Hermes Agent or OpenClaw an Email Inbox — AgentMail",
    description:
      "Connect Hermes Agent or OpenClaw to an isolated @theagentmail.net mailbox via remote MCP, AgentSkill, or native plugin.",
  },
  "/guides/python": {
    title: "Python Email API for LangGraph & AI Agents — AgentMail",
    description:
      "Send, read, thread replies, and handle HMAC-signed webhooks in Python using plain requests, LangGraph tools, or FastAPI. MIT open source, $1/mo.",
  },
  "/guides/e2e-email-testing": {
    title: "E2E & QA Email Testing API (OTPs, Magic Links) — AgentMail",
    description:
      "Test signup, OTP, magic link, and password reset emails in Playwright, pytest, or AI agents for $1/mo. MIT open source with read-only API/MCP keys.",
  },
  "/guides/playwright-email-testing": {
    title: "Playwright Email, OTP & Magic Link Testing ($1/mo) — AgentMail",
    description:
      "Test signup OTPs, magic links, and password resets in Playwright for $1/mo prepaid. Copy-paste TypeScript fixture, GitHub Actions CI, and Mailosaur comparison.",
  },
  "/guides/gmail-alternative-for-ai-agents": {
    title: "Gmail Alternative for AI Agents (No OAuth or Bans) — AgentMail",
    description:
      "Avoid Gmail OAuth walls, 2FA locks, and suspended AI agent accounts. Dedicated @theagentmail.net or custom-domain inboxes via REST, webhooks, and MCP ($1/mo).",
  },
  "/self-host": {
    title: "Self-Host Open-Source Email for AI Agents — AgentMail (MIT)",
    description:
      "Deploy AgentMail on your own Cloudflare Workers account with InstantDB and Resend. 100% MIT licensed.",
  },
  "/blog/shared-email-domain-for-ai-agents": {
    title:
      "What actually happens when you run a shared email domain for AI agents",
    description:
      "Phishing blasts, burner OTP farms, prompt-injected webhook exfiltration, and the Cloudflare Durable Object + AI spam guard stack we use to stop them.",
  },
  "/privacy": {
    title: "Privacy Policy — AgentMail",
    description: "Privacy policy for AgentMail (theagentmail.net).",
  },
  "/terms": {
    title: "Terms of Service — AgentMail",
    description: "Terms of service for AgentMail (theagentmail.net).",
  },
  "/login": loginMeta,
  "/signup": loginMeta,
  "/sign-up": loginMeta,
  "/register": loginMeta,
  "/auth/signup": loginMeta,
  "/app": {
    title: "Dashboard — AgentMail",
    description:
      "Manage AgentMail mailboxes, messages, API keys, webhooks, and custom domains.",
  },
  "/404": {
    title: "Page Not Found — AgentMail",
    description: "The page you requested could not be found on AgentMail.",
  },
};

export const prerender = async ({ url }: { url: string }) => {
  locationStub(url);
  const res = await prerenderIso(<App_ />);
  const meta = routeMeta[url] ?? defaultMeta;
  const isNoIndex = noIndexRoutes.has(url);
  const canonicalUrl = url === "/"
    ? "https://theagentmail.net/"
    : `https://theagentmail.net${url}`;
  return {
    ...res,
    head: {
      title: meta.title,
      elements: new Set([
        {
          type: "meta",
          props: {
            name: "robots",
            content: isNoIndex ? "noindex, follow" : "index, follow",
          },
        },
        {
          type: "meta",
          props: { name: "description", content: meta.description },
        },
        { type: "meta", props: { property: "og:title", content: meta.title } },
        {
          type: "meta",
          props: { property: "og:description", content: meta.description },
        },
        { type: "meta", props: { name: "twitter:title", content: meta.title } },
        {
          type: "meta",
          props: { name: "twitter:description", content: meta.description },
        },
        ...(isNoIndex ? [] : [
          {
            type: "meta",
            props: { property: "og:url", content: canonicalUrl },
          },
          { type: "link", props: { rel: "canonical", href: canonicalUrl } },
        ]),
      ]),
    },
  };
};
