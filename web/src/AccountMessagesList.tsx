import { useEffect, useState } from "preact/hooks";
import { CodeBlock } from "./CodeBlock.tsx";
import { useInfiniteQuery } from "./db.ts";
import {
  buildTestEmailMailto,
  checkMessagesCurl,
  formatSelfTestEmailStatus,
  idleSelfTestEmailState,
  selfTestEmailButtonLabel,
} from "./onboardingUx.ts";
import type { SelfTestEmailState } from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";
import { buildEmailIframeSrcDoc, hasRemoteImages } from "./sanitizeHtml.ts";

export const BlockedVerificationBanner = ({
  onTopup,
  topupLoading,
}: {
  onTopup: () => void;
  topupLoading?: boolean;
}) => (
  <div class="p-3 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
    <span>
      <strong class="text-white">Verification / OTP email blocked:</strong>{" "}
      Keep this mailbox (releasing it won&apos;t reset the free trial), add a
      one-time $5.00 prepaid balance (card or USDC, never expires, no
      subscription), then click Resend in your app.
    </span>
    <button
      type="button"
      onClick={onTopup}
      disabled={topupLoading}
      class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white text-xs font-medium rounded-lg transition-colors flex-shrink-0"
    >
      {topupLoading ? "Opening Stripe..." : "Unlock OTP emails ($5.00) →"}
    </button>
  </div>
);

export const AccountMessagesList = ({
  accountId,
  accountAddress,
  orgId,
  isPaid,
  onTopup,
  topupLoading,
  onSendEmail,
  onSendSelfTest,
  selfTestState,
}: {
  accountId: string;
  accountAddress: string;
  orgId: string;
  isPaid?: boolean;
  onTopup?: () => void;
  topupLoading?: boolean;
  onSendEmail?: () => void;
  onSendSelfTest?: () => void;
  selfTestState?: SelfTestEmailState;
}) => {
  const [expandedMessageId, setExpandedMessageId] = useState<string | null>(
    null,
  );
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [remoteImagesAllowedIds, setRemoteImagesAllowedIds] = useState<
    ReadonlySet<string>
  >(() => new Set());

  const handleCopyAddress = async () => {
    getPosthog().then((posthog) => {
      if (!posthog) return;
      posthog.capture("inbox_address_copied", {
        org_id: orgId,
        mailbox_id: accountId,
        source: "empty_messages",
      });
    });
    try {
      await navigator.clipboard.writeText(accountAddress);
      setCopiedAddress(true);
      setTimeout(() => setCopiedAddress(false), 2000);
    } catch {
    }
  };

  const handleMailtoClick = () => {
    getPosthog().then((posthog) => {
      if (!posthog) return;
      posthog.capture("inbox_mailto_clicked", {
        org_id: orgId,
        mailbox_id: accountId,
        source: "empty_messages",
      });
    });
  };

  const { data, isLoading, error, loadNextPage, canLoadNextPage, retry } =
    useInfiniteQuery({
      messages: {
        $: {
          where: { "account.id": accountId },
          limit: 20,
          order: { timestamp: "desc" },
          fields: [
            "from",
            "to",
            "cc",
            "bcc",
            "subject",
            "bodyText",
            "bodyHtml",
            "direction",
            "status",
            "timestamp",
          ],
        },
      },
    });

  const showsEmptyGuidance = !error && !(isLoading && !data) &&
    (data?.messages || []).length === 0;
  useEffect(() => {
    if (showsEmptyGuidance) {
      getPosthog().then((posthog) => {
        if (!posthog) return;
        posthog.capture("empty_messages_guidance_shown", {
          org_id: orgId,
          mailbox_id: accountId,
        });
      });
    }
  }, [showsEmptyGuidance]);

  if (isLoading && !data) {
    return (
      <div class="mt-2 p-4 bg-slate-900/50 border border-slate-700 rounded-lg text-slate-500 text-center text-sm">
        Loading messages...
      </div>
    );
  }

  if (error) {
    return (
      <div class="mt-2 p-4 bg-slate-900/50 border border-slate-700 rounded-lg text-red-400 text-center text-sm flex items-center justify-center gap-3">
        <span>Error loading messages.</span>
        <button
          type="button"
          onClick={retry}
          class="text-xs px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-600 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  const messages = data?.messages || [];
  const hasBlockedMessage = messages.some((m) => m.status === "blocked");
  const effectiveSelfTestState = selfTestState ?? idleSelfTestEmailState;
  const selfTestStatusMessage = formatSelfTestEmailStatus(
    effectiveSelfTestState,
  );
  const isSendingSelfTest = effectiveSelfTestState.status === "sending";

  return (
    <div class="mt-2 p-4 bg-slate-900/50 border border-slate-700 rounded-lg space-y-2">
      <div class="text-xs text-slate-400 font-medium uppercase tracking-wider flex justify-between">
        <span>Messages</span>
        {expandedMessageId && (
          <button
            type="button"
            onClick={() => setExpandedMessageId(null)}
            class="text-blue-400 hover:text-blue-300 lowercase"
          >
            collapse all
          </button>
        )}
      </div>
      {!isPaid && hasBlockedMessage && onTopup && (
        <BlockedVerificationBanner
          onTopup={onTopup}
          topupLoading={topupLoading}
        />
      )}
      {messages.length === 0
        ? (
          <div class="py-4 space-y-3">
            <p class="text-slate-400 text-sm text-center">
              No messages yet. Click Send test email here to test delivery right
              away, or send a normal email to this address — keep Messages open
              to watch it arrive.
            </p>
            <div class="flex items-center justify-center gap-2 flex-wrap">
              <code class="bg-slate-950/60 text-slate-300 px-3 py-2 rounded font-mono text-xs break-all">
                {accountAddress}
              </code>
              {onSendSelfTest && (
                <button
                  type="button"
                  onClick={onSendSelfTest}
                  disabled={isSendingSelfTest}
                  class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-white text-xs font-medium rounded transition-colors flex-shrink-0"
                >
                  {selfTestEmailButtonLabel(effectiveSelfTestState.status)}
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyAddress}
                class="px-2.5 py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-xs rounded transition-colors flex-shrink-0"
              >
                {copiedAddress ? "Copied" : "Copy address"}
              </button>
              <a
                href={buildTestEmailMailto(accountAddress)}
                onClick={handleMailtoClick}
                class="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs rounded transition-colors flex-shrink-0"
              >
                Open in mail app
              </a>
              {onSendEmail && (
                <button
                  type="button"
                  onClick={onSendEmail}
                  class="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs rounded transition-colors flex-shrink-0"
                >
                  Send from this inbox
                </button>
              )}
            </div>
            {selfTestStatusMessage && (
              <p
                class={`text-xs text-center ${
                  effectiveSelfTestState.status === "error"
                    ? "text-red-400"
                    : "text-emerald-300"
                }`}
              >
                {selfTestStatusMessage}
              </p>
            )}
            <div class="max-w-xl mx-auto pt-1 space-y-1.5">
              <div class="text-xs text-slate-500">
                Or run Copy test curl in API Key above, or poll your inbox via
                API:
              </div>
              <CodeBlock
                code={checkMessagesCurl}
                lang="bash"
                className="text-left"
              />
            </div>
          </div>
        )
        : (
          <>
            {messages.map((msg) => {
              const isExpanded = expandedMessageId === msg.id;
              const isSpam = msg.status === "spam";
              const isBlocked = msg.status === "blocked";
              const toList = Array.isArray(msg.to)
                ? msg.to.filter(
                  (addr): addr is string =>
                    typeof addr === "string" && addr.length > 0,
                )
                : typeof msg.to === "string" && msg.to.length > 0
                ? [msg.to]
                : [];
              const toDisplay = toList.join(", ") || "(unknown recipient)";
              const ccList = Array.isArray(msg.cc) ? msg.cc : [];
              const bccList = Array.isArray(msg.bcc) ? msg.bcc : [];
              return (
                <div
                  key={msg.id}
                  class="bg-slate-900 rounded-lg border border-slate-700"
                >
                  <div
                    onClick={() => {
                      const isOpening = !isExpanded;
                      setExpandedMessageId(isOpening ? msg.id : null);
                      if (isOpening && isBlocked) {
                        getPosthog().then((posthog) => {
                          if (!posthog) return;
                          posthog.capture("blocked_email_opened", {
                            org_id: orgId,
                            mailbox_id: accountId,
                          });
                        });
                      }
                    }}
                    class={`flex items-center gap-3 p-3 cursor-pointer hover:bg-slate-800/50 transition-colors ${
                      isExpanded ? "border-b border-slate-700" : ""
                    }`}
                  >
                    <span
                      class={`text-xs px-2 py-0.5 rounded font-medium ${
                        msg.direction === "inbound"
                          ? "bg-blue-900/50 text-blue-300"
                          : "bg-emerald-900/50 text-emerald-300"
                      }`}
                    >
                      {msg.direction === "inbound" ? "IN" : "OUT"}
                    </span>
                    <div class="flex-1 min-w-0">
                      <div class="text-sm text-white truncate">
                        {msg.subject || "(no subject)"}
                      </div>
                      <div class="text-xs text-slate-400 truncate">
                        {msg.direction === "inbound"
                          ? `From: ${msg.from}`
                          : `To: ${toDisplay}`}
                      </div>
                    </div>
                    <div class="text-right flex-shrink-0">
                      <span
                        class={`text-xs ${
                          msg.status === "sent" || msg.status === "delivered"
                            ? "text-green-400"
                            : isBlocked
                            ? "text-amber-400"
                            : msg.status === "failed" || isSpam
                            ? "text-red-400"
                            : "text-slate-400"
                        }`}
                      >
                        {msg.status}
                      </span>
                      <div class="text-xs text-slate-500 mt-0.5">
                        {new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    </div>
                  </div>
                  {isExpanded && (
                    <div class="p-3 space-y-3 text-sm">
                      <div class="space-y-1 text-slate-300">
                        <div class="flex gap-2">
                          <span class="text-slate-500 w-12 flex-shrink-0">
                            From
                          </span>
                          <span class="text-white">{msg.from}</span>
                        </div>
                        <div class="flex gap-2">
                          <span class="text-slate-500 w-12 flex-shrink-0">
                            To
                          </span>
                          <span class="text-white">{toDisplay}</span>
                        </div>
                        {ccList.length > 0 && (
                          <div class="flex gap-2">
                            <span class="text-slate-500 w-12 flex-shrink-0">
                              CC
                            </span>
                            <span class="text-white">{ccList.join(", ")}</span>
                          </div>
                        )}
                        {bccList.length > 0 && (
                          <div class="flex gap-2">
                            <span class="text-slate-500 w-12 flex-shrink-0">
                              BCC
                            </span>
                            <span class="text-white">{bccList.join(", ")}</span>
                          </div>
                        )}
                        <div class="flex gap-2">
                          <span class="text-slate-500 w-12 flex-shrink-0">
                            Date
                          </span>
                          <span class="text-white">
                            {new Date(msg.timestamp).toLocaleString()}
                          </span>
                        </div>
                      </div>
                      <div class="border-t border-slate-700 pt-3">
                        {isBlocked
                          ? (
                            <div class="p-3 rounded-lg bg-amber-950/40 border border-amber-500/30 text-amber-200 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <span>
                                {msg.bodyText ||
                                  "Verification, OTP, and account activation emails are blocked on free trial mailboxes. Keep this mailbox and add a one-time $5.00 prepaid balance (card or USDC, never expires, no subscription) to unlock them."}
                              </span>
                              {!isPaid && onTopup && (
                                <button
                                  type="button"
                                  onClick={onTopup}
                                  disabled={topupLoading}
                                  class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white text-xs font-medium rounded-lg transition-colors flex-shrink-0"
                                >
                                  {topupLoading
                                    ? "Opening Stripe..."
                                    : "Unlock OTP emails ($5.00) →"}
                                </button>
                              )}
                            </div>
                          )
                          : isSpam
                          ? (
                            <pre class="text-slate-300 whitespace-pre-wrap font-sans break-words">
                          {msg.bodyText ||
                            "[Flagged as spam — HTML rendering disabled]"}
                            </pre>
                          )
                          : msg.bodyHtml
                          ? (
                            <div class="space-y-2">
                              {!remoteImagesAllowedIds.has(msg.id) &&
                                hasRemoteImages(msg.bodyHtml) && (
                                <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-800/70 border border-slate-700 text-xs text-slate-300">
                                  <span>
                                    Remote images are blocked to protect your
                                    privacy.
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRemoteImagesAllowedIds((prev) =>
                                        new Set([...prev, msg.id])
                                      )}
                                    class="px-2 py-0.5 bg-slate-700 hover:bg-slate-600 text-white rounded transition-colors flex-shrink-0"
                                  >
                                    Load remote images
                                  </button>
                                </div>
                              )}
                              <iframe
                                title="Email message content"
                                sandbox="allow-popups allow-popups-to-escape-sandbox"
                                referrerPolicy="no-referrer"
                                srcDoc={buildEmailIframeSrcDoc(msg.bodyHtml, {
                                  allowRemoteImages: remoteImagesAllowedIds.has(
                                    msg.id,
                                  ),
                                })}
                                class="w-full min-h-[220px] rounded border border-slate-800 bg-slate-950/50"
                              />
                            </div>
                          )
                          : msg.bodyText
                          ? (
                            <pre class="text-slate-200 whitespace-pre-wrap font-sans break-words">
                          {msg.bodyText}
                            </pre>
                          )
                          : <div class="text-slate-500 italic">No content</div>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {canLoadNextPage && (
              <div class="flex justify-center pt-4 pb-2">
                <button
                  type="button"
                  onClick={loadNextPage}
                  class="text-sm px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors border border-slate-700 hover:border-slate-600 shadow-sm"
                >
                  Load older messages
                </button>
              </div>
            )}
          </>
        )}
    </div>
  );
};
