import { decodeBase64, encodeBase64 } from "@std/encoding/base64";
import { unique } from "gamla";
import { db, id } from "../db.ts";
import { getUtcDayStart, isPayingOrg, planDetails } from "../planData.ts";
import {
  bytesToHex,
  isWebhookEventSeen,
  markWebhookEventSeen,
  sanitizeAttachmentFilename,
  timingSafeEqualStrings,
  validateWebhookTargetUrl,
} from "../security.ts";
import { scanInboundEmail } from "../services/emailGuard.ts";
import { notifyMessageBlocked } from "../services/blockNotifier.ts";
import { captureEvent } from "../services/posthog.ts";
import { notifyQuotaExceeded } from "../services/quotaNotifier.ts";
import {
  getTrialVerificationBlockInfo,
  trialVerificationBlockedBody,
  trialVerificationBlockedSubject,
} from "../services/trialVerificationBlock.ts";
import { isDomainBillingActive } from "./domains.ts";
import {
  emailDomain,
  isDomainVerified,
  sendEmail,
} from "../services/resend.ts";
import { uploadFile } from "../services/storage.ts";
import { deliverWithRetry } from "../services/webhookDelivery.ts";
import type { InboundAttachment, InboundEmail } from "../types.ts";

const svixToleranceSeconds = 300;
const replayTtlMs = 10 * 60 * 1000;
const maxRecipientsPerEvent = 10;
const maxAttachmentsCount = 10;
const maxTotalAttachmentBytes = 15 * 1024 * 1024;
const logInboundSuppression = (
  accountId: string,
  reason:
    | "mailbox_inactive"
    | "daily_receive_limit"
    | "monthly_receive_limit"
    | "attachment_limit_exceeded"
    | "missing_organization",
): void => console.warn("[inbound] Message suppressed", { accountId, reason });

const buildInboundMessageRecord = ({
  email,
  isSpam,
  isTrialVerificationBlocked,
}: {
  email: InboundEmail;
  isSpam: boolean;
  isTrialVerificationBlocked: boolean;
}) =>
  isTrialVerificationBlocked
    ? {
      from: email.from,
      to: [...email.to],
      cc: email.cc ? [...email.cc] : undefined,
      subject: trialVerificationBlockedSubject,
      bodyText: trialVerificationBlockedBody,
      bodyHtml: "",
      direction: "inbound",
      status: "blocked",
      headers: {},
      timestamp: Date.now(),
      externalId: email.messageId ?? "",
      inReplyTo: "",
      references: "",
    }
    : {
      from: email.from,
      to: [...email.to],
      cc: email.cc ? [...email.cc] : undefined,
      subject: email.subject,
      bodyText: typeof email.text === "string" ? email.text : "",
      bodyHtml: typeof email.html === "string" ? email.html : "",
      direction: "inbound",
      status: isSpam ? "spam" : "received",
      headers: email.headers ?? {},
      timestamp: Date.now(),
      externalId: email.messageId ?? "",
      inReplyTo: email.inReplyTo ?? "",
      references: email.references ?? "",
    };

const extractAddress = (raw: string): string => {
  const addr = raw.includes("<") ? raw.match(/<(.+)>/)?.[1] ?? raw : raw;
  return addr.toLowerCase().trim();
};

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const resolveForwardTarget = (
  accountAddress: string,
  rawMap: string | undefined,
): string | null => {
  if (!rawMap) return null;
  try {
    const parsed = JSON.parse(rawMap);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const targetKey = accountAddress.toLowerCase().trim();
    const match = Object.entries(parsed).find(
      ([key, value]) =>
        key.toLowerCase().trim() === targetKey &&
        typeof value === "string" &&
        value.includes("@"),
    );
    return match ? String(match[1]).toLowerCase().trim() : null;
  } catch {
    return null;
  }
};

export const forwardInboundWith = (sender: typeof sendEmail) =>
({
  accountAddress,
  email,
  target,
}: {
  accountAddress: string;
  email: InboundEmail;
  target: string;
}): Promise<boolean> => {
  const senderAddr = extractAddress(email.from);
  const normalizedTarget = target.toLowerCase().trim();
  const normalizedAccount = accountAddress.toLowerCase().trim();
  const notifierAddr = `notifications@${emailDomain.toLowerCase()}`;
  if (
    !normalizedTarget ||
    senderAddr === normalizedTarget ||
    senderAddr === normalizedAccount ||
    senderAddr === notifierAddr
  ) {
    return Promise.resolve(false);
  }
  const recipientsLine = email.to.join(", ");
  const rawText = typeof email.text === "string" ? email.text : "";
  const rawHtml = typeof email.html === "string" ? email.html : "";
  const text = `From: ${email.from}\nTo: ${recipientsLine}\n\n${rawText}`;
  const html = rawHtml
    ? `<div style="font-family:sans-serif;font-size:12px;color:#555;border-bottom:1px solid #ddd;padding-bottom:8px;margin-bottom:12px"><strong>From:</strong> ${
      escapeHtml(email.from)
    }<br/><strong>To:</strong> ${escapeHtml(recipientsLine)}</div>${rawHtml}`
    : undefined;
  return sender({
    from: `"${normalizedAccount} via AgentMail" <${notifierAddr}>`,
    to: [normalizedTarget],
    replyTo: email.from,
    subject: email.subject || "(no subject)",
    text,
    ...(html ? { html } : {}),
  })
    .then(() => true)
    .catch((err) => {
      console.error("[inbound] Forward error:", err);
      return false;
    });
};

const forwardInboundEmail = forwardInboundWith(sendEmail);

const verifySvixSignature = async (
  req: Request,
  body: string,
  secret: string,
): Promise<boolean> => {
  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");
  if (!svixId || !svixTimestamp || !svixSignature || !secret) return false;

  const tsSeconds = Number(svixTimestamp);
  if (
    !Number.isFinite(tsSeconds) ||
    Math.abs(Math.floor(Date.now() / 1000) - tsSeconds) > svixToleranceSeconds
  ) {
    return false;
  }

  const rawSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const payloadToSign = `${svixId}.${svixTimestamp}.${body}`;

  const decodedKey = (() => {
    try {
      return new Uint8Array(decodeBase64(rawSecret));
    } catch {
      return null;
    }
  })();

  const keysToTry: readonly BufferSource[] = [
    ...(decodedKey ? [decodedKey] : []),
    new TextEncoder().encode(rawSecret),
    new TextEncoder().encode(secret),
  ];

  const providedSigs = svixSignature.split(" ").filter(Boolean);
  const results = await Promise.all(
    keysToTry.map(async (secretBytes) => {
      const key = await crypto.subtle.importKey(
        "raw",
        secretBytes,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const signed = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(payloadToSign),
      );
      const expectedSig = `v1,${encodeBase64(signed)}`;
      const matches = await Promise.all(
        providedSigs.map((candidate) =>
          timingSafeEqualStrings(candidate, expectedSig)
        ),
      );
      return matches.some(Boolean);
    }),
  );

  return results.some(Boolean);
};

const verifyForwardEmailSignature = async (
  req: Request,
  body: string,
  secret: string,
): Promise<boolean> => {
  const signature = req.headers.get("x-webhook-signature");
  if (!signature || !secret) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  );
  const expectedHex = bytesToHex(new Uint8Array(expected));
  return timingSafeEqualStrings(signature.toLowerCase(), expectedHex);
};

const svixReplayKey = (req: Request): string | null => {
  const svixId = req.headers.get("svix-id");
  return req.headers.has("svix-signature") && svixId ? `svix:${svixId}` : null;
};

export const verifyInboundSignature = async (
  req: Request,
  body: string,
): Promise<boolean> => {
  const secret = Deno.env.get("INBOUND_WEBHOOK_SECRET") ?? "";
  if (!secret) {
    console.error("[inbound] INBOUND_WEBHOOK_SECRET is not configured");
    return false;
  }
  if (req.headers.has("svix-signature")) {
    const valid = await verifySvixSignature(req, body, secret);
    if (!valid) console.warn("[inbound] Svix signature mismatch");
    return valid;
  }
  if (req.headers.has("x-webhook-signature")) {
    return verifyForwardEmailSignature(req, body, secret);
  }
  return false;
};

// deno-lint-ignore no-explicit-any
const extractAddresses = (field: any): string[] => {
  if (!field) return [];
  if (Array.isArray(field) && typeof field[0] === "string") {
    return field;
  }
  if (Array.isArray(field)) {
    // deno-lint-ignore no-explicit-any
    return field.map((v: any) => v.address ?? String(v)).filter(Boolean);
  }
  if (field.value && Array.isArray(field.value)) {
    // deno-lint-ignore no-explicit-any
    return field.value.map((v: any) => v.address).filter(Boolean);
  }
  if (typeof field === "string") return [field];
  return [];
};

// deno-lint-ignore no-explicit-any
const extractFromString = (field: any): string => {
  if (typeof field === "string") return field;
  if (field?.text) return field.text;
  if (field?.value?.[0]?.address) return field.value[0].address;
  return String(field ?? "");
};

// deno-lint-ignore no-explicit-any
const normalizeAttachments = (rawAtts: any[]): InboundAttachment[] =>
  rawAtts.slice(0, maxAttachmentsCount).map((att) => {
    const safeName = sanitizeAttachmentFilename(
      String(att.filename ?? att.name ?? "attachment"),
    );
    if (typeof att.content === "string") {
      return {
        filename: safeName,
        contentType: att.contentType ?? att.content_type ??
          "application/octet-stream",
        size: att.size ?? 0,
        content: att.content,
      };
    }
    const bytes = att.content?.data
      ? new Uint8Array(att.content.data)
      : new Uint8Array(0);
    return {
      filename: safeName,
      contentType: att.contentType ?? att.content_type ??
        "application/octet-stream",
      size: att.size ?? bytes.length,
      content: encodeBase64(bytes),
    };
  });

const fetchResendEmailData = async (apiKey: string, emailId: string) => {
  const encodedId = encodeURIComponent(emailId);
  const receivingRes = await fetch(
    `https://api.resend.com/emails/receiving/${encodedId}`,
    { headers: { Authorization: `Bearer ${apiKey}` } },
  );
  if (receivingRes.ok) return receivingRes.json();
  const inboundRes = await fetch(
    `https://api.resend.com/emails/inbound/${encodedId}`,
    { headers: { Authorization: `Bearer ${apiKey}` } },
  );
  return inboundRes.ok ? inboundRes.json() : null;
};

const readBoundedBytes = async (
  res: Response,
  maxBytes: number,
): Promise<Uint8Array> => {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error("Inbound attachment exceeds maximum allowed size");
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("Inbound attachment exceeds maximum allowed size");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
};

const fetchAttachmentContent = async (att: { download_url?: string }) => {
  if (!att.download_url) return att;
  const safeUrl = validateWebhookTargetUrl(att.download_url);
  if (!safeUrl) {
    throw new Error("Blocked unsafe attachment download URL");
  }
  const dl = await fetch(safeUrl, {
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  });
  if (!dl.ok) {
    await dl.body?.cancel().catch(() => {});
    throw new Error(`Failed to fetch attachment (${dl.status})`);
  }
  const buf = await readBoundedBytes(dl, maxTotalAttachmentBytes);
  return { ...att, content: encodeBase64(buf) };
};

const fetchResendAttachments = async (apiKey: string, emailId: string) => {
  const encodedId = encodeURIComponent(emailId);
  const res = await fetch(
    `https://api.resend.com/emails/receiving/${encodedId}/attachments`,
    { headers: { Authorization: `Bearer ${apiKey}` } },
  );
  if (!res.ok) return [];
  const list = await res.json();
  return Promise.all(
    (list.data ?? []).slice(0, maxAttachmentsCount).map(fetchAttachmentContent),
  );
};

// deno-lint-ignore no-explicit-any
const fetchResendInboundEmail = async (emailId: string): Promise<any> => {
  const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!resendApiKey || !emailId) {
    console.log("[inbound] fetchResendInboundEmail missing key or id", {
      hasKey: !!resendApiKey,
      emailId,
    });
    return null;
  }
  const email = await fetchResendEmailData(resendApiKey, emailId);
  if (!email) {
    console.log("[inbound] fetchResendInboundEmail failed for", emailId);
    return null;
  }
  const attachments = email.attachments?.length
    ? await fetchResendAttachments(resendApiKey, emailId)
    : [];
  return {
    ...email,
    ...(attachments.length ? { attachments } : {}),
  };
};

// deno-lint-ignore no-explicit-any
const resolveResendPayload = async (raw: any): Promise<any> => {
  const baseData = raw?.type === "email.received" && raw.data ? raw.data : raw;
  const emailId = baseData?.email_id ?? baseData?.id;
  if (raw?.type === "email.received" && emailId) {
    const fetched = await fetchResendInboundEmail(emailId);
    return fetched ? { ...baseData, ...fetched } : baseData;
  }
  return baseData;
};

const extractHeaders = (
  // deno-lint-ignore no-explicit-any
  rawHeaders: any,
): Record<string, string> | undefined =>
  typeof rawHeaders === "object" &&
    rawHeaders !== null &&
    !Array.isArray(rawHeaders)
    ? rawHeaders
    : undefined;

const getHeader = (
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined => {
  if (!headers) return undefined;
  const lower = name.toLowerCase();
  return Object.entries(headers).find(
    ([k, v]) => k.toLowerCase() === lower && typeof v === "string" && v !== "",
  )?.[1];
};

// deno-lint-ignore no-explicit-any
const parseReferences = (rawRefs: any): string | undefined => {
  if (Array.isArray(rawRefs)) return rawRefs.join(" ");
  if (typeof rawRefs !== "string" || !rawRefs.trim()) return undefined;
  const trimmed = rawRefs.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.join(" ");
    } catch {
      // ignore JSON parse error
    }
  }
  return trimmed;
};

// deno-lint-ignore no-explicit-any
const normalizePayload = async (raw: any): Promise<InboundEmail> => {
  const data = await resolveResendPayload(raw);
  const from = extractFromString(data.from);
  const to = extractAddresses(data.to);
  const finalTo = to.length > 0 ? to : (data.recipients ?? []);
  const headers = extractHeaders(data.headers);
  const cc = extractAddresses(data.cc);
  const finalCc = cc.length > 0
    ? cc
    : extractAddresses(getHeader(headers, "cc"));
  const references = parseReferences(
    data.references ?? getHeader(headers, "references"),
  );

  return {
    from,
    to: finalTo,
    cc: finalCc.length > 0 ? finalCc : undefined,
    subject: getHeader(headers, "subject") ?? data.subject ?? "",
    text: data.text,
    html: data.html,
    headers,
    messageId: data.messageId ??
      data.message_id ??
      getHeader(headers, "message-id") ??
      data.email_id ??
      data.id,
    inReplyTo: data.inReplyTo ??
      data.in_reply_to ??
      getHeader(headers, "in-reply-to"),
    references,
    attachments: data.attachments?.length
      ? normalizeAttachments(data.attachments)
      : undefined,
  };
};

const countMessages = async (
  accountId: string,
  direction: "inbound" | "outbound",
  since: number,
): Promise<number> => {
  const result = await db.query({
    messages: {
      $: {
        where: {
          "account.id": accountId,
          direction,
          timestamp: { $gte: since },
        },
        fields: ["id", "status"],
      },
    },
  });
  return (result.messages ?? []).filter(
    (m) => m.status !== "spam" && m.status !== "blocked",
  ).length;
};

type InboundAccountRecord = {
  readonly id: string;
  readonly address: string;
  readonly isFrozen?: boolean;
  readonly expiresAt?: number;
  readonly webhooks?: readonly {
    readonly url: string;
    readonly secret: string;
    readonly active: boolean;
  }[];
  // deno-lint-ignore no-explicit-any
  readonly organization?: any;
};

type InboundScanOutcome = {
  readonly allowed: boolean;
  readonly isVerification: boolean;
};

const hasExistingInboundMessage = async (
  accountId: string,
  externalId: string | undefined,
): Promise<boolean> => {
  if (!externalId) return false;
  const { messages } = await db.query({
    messages: {
      $: {
        where: {
          "account.id": accountId,
          direction: "inbound",
          externalId,
        },
        fields: ["id"],
      },
    },
  });
  return (messages ?? []).length > 0;
};

export const deliverInboundToAccount = async ({
  account,
  email,
  scanResult,
}: {
  readonly account: InboundAccountRecord;
  readonly email: InboundEmail;
  readonly scanResult: InboundScanOutcome;
}): Promise<
  { readonly delivered: boolean; readonly attachmentLimitExceeded?: boolean }
> => {
  const orgRaw = account.organization;
  const org = Array.isArray(orgRaw) ? orgRaw[0] : orgRaw;
  if (!org) {
    logInboundSuppression(account.id, "missing_organization");
    return { delivered: false };
  }

  if (await hasExistingInboundMessage(account.id, email.messageId)) {
    return { delivered: false };
  }

  const orgId = org.id;
  const isAdmin = Boolean(org?.admin);
  const isPaying = isPayingOrg(org);
  const isSpam = !scanResult.allowed;
  const billingUser = Array.isArray(org?.billingUser)
    ? org.billingUser[0]
    : org?.billingUser;
  const billingEmail = billingUser?.email ||
    org?.members?.find((m: { email?: string }) => Boolean(m.email))?.email;
  const isTrialVerificationBlocked = !isAdmin && !isPaying && !isSpam &&
    scanResult.isVerification;

  const now = Date.now();
  const isExpired = Boolean(account.expiresAt && account.expiresAt < now);
  if (!isAdmin && (account.isFrozen || isExpired)) {
    logInboundSuppression(account.id, "mailbox_inactive");
    return { delivered: false };
  }

  if (!isAdmin) {
    const limits = isPaying
      ? planDetails.limits.paid
      : planDetails.limits.trial;

    const todayUtc = getUtcDayStart();
    const receivesToday = await countMessages(
      account.id,
      "inbound",
      todayUtc,
    );
    if (receivesToday >= limits.receivesPerDay) {
      logInboundSuppression(account.id, "daily_receive_limit");
      notifyQuotaExceeded({
        orgId,
        accountAddress: account.address,
        accountId: account.id,
        quotaType: "daily_receive",
        limit: limits.receivesPerDay,
        billingEmail,
        isPaying,
      }).catch((err) => console.error("[inbound] Quota notify error:", err));
      return { delivered: false };
    }

    const periodLengthMs = 30 * 24 * 60 * 60 * 1000;
    const periodStart = now - periodLengthMs;
    const receivesThisMonth = await countMessages(
      account.id,
      "inbound",
      periodStart,
    );
    if (receivesThisMonth >= limits.receivesPerMonth) {
      logInboundSuppression(account.id, "monthly_receive_limit");
      notifyQuotaExceeded({
        orgId,
        accountAddress: account.address,
        accountId: account.id,
        quotaType: "monthly_receive",
        limit: limits.receivesPerMonth,
        billingEmail,
        isPaying,
      }).catch((err) => console.error("[inbound] Quota notify error:", err));
      return { delivered: false };
    }
  }

  const attachmentRecords: {
    id: string;
    filename: string;
    contentType: string;
    size: number;
    storageKey: string;
  }[] = [];

  if (!isTrialVerificationBlocked && !isSpam && email.attachments) {
    const prepared = email.attachments.slice(0, maxAttachmentsCount).map(
      (att) => {
        const safeFilename = sanitizeAttachmentFilename(att.filename);
        const data = decodeBase64(att.content);
        const attId = id();
        return {
          attId,
          safeFilename,
          contentType: att.contentType,
          data,
          storageKey: `${orgId}/${account.id}/${attId}/${safeFilename}`,
        };
      },
    );
    const totalBytes = prepared.reduce(
      (sum, item) => sum + item.data.byteLength,
      0,
    );
    if (totalBytes > maxTotalAttachmentBytes) {
      logInboundSuppression(account.id, "attachment_limit_exceeded");
      return { delivered: false, attachmentLimitExceeded: true };
    }
    await Promise.all(
      prepared.map(async (item) => {
        await uploadFile(item.storageKey, item.data, item.contentType);
        attachmentRecords.push({
          id: item.attId,
          filename: item.safeFilename,
          contentType: item.contentType,
          size: item.data.byteLength,
          storageKey: item.storageKey,
        });
      }),
    );
  }

  const messageId = id();
  // deno-lint-ignore no-explicit-any
  const txOps: any[] = [
    db.tx.messages[messageId]!.update(
      buildInboundMessageRecord({
        email,
        isSpam,
        isTrialVerificationBlocked,
      }),
    ),
    db.tx.messages[messageId]!.link({ account: account.id }),
    ...attachmentRecords.flatMap((att) => [
      db.tx.attachments[att.id]!.update({
        filename: att.filename,
        contentType: att.contentType,
        size: att.size,
        storageKey: att.storageKey,
        createdAt: Date.now(),
      }),
      db.tx.attachments[att.id]!.link({ message: messageId }),
    ]),
  ];

  await db.transact(txOps);

  if (isTrialVerificationBlocked) {
    captureEvent(orgId, "trial_verification_blocked", {
      accountId: account.id,
    });
    captureEvent(orgId, "trial_email_blocked", {
      org_id: orgId,
      mailbox_id: account.id,
    });
    notifyMessageBlocked({
      orgId,
      accountAddress: account.address,
      accountId: account.id,
      blockReason: "trial_verification",
      billingEmail,
      detail: email.from,
    }).catch((err) => console.error("[inbound] Block notify error:", err));
    await Promise.all(
      (account.webhooks ?? []).filter((webhook) => webhook.active).map(
        (webhook) =>
          deliverWithRetry(
            webhook.url,
            webhook.secret,
            {
              event: "email.blocked",
              data: {
                id: messageId,
                account_id: account.id,
                account_address: account.address,
                ...getTrialVerificationBlockInfo(account.address),
              },
              timestamp: Date.now(),
            },
            orgId,
          ),
      ),
    );
    return { delivered: true };
  }

  captureEvent(orgId, "email_received", {
    org_id: orgId,
    mailbox_id: account.id,
  });

  if (isSpam) return { delivered: true };

  const forwardTarget = resolveForwardTarget(
    account.address,
    Deno.env.get("INBOUND_FORWARD_MAP"),
  );
  const activeWebhooks = (account.webhooks ?? []).filter((w) => w.active);
  await Promise.all([
    ...(forwardTarget
      ? [
        forwardInboundEmail({
          accountAddress: account.address,
          email,
          target: forwardTarget,
        }),
      ]
      : []),
    ...activeWebhooks.map((webhook) =>
      deliverWithRetry(
        webhook.url,
        webhook.secret,
        {
          event: "email.received",
          data: {
            id: messageId,
            account_id: account.id,
            account_address: account.address,
            from: email.from,
            to: email.to,
            ...(email.cc?.length ? { cc: email.cc } : {}),
            subject: email.subject,
            text: typeof email.text === "string" ? email.text : "",
            html: typeof email.html === "string" ? email.html : "",
            messageId: email.messageId ?? "",
            inReplyTo: email.inReplyTo ?? "",
            references: email.references ?? "",
            headers: email.headers ?? {},
            attachments: attachmentRecords.map((a) => ({
              id: a.id,
              filename: a.filename,
              contentType: a.contentType,
              size: a.size,
            })),
          },
          timestamp: Date.now(),
        },
        orgId,
      )
    ),
  ]);

  return { delivered: true };
};

const extractDomain = (address: string): string => {
  const idx = address.lastIndexOf("@");
  return idx > 0 ? address.slice(idx + 1).toLowerCase() : "";
};

export const queryInboundAccounts = async (address: string) =>
  (await db.query({
    accounts: {
      $: { where: { address } },
      webhooks: {},
      organization: {
        billingUser: {},
        members: {},
      },
    },
  })).accounts;

const queryHostedCustomDomain = async (name: string): Promise<boolean> => {
  const { domains } = await db.query({
    domains: {
      $: {
        where: { name },
        fields: ["name", "status", "isFrozen", "expiresAt"],
      },
    },
  });
  const match = domains[0];
  return Boolean(
    match && isDomainVerified(match.status) &&
      isDomainBillingActive(match, Date.now()),
  );
};

const filterHostedRecipients = async (
  candidates: readonly string[],
  isHostedCustomDomain: typeof queryHostedCustomDomain,
): Promise<readonly string[]> => {
  const coreDomain = emailDomain.toLowerCase();
  const normalized = unique(candidates.map(extractAddress)).filter((addr) =>
    addr.includes("@")
  );
  const customDomains = unique(
    normalized
      .map(extractDomain)
      .filter((d) => Boolean(d) && d !== coreDomain),
  );
  const verifiedCustomDomains = new Set(
    (await Promise.all(
      customDomains.map(async (name) =>
        (await isHostedCustomDomain(name)) ? name : null
      ),
    )).filter((name): name is string => Boolean(name)),
  );
  return normalized
    .filter((addr) => {
      const domain = extractDomain(addr);
      return domain === coreDomain || verifiedCustomDomains.has(domain);
    })
    .slice(0, maxRecipientsPerEvent);
};

type InboundLookups = {
  readonly queryAccounts: typeof queryInboundAccounts;
  readonly queryHostedCustomDomain: typeof queryHostedCustomDomain;
};

// A failed lookup must fail the webhook so the sender retries the delivery,
// instead of answering 200 and dropping the mail.
export const makeInboundHandler = (
  { queryAccounts, queryHostedCustomDomain }: InboundLookups,
) =>
async (
  req: Request,
  _params: Record<string, string>,
  _orgId: string,
): Promise<Response> => {
  try {
    if (
      !req.headers.has("svix-signature") &&
      !req.headers.has("x-webhook-signature")
    ) {
      return Response.json(
        { error: "Invalid signature", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }
    const body = await req.text();

    const valid = await verifyInboundSignature(req, body);
    if (!valid) {
      return Response.json(
        { error: "Invalid signature", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }
    const replayKey = svixReplayKey(req);
    if (replayKey && await isWebhookEventSeen(replayKey)) {
      return Response.json(
        { error: "Invalid signature", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }

    // deno-lint-ignore no-explicit-any
    const raw: any = (() => {
      try {
        return JSON.parse(body);
      } catch {
        return undefined;
      }
    })();
    if (raw === undefined) {
      return Response.json(
        { error: "JSON parse failed", code: "BAD_REQUEST" },
        { status: 400 },
      );
    }

    const payload = Array.isArray(raw) ? raw[0] : raw;
    if (!payload || typeof payload !== "object") {
      return Response.json(
        {
          error: `Unexpected payload type: ${typeof payload}`,
          code: "BAD_REQUEST",
        },
        { status: 400 },
      );
    }
    const email = await normalizePayload(payload);

    const scanResult = await scanInboundEmail({
      from: email.from,
      to: email.to,
      subject: email.subject,
      text: typeof email.text === "string" ? email.text : "",
      html: typeof email.html === "string" ? email.html : "",
    });

    const envelopeRecipients = extractAddresses(
      payload?.received_for ?? payload?.data?.received_for,
    );
    const candidateRecipients = envelopeRecipients.length > 0
      ? envelopeRecipients
      : [...email.to, ...(email.cc ?? [])];

    const recipients = await filterHostedRecipients(
      candidateRecipients,
      queryHostedCustomDomain,
    );

    let matched = 0;
    for (const address of recipients) {
      const accounts = await queryAccounts(address);
      const account = accounts[0];
      if (!account) continue;
      const outcome = await deliverInboundToAccount({
        account,
        email,
        scanResult,
      });
      if (outcome.attachmentLimitExceeded) {
        return Response.json(
          { error: "Attachments exceed size limit", code: "BAD_REQUEST" },
          { status: 413 },
        );
      }
      if (outcome.delivered) matched++;
    }

    if (replayKey) await markWebhookEventSeen(replayKey, replayTtlMs);
    if (replayKey) await markWebhookEventSeen(replayKey, replayTtlMs);
    return Response.json({ received: true, matched });
  } catch (err) {
    console.error("[inbound] Unhandled error in inbound handler:", err);
    return Response.json(
      { error: "Internal inbound processing error", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
};

export const handleInbound = makeInboundHandler({
  queryAccounts: queryInboundAccounts,
  queryHostedCustomDomain,
});
