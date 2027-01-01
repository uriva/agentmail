import { useState } from "preact/hooks";
import {
  apiBaseUrl,
  buildApiKeyCurl,
  buildSelfTestEmailPayload,
  testEmailBody,
  testEmailSubject,
} from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";

export type ConnectInboxTab =
  | "claude_mcp"
  | "cursor_mcp"
  | "playwright_otp"
  | "python"
  | "curl";

export type ConnectInboxTabMeta = {
  readonly id: ConnectInboxTab;
  readonly label: string;
};

export const connectInboxTabs: readonly ConnectInboxTabMeta[] = [
  { id: "claude_mcp", label: "Claude Code MCP" },
  { id: "cursor_mcp", label: "Cursor / JSON MCP" },
  { id: "playwright_otp", label: "Playwright OTP" },
  { id: "python", label: "Python" },
  { id: "curl", label: "curl" },
];

const fallbackApiKeyVar = "$AGENTMAIL_API_KEY";
const mcpUrl = `${apiBaseUrl}/mcp`;

const escapeDoubleQuoted = (value: string): string =>
  value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("$", "\\$")
    .replaceAll("`", "\\`");

const shellSingleQuote = (value: string): string =>
  `'${value.replaceAll("'", "'\\''")}'`;

const normalizeLiveKey = (apiKey?: string | null): string | null => {
  const trimmed = (apiKey ?? "").trim();
  return trimmed ? trimmed : null;
};

type SnippetInput = {
  readonly address: string;
  readonly apiKey: string | null;
};

const buildClaudeMcpSnippet = ({ apiKey }: SnippetInput): string => {
  const token = apiKey ? escapeDoubleQuoted(apiKey) : fallbackApiKeyVar;
  return `claude mcp add --transport http agentmail ${mcpUrl} \\\n  --header "Authorization: Bearer ${token}"`;
};

const buildCursorMcpSnippet = ({ apiKey }: SnippetInput): string =>
  JSON.stringify(
    {
      mcpServers: {
        agentmail: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${apiKey ?? fallbackApiKeyVar}`,
          },
        },
      },
    },
    null,
    2,
  );

const buildPlaywrightOtpSnippet = (
  { address, apiKey }: SnippetInput,
): string => {
  const inboxLiteral = JSON.stringify(address.trim());
  const authHeader = apiKey
    ? JSON.stringify(`Bearer ${apiKey}`)
    : '`Bearer ${process.env.AGENTMAIL_API_KEY ?? "$AGENTMAIL_API_KEY"}`';
  return [
    `const INBOX = ${inboxLiteral};`,
    `const API = ${JSON.stringify(apiBaseUrl)};`,
    `const HEADERS = { Authorization: ${authHeader} };`,
    "",
    "const waitForOtp = async (sinceMs: number): Promise<string> => {",
    "  const deadline = Date.now() + 30_000;",
    "  while (Date.now() < deadline) {",
    "    const res = await fetch(`${API}/v1/messages`, { headers: HEADERS });",
    "    const { data } = await res.json();",
    "    const inbound = data.filter((m: { direction: string; status: string; timestamp: number }) =>",
    '      m.direction === "inbound" && m.timestamp >= sinceMs',
    "    );",
    "    for (const m of inbound) {",
    '      if (m.status === "blocked") {',
    '        throw new Error("Trial mailbox blocked OTP/verification email — unlock immediately with a $5 prepaid deposit (no subscription) at https://theagentmail.net/app?intent=paid");',
    "      }",
    "      const full = await fetch(`${API}/v1/messages/${m.id}`, { headers: HEADERS });",
    "      const code = (await full.json()).data.bodyText?.match(/\\b(\\d{6})\\b/)?.[1];",
    "      if (code) return code;",
    "    }",
    "    await new Promise((r) => setTimeout(r, 1500));",
    "  }",
    "  throw new Error(`Timed out waiting for OTP at ${INBOX}`);",
    "};",
  ].join("\n");
};

const buildPythonSnippet = ({ address, apiKey }: SnippetInput): string => {
  const headersLine = apiKey
    ? `HEADERS = {"Authorization": ${JSON.stringify(`Bearer ${apiKey}`)}}`
    : `HEADERS = {"Authorization": f"Bearer {os.environ.get('AGENTMAIL_API_KEY', '${fallbackApiKeyVar}')}"}`;
  return [
    "import os, requests",
    "",
    `API = ${JSON.stringify(apiBaseUrl)}`,
    headersLine,
    "",
    "# Send a test email to this inbox",
    "requests.post(",
    '    f"{API}/v1/messages",',
    "    headers=HEADERS,",
    "    json={",
    `        "to": [${JSON.stringify(address.trim())}],`,
    `        "subject": ${JSON.stringify(testEmailSubject)},`,
    `        "text": ${JSON.stringify(testEmailBody)},`,
    "    },",
    "    timeout=15,",
    ").raise_for_status()",
    "",
    "# List recent messages (newest first)",
    'messages = requests.get(f"{API}/v1/messages", headers=HEADERS, timeout=15).json()["data"]',
    'print(messages[0]["subject"], messages[0]["from"])',
  ].join("\n");
};

const buildCurlSendSnippet = ({ address, apiKey }: SnippetInput): string =>
  apiKey
    ? buildApiKeyCurl({ apiKey, address, scope: "read_write" })
    : `curl -X POST ${apiBaseUrl}/v1/messages -H "Authorization: Bearer ${fallbackApiKeyVar}" -H 'Content-Type: application/json' -d ${
      shellSingleQuote(JSON.stringify(buildSelfTestEmailPayload(address)))
    }`;

const snippetBuilders: Record<
  ConnectInboxTab,
  (input: SnippetInput) => string
> = {
  claude_mcp: buildClaudeMcpSnippet,
  cursor_mcp: buildCursorMcpSnippet,
  playwright_otp: buildPlaywrightOtpSnippet,
  python: buildPythonSnippet,
  curl: buildCurlSendSnippet,
};

export const buildConnectSnippet = ({
  tab,
  address,
  apiKey,
}: {
  readonly tab: ConnectInboxTab;
  readonly address: string;
  readonly apiKey?: string | null;
}): string =>
  snippetBuilders[tab]({
    address,
    apiKey: normalizeLiveKey(apiKey),
  });

const captureSnippetCopied = ({
  orgId,
  accountId,
  tab,
  hasLiveKey,
}: {
  readonly orgId: string;
  readonly accountId: string;
  readonly tab: ConnectInboxTab;
  readonly hasLiveKey: boolean;
}) => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("quickstart_snippet_copied", {
      org_id: orgId,
      mailbox_id: accountId,
      tab,
      has_live_key: hasLiveKey,
    });
  });
};

export const ConnectInboxPanel = ({
  accountId,
  address,
  orgId,
  liveApiKey,
  defaultExpanded,
  isPaid,
  isAdmin,
  onTopup,
  topupLoading,
}: {
  readonly accountId: string;
  readonly address: string;
  readonly orgId: string;
  readonly liveApiKey?: string | null;
  readonly defaultExpanded: boolean;
  readonly isPaid?: boolean;
  readonly isAdmin?: boolean;
  readonly onTopup?: () => void;
  readonly topupLoading?: boolean;
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [activeTab, setActiveTab] = useState<ConnectInboxTab>("claude_mcp");
  const [copiedTab, setCopiedTab] = useState<ConnectInboxTab | null>(null);

  const normalizedKey = normalizeLiveKey(liveApiKey);
  const hasLiveKey = Boolean(normalizedKey);
  const snippet = buildConnectSnippet({
    tab: activeTab,
    address,
    apiKey: normalizedKey,
  });

  const handleCopy = () => {
    captureSnippetCopied({
      orgId,
      accountId,
      tab: activeTab,
      hasLiveKey,
    });
    navigator.clipboard
      ?.writeText(snippet)
      .then(() => {
        setCopiedTab(activeTab);
        setTimeout(() => setCopiedTab(null), 2000);
      })
      .catch(() => {});
  };

  return (
    <div class="mt-3 pt-3 border-t border-slate-800">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        class="w-full flex items-center justify-between gap-2 text-left text-xs text-slate-300 hover:text-white transition-colors"
      >
        <span class="flex items-center gap-2 flex-wrap">
          <span class="font-medium text-blue-300">
            Quickstart / Connect this inbox
          </span>
          {hasLiveKey && (
            <span class="px-1.5 py-0.5 text-[10px] font-medium bg-emerald-950/70 text-emerald-300 border border-emerald-700/60 rounded">
              Live key filled
            </span>
          )}
          {!expanded && (
            <span class="text-slate-500 hidden sm:inline">
              Claude Code · Cursor · Playwright · Python · curl
            </span>
          )}
        </span>
        <span class="text-slate-400 font-mono text-[11px] flex-shrink-0">
          {expanded ? "Hide ▲" : "Show ▼"}
        </span>
      </button>

      {expanded && (
        <div class="mt-3 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1 flex-wrap" role="tablist">
              {connectInboxTabs.map((tab) => {
                const isActive = tab.id === activeTab;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    class={`text-xs px-2.5 py-1 rounded-md border transition-colors ${
                      isActive
                        ? "bg-blue-600/20 border-blue-500/70 text-blue-200 font-medium"
                        : "bg-slate-950/50 border-slate-700/80 text-slate-400 hover:text-slate-200 hover:border-slate-600"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={handleCopy}
              class="text-xs px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-md transition-colors flex-shrink-0"
            >
              {copiedTab === activeTab ? "Copied!" : "Copy"}
            </button>
          </div>

          <pre class="bg-slate-950 border border-slate-800 rounded-lg p-3 overflow-x-auto text-xs font-mono text-slate-200 leading-relaxed select-all">
            <code>{snippet}</code>
          </pre>

          {activeTab === "playwright_otp" && (
            <div class="flex items-center justify-between gap-2 flex-wrap text-xs text-amber-200/90 bg-amber-950/30 border border-amber-700/40 rounded-md px-3 py-1.5">
              <span>
                Receiving OTP/verification codes unlocks immediately with the $5
                prepaid deposit.
              </span>
              {!isPaid && !isAdmin && onTopup && (
                <button
                  type="button"
                  onClick={onTopup}
                  disabled={topupLoading}
                  class="text-xs px-2 py-0.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white font-medium rounded transition-colors flex-shrink-0"
                >
                  {topupLoading ? "Opening..." : "Add $5.00 →"}
                </button>
              )}
            </div>
          )}

          {!hasLiveKey && (
            <p class="text-[11px] text-slate-400">
              Export <code class="text-slate-300">AGENTMAIL_API_KEY</code>{" "}
              using an API key for <code class="text-slate-300">{address}</code>
              {" "}
              (or click <span class="text-slate-200 font-medium">API Key</span>
              {" "}
              above to mint one).
            </p>
          )}
        </div>
      )}
    </div>
  );
};
