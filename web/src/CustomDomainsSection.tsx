import { useState } from "preact/hooks";
import { useQuery } from "./db.ts";

// @ts-ignore: Vite injects import.meta.env at build time
const API_BASE: string = import.meta.env?.VITE_API_BASE_URL ?? "";

type DomainDnsRecord = {
  readonly record?: string;
  readonly name?: string;
  readonly type?: string;
  readonly value?: string;
  readonly ttl?: string;
  readonly status?: string;
  readonly priority?: number;
};

type DomainRow = {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly records?: readonly DomainDnsRecord[];
  readonly createdAt: number;
  readonly verifiedAt?: number;
  readonly expiresAt?: number;
  readonly isFrozen?: boolean;
};

const formatRenewDate = (ts: number): string =>
  new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });

const apiHeaders = (userToken: string, orgId: string) => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${userToken}`,
  "X-Org-Id": orgId,
});

const statusBadgeClass = (status: string): string =>
  status === "verified"
    ? "bg-emerald-900/40 text-emerald-300 border-emerald-700"
    : status === "failed" || status === "partially_failed"
    ? "bg-red-900/40 text-red-300 border-red-700"
    : "bg-amber-900/40 text-amber-300 border-amber-700";

const formatStatusLabel = (status: string): string =>
  status === "verified"
    ? "Verified"
    : status === "not_started"
    ? "DNS records required"
    : status === "partially_verified"
    ? "Partially verified"
    : status === "partially_failed"
    ? "Partially failed"
    : status === "pending"
    ? "Pending DNS"
    : status === "failed"
    ? "Verification failed"
    : status;

const CopyButton = ({
  text,
  copiedKey,
  itemKey,
  onCopy,
}: {
  text: string;
  copiedKey: string | null;
  itemKey: string;
  onCopy: (key: string, value: string) => void;
}) => (
  <button
    type="button"
    onClick={() => onCopy(itemKey, text)}
    class="text-[11px] px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded border border-slate-600 transition-colors flex-shrink-0"
  >
    {copiedKey === itemKey ? "Copied" : "Copy"}
  </button>
);

export const CustomDomainsSection = ({
  orgId,
  userToken,
  isAdmin,
  onTopup,
  topupLoading,
  topupError,
  onDismissTopupError,
  onCreateMailbox,
}: {
  orgId: string;
  userToken: string;
  isAdmin?: boolean;
  onTopup?: () => void;
  topupLoading?: boolean;
  topupError?: string | null;
  onDismissTopupError?: () => void;
  onCreateMailbox: (domainName: string) => void;
}) => {
  const { isLoading, error, data } = useQuery({
    domains: {
      $: { where: { "organization.id": orgId } },
    },
    accounts: {
      $: { where: { "organization.id": orgId } },
    },
  });

  const [newDomain, setNewDomain] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<
    Record<string, { readonly kind: "ok" | "err"; readonly text: string }>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expandedRecords, setExpandedRecords] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleAdd = async () => {
    const name = newDomain.trim();
    if (!name) return;
    setAdding(true);
    setAddError(null);
    try {
      const res = await fetch(`${API_BASE}/v1/domains`, {
        method: "POST",
        headers: apiHeaders(userToken, orgId),
        body: JSON.stringify({ name }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to add custom domain");
      }
      setNewDomain("");
      if (json.data?.id) {
        setExpandedRecords((prev) => ({ ...prev, [json.data.id]: true }));
      }
    } catch (e: unknown) {
      setAddError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      setAdding(false);
    }
  };

  const handleVerify = async (domainId: string) => {
    setVerifyingId(domainId);
    setActionMessage((prev) => {
      const next = { ...prev };
      delete next[domainId];
      return next;
    });
    try {
      const res = await fetch(`${API_BASE}/v1/domains/${domainId}/verify`, {
        method: "POST",
        headers: apiHeaders(userToken, orgId),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Verification check failed");
      }
      const status = json.data?.status ?? "pending";
      setActionMessage((prev) => ({
        ...prev,
        [domainId]: status === "verified"
          ? {
            kind: "ok",
            text: "Domain verified! You can now create mailboxes on this domain.",
          }
          : {
            kind: "ok",
            text:
              `Verification triggered (status: ${formatStatusLabel(status)}). DNS propagation can take a few minutes — click Verify DNS again once records propagate.`,
          },
      }));
    } catch (e: unknown) {
      setActionMessage((prev) => ({
        ...prev,
        [domainId]: {
          kind: "err",
          text: e instanceof Error ? e.message : "Verification error",
        },
      }));
    } finally {
      setVerifyingId(null);
    }
  };

  const handleDelete = async (domainId: string) => {
    setDeletingId(domainId);
    setActionMessage((prev) => {
      const next = { ...prev };
      delete next[domainId];
      return next;
    });
    try {
      const res = await fetch(`${API_BASE}/v1/domains/${domainId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userToken}`, "X-Org-Id": orgId },
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to delete domain");
      }
      setConfirmDeleteId(null);
    } catch (e: unknown) {
      setActionMessage((prev) => ({
        ...prev,
        [domainId]: {
          kind: "err",
          text: e instanceof Error ? e.message : "Delete failed",
        },
      }));
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  if (isLoading) return <div class="text-slate-400">Loading custom domains...</div>;
  if (error) return <div class="text-red-400">Error loading domains: {error.message}</div>;

  const domains = [...((data?.domains ?? []) as readonly DomainRow[])].toSorted(
    (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
  );
  const domainsWithMailbox = new Set(
    (data?.accounts ?? []).map((account: { address: string }) =>
      account.address.split("@").pop()?.toLowerCase()
    ),
  );

  return (
    <div class="bg-slate-800 rounded-xl border border-slate-700 p-6">
      <div class="flex items-center justify-between gap-2 mb-4 flex-wrap">
        <h2 class="text-sm font-medium text-slate-400 uppercase tracking-wider">
          Custom Domains ({domains.length})
        </h2>
        <span class="text-xs text-slate-400">
          $1/mo per domain &middot; from prepaid balance &middot; up to 5 domains
        </span>
      </div>

      <div class="flex gap-2 mb-2">
        <input
          type="text"
          value={newDomain}
          onInput={(e: Event) =>
            setNewDomain((e.target as HTMLInputElement).value)}
          onKeyDown={(e: KeyboardEvent) => {
            if (e.key === "Enter" && newDomain.trim() && !adding) handleAdd();
          }}
          placeholder="agents.yourdomain.com (or yourdomain.com)"
          class="flex-1 bg-slate-900 border border-slate-700 text-white text-sm rounded-lg px-3 py-2 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={adding || !newDomain.trim()}
          class="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white text-sm font-medium rounded-lg transition-colors flex-shrink-0"
        >
          {adding ? "Adding..." : "Add Domain"}
        </button>
      </div>
      <p class="text-xs text-slate-400 mb-4">
        Each custom domain costs <strong class="text-slate-200">$1/month</strong>{" "}
        from your prepaid balance (auto-renews every 30 days). Publish the DKIM,
        SPF, and MX DNS records below, then click{" "}
        <strong class="text-slate-200">Verify DNS</strong>. Tip: use a subdomain
        like <code class="text-slate-200">agents.yourdomain.com</code> if your
        root domain already receives mail in Google Workspace or Microsoft 365.
      </p>

      {addError && (
        <div class="mb-4 text-red-400 text-sm flex items-center justify-between gap-3 flex-wrap">
          <span>{addError}</span>
          {!isAdmin && onTopup && /deposit|paid|balance|top up/i.test(addError) && (
            <button
              type="button"
              onClick={onTopup}
              disabled={topupLoading}
              class="px-3 py-1 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white text-xs font-medium rounded-lg transition-colors flex-shrink-0"
            >
              {topupLoading ? "Opening Stripe..." : "Add $5.00 Balance →"}
            </button>
          )}
        </div>
      )}

      {topupError && (
        <div class="mb-4 p-3 bg-red-950/40 border border-red-700/60 rounded-lg text-red-200 text-xs flex items-center justify-between gap-3">
          <span>{topupError}</span>
          {onDismissTopupError && (
            <button
              type="button"
              onClick={onDismissTopupError}
              class="text-slate-300 hover:text-white flex-shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {domains.length === 0
        ? (
          <div class="text-slate-500 text-sm text-center py-4">
            No custom domains yet. Add one above to send and receive email from
            your own domain.
          </div>
        )
        : (
          <div class="space-y-3">
            {domains.map((domain) => {
              const isVerified = domain.status === "verified";
              const isExpiredOrFrozen = Boolean(
                domain.isFrozen ||
                  (domain.expiresAt && domain.expiresAt <= Date.now()),
              );
              const records = Array.isArray(domain.records) ? domain.records : [];
              const showRecords = expandedRecords[domain.id] ?? !isVerified;
              const msg = actionMessage[domain.id];
              const needsMailbox = isVerified && !isExpiredOrFrozen &&
                !domainsWithMailbox.has(domain.name.toLowerCase());

              return (
                <div
                  key={domain.id}
                  class="bg-slate-900 rounded-lg p-4 border border-slate-700 space-y-3"
                >
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="flex items-center gap-2 flex-wrap">
                      <span class="text-white font-mono text-sm">
                        {domain.name}
                      </span>
                      <span
                        class={`text-xs px-2 py-0.5 rounded border ${
                          statusBadgeClass(domain.status)
                        }`}
                      >
                        {formatStatusLabel(domain.status)}
                      </span>
                      {isExpiredOrFrozen
                        ? (
                          <span class="text-xs px-2 py-0.5 rounded border bg-red-900/40 text-red-300 border-red-700">
                            Paused — top up to renew
                          </span>
                        )
                        : domain.expiresAt
                        ? (
                          <span class="text-xs text-slate-400">
                            Renews {formatRenewDate(domain.expiresAt)} ($1/mo)
                          </span>
                        )
                        : null}
                    </div>
                    <div class="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedRecords((prev) => ({
                            ...prev,
                            [domain.id]: !showRecords,
                          }))}
                        class="text-xs px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-600 transition-colors"
                      >
                        {showRecords ? "Hide DNS" : "DNS Records"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleVerify(domain.id)}
                        disabled={verifyingId === domain.id}
                        class="text-xs px-2.5 py-1 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 text-white font-medium rounded transition-colors"
                      >
                        {verifyingId === domain.id
                          ? "Checking..."
                          : isVerified
                          ? "Re-check"
                          : "Verify DNS"}
                      </button>
                      {confirmDeleteId === domain.id
                        ? (
                          <span class="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDelete(domain.id)}
                              disabled={deletingId === domain.id}
                              class="text-xs px-2 py-1 bg-red-700 hover:bg-red-600 disabled:bg-slate-700 text-white rounded transition-colors"
                            >
                              {deletingId === domain.id ? "..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              class="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded transition-colors"
                            >
                              No
                            </button>
                          </span>
                        )
                        : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(domain.id)}
                            class="text-xs px-2 py-1 bg-red-900/50 hover:bg-red-800 text-red-300 rounded transition-colors"
                          >
                            Delete
                          </button>
                        )}
                    </div>
                  </div>

                  {needsMailbox && (
                    <div class="flex items-center justify-between gap-3 flex-wrap p-3 rounded-lg border border-emerald-700/60 bg-emerald-950/30">
                      <div class="text-xs text-emerald-200 space-y-1">
                        <p>
                          Your domain is verified. Create an address on it to
                          send and receive mail there.
                        </p>
                        <p class="text-slate-400">
                          Addresses cost $1/month from your prepaid balance.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onCreateMailbox(domain.name)}
                        class="text-xs px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded transition-colors flex-shrink-0"
                      >
                        Create address on @{domain.name}
                      </button>
                    </div>
                  )}

                  {isVerified && !needsMailbox && (
                    <div class="text-xs text-emerald-300">
                      Ready. Select <code class="font-mono">@{domain.name}</code>{" "}
                      in the Email Accounts section above to create mailboxes.
                    </div>
                  )}

                  {msg && (
                    <div
                      class={`text-xs p-2.5 rounded border ${
                        msg.kind === "ok"
                          ? "bg-blue-950/40 border-blue-700/60 text-blue-200"
                          : "bg-red-950/40 border-red-700/60 text-red-300"
                      }`}
                    >
                      {msg.text}
                    </div>
                  )}

                  {showRecords && records.length > 0 && (
                    <div class="overflow-x-auto rounded-lg border border-slate-700/80 bg-slate-950/60">
                      <table class="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr class="border-b border-slate-800 text-slate-400">
                            <th class="p-2.5 font-medium">Purpose</th>
                            <th class="p-2.5 font-medium">Type</th>
                            <th class="p-2.5 font-medium">Host / Name</th>
                            <th class="p-2.5 font-medium">Value</th>
                            <th class="p-2.5 font-medium">Priority</th>
                            <th class="p-2.5 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-800/80">
                          {records.map((rec, idx) => {
                            const hostVal = rec.name ?? "";
                            const targetVal = rec.value ?? "";
                            const recStatus = rec.status ?? "pending";
                            return (
                              <tr key={`${domain.id}-${idx}`}>
                                <td class="p-2.5 text-slate-300 whitespace-nowrap">
                                  {rec.record ?? "-"}
                                </td>
                                <td class="p-2.5 font-mono text-blue-300 whitespace-nowrap">
                                  {rec.type ?? "-"}
                                </td>
                                <td class="p-2.5 font-mono text-slate-200">
                                  <div class="flex items-center gap-2">
                                    <span class="break-all">{hostVal}</span>
                                    {hostVal && (
                                      <CopyButton
                                        text={hostVal}
                                        copiedKey={copiedKey}
                                        itemKey={`${domain.id}-${idx}-host`}
                                        onCopy={handleCopy}
                                      />
                                    )}
                                  </div>
                                </td>
                                <td class="p-2.5 font-mono text-slate-200 max-w-xs">
                                  <div class="flex items-center gap-2">
                                    <span class="break-all">{targetVal}</span>
                                    {targetVal && (
                                      <CopyButton
                                        text={targetVal}
                                        copiedKey={copiedKey}
                                        itemKey={`${domain.id}-${idx}-val`}
                                        onCopy={handleCopy}
                                      />
                                    )}
                                  </div>
                                </td>
                                <td class="p-2.5 font-mono text-slate-300 whitespace-nowrap">
                                  {typeof rec.priority === "number"
                                    ? rec.priority
                                    : "-"}
                                </td>
                                <td class="p-2.5 whitespace-nowrap">
                                  <span
                                    class={`px-1.5 py-0.5 rounded border text-[11px] ${
                                      statusBadgeClass(recStatus)
                                    }`}
                                  >
                                    {recStatus}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
    </div>
  );
};
