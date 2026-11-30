import { decodeBase64, encodeBase64 } from "@std/encoding/base64";
import { filter, map, pipe, unique } from "gamla";
import type { AccountProvider, InboundEmail } from "../types.ts";
import type { SendEmailParams } from "./resend.ts";

export const gmailProvider: AccountProvider = "gmail";
export const resendProvider: AccountProvider = "resend";
export const defaultGmailDailySendCap = 25;
export const maxGmailDailySendCap = 500;

const gmailApiBaseUrl = "https://gmail.googleapis.com/gmail/v1/users/me";
const oauthTokenUrl = "https://oauth2.googleapis.com/token";
const gmailScopes =
  "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly";

type GmailServiceAccount = {
  readonly client_email: string;
  readonly private_key: string;
};

type GmailSendResult = {
  readonly id: string;
  readonly threadId?: string;
};

type GmailHistoryResult = {
  readonly messageIds: readonly string[];
  readonly historyId: string;
  readonly expired: boolean;
};

type GmailMimePart = {
  readonly mimeType?: string;
  readonly filename?: string;
  readonly headers?: readonly {
    readonly name?: string;
    readonly value?: string;
  }[];
  readonly body?: { readonly data?: string; readonly size?: number };
  readonly parts?: readonly GmailMimePart[];
};

type GmailApiMessage = {
  readonly id?: string;
  readonly threadId?: string;
  readonly labelIds?: readonly string[];
  readonly payload?: GmailMimePart;
};

export type GmailTransport = {
  readonly sendRaw: (
    subjectEmail: string,
    rawMimeBase64Url: string,
    threadId?: string,
  ) => Promise<GmailSendResult>;
  readonly getProfile: (
    subjectEmail: string,
  ) => Promise<{ readonly historyId: string }>;
  readonly listHistory: (
    subjectEmail: string,
    startHistoryId: string,
  ) => Promise<GmailHistoryResult>;
  readonly getMessage: (
    subjectEmail: string,
    gmailMessageId: string,
  ) => Promise<GmailApiMessage | null>;
};

export const isGmailConfigured = (): boolean =>
  Boolean(Deno.env.get("GMAIL_SERVICE_ACCOUNT_JSON")?.trim());

export const getAllowedGmailDomains = (): readonly string[] =>
  (Deno.env.get("GMAIL_ALLOWED_DOMAINS") ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

const parseServiceAccount = (): GmailServiceAccount => {
  const raw = Deno.env.get("GMAIL_SERVICE_ACCOUNT_JSON") ?? "";
  if (!raw.trim()) {
    throw {
      status: 503,
      error: "Gmail transport is not configured (GMAIL_SERVICE_ACCOUNT_JSON)",
      code: "GMAIL_NOT_CONFIGURED",
    };
  }
  const parsed: Partial<GmailServiceAccount> = JSON.parse(raw);
  if (!parsed.client_email || !parsed.private_key) {
    throw {
      status: 503,
      error: "Invalid GMAIL_SERVICE_ACCOUNT_JSON credentials",
      code: "GMAIL_NOT_CONFIGURED",
    };
  }
  return {
    client_email: parsed.client_email,
    private_key: parsed.private_key,
  };
};

export const base64UrlEncodeBytes = (bytes: Uint8Array): string =>
  encodeBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(
    /=+$/,
    "",
  );

const base64UrlEncodeString = (value: string): string =>
  base64UrlEncodeBytes(new TextEncoder().encode(value));

export const base64UrlDecodeToString = (value: string): string => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = `${normalized}${"=".repeat(padLen)}`;
  return new TextDecoder().decode(decodeBase64(padded));
};

const pemToPkcs8Bytes = (pem: string): Uint8Array<ArrayBuffer> => {
  const clean = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  return new Uint8Array(decodeBase64(clean));
};

export const createGmailDelegatedJwt = async (
  serviceAccount: GmailServiceAccount,
  subjectEmail: string,
  nowEpochSeconds: number,
): Promise<string> => {
  const header = base64UrlEncodeString(
    JSON.stringify({ alg: "RS256", typ: "JWT" }),
  );
  const payload = base64UrlEncodeString(
    JSON.stringify({
      iss: serviceAccount.client_email,
      sub: subjectEmail,
      scope: gmailScopes,
      aud: oauthTokenUrl,
      iat: nowEpochSeconds,
      exp: nowEpochSeconds + 3600,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8Bytes(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
};

const tokenCache = new Map<
  string,
  { readonly token: string; readonly expiresAt: number }
>();

const getGmailAccessToken = async (subjectEmail: string): Promise<string> => {
  const cacheKey = subjectEmail.toLowerCase();
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }
  const sa = parseServiceAccount();
  const assertion = await createGmailDelegatedJwt(
    sa,
    subjectEmail,
    Math.floor(Date.now() / 1000),
  );
  const res = await fetch(oauthTokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:
      `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
  });
  if (!res.ok) {
    const errBody = await res.text();
    console.error("[gmail] OAuth token error:", res.status, errBody);
    throw {
      status: 502,
      error: "Gmail authentication failed",
      code: "EMAIL_PROVIDER_ERROR",
    };
  }
  const data: { readonly access_token?: string; readonly expires_in?: number } =
    await res.json();
  if (!data.access_token) {
    throw {
      status: 502,
      error: "Gmail authentication returned no token",
      code: "EMAIL_PROVIDER_ERROR",
    };
  }
  tokenCache.set(cacheKey, {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  });
  return data.access_token;
};

const isAsciiOnly = (value: string): boolean => !/[^\x20-\x7E]/.test(value);

const encodeRfc2047 = (value: string): string =>
  isAsciiOnly(value)
    ? value
    : `=?UTF-8?B?${encodeBase64(new TextEncoder().encode(value))}?=`;

const formatFromHeader = (
  fromAddress: string,
  displayName: string | undefined,
): string => {
  const trimmed = (displayName ?? "").replace(/[\r\n"]/g, "").trim();
  if (!trimmed) return fromAddress;
  return isAsciiOnly(trimmed)
    ? `"${trimmed}" <${fromAddress}>`
    : `${encodeRfc2047(trimmed)} <${fromAddress}>`;
};

const encodeBodyBase64Lines = (text: string): string =>
  encodeBase64(new TextEncoder().encode(text))
    .replace(/(.{76})/g, "$1\r\n")
    .trimEnd();

const wrapBase64Lines = (b64: string): string =>
  b64.replace(/\s+/g, "").replace(/(.{76})/g, "$1\r\n").trimEnd();

const buildBodySection = (
  text: string,
  html: string | undefined,
  altBoundary: string,
): { readonly contentType: string; readonly body: string } => {
  if (!html) {
    return {
      contentType: 'text/plain; charset="UTF-8"',
      body: `Content-Transfer-Encoding: base64\r\n\r\n${
        encodeBodyBase64Lines(text)
      }`,
    };
  }
  const parts = [
    `--${altBoundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${
      encodeBodyBase64Lines(text)
    }`,
    `--${altBoundary}\r\nContent-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${
      encodeBodyBase64Lines(html)
    }`,
    `--${altBoundary}--`,
  ];
  return {
    contentType: `multipart/alternative; boundary="${altBoundary}"`,
    body: `\r\n${parts.join("\r\n")}`,
  };
};

export const buildRawMimeMessage = (
  params: SendEmailParams & { readonly displayName?: string },
): string => {
  const textBody = params.text || params.html || params.subject || " ";
  const boundarySeed = crypto.randomUUID().replace(/-/g, "");
  const altBoundary = `am_alt_${boundarySeed}`;
  const mixBoundary = `am_mix_${boundarySeed}`;
  const hasAttachments = Boolean(params.attachments?.length);
  const bodySection = buildBodySection(textBody, params.html, altBoundary);

  const headers = [
    `From: ${formatFromHeader(params.from, params.displayName)}`,
    `To: ${params.to.join(", ")}`,
    ...(params.cc?.length ? [`Cc: ${params.cc.join(", ")}`] : []),
    ...(params.bcc?.length ? [`Bcc: ${params.bcc.join(", ")}`] : []),
    ...(params.replyTo
      ? [
        `Reply-To: ${
          Array.isArray(params.replyTo)
            ? params.replyTo.join(", ")
            : params.replyTo
        }`,
      ]
      : []),
    `Subject: ${encodeRfc2047(params.subject)}`,
    ...(params.inReplyTo ? [`In-Reply-To: ${params.inReplyTo}`] : []),
    ...(params.references ? [`References: ${params.references}`] : []),
    "MIME-Version: 1.0",
  ];

  if (!hasAttachments) {
    return `${
      headers.join("\r\n")
    }\r\nContent-Type: ${bodySection.contentType}\r\n${bodySection.body}`;
  }

  const attachmentParts = (params.attachments ?? []).map((att) => {
    const safeName = att.filename.replace(/["\r\n]/g, "_");
    const ctype = att.contentType || "application/octet-stream";
    return `--${mixBoundary}\r\nContent-Type: ${ctype}; name="${safeName}"\r\nContent-Disposition: attachment; filename="${safeName}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${
      wrapBase64Lines(att.content)
    }`;
  });

  const mainPart =
    `--${mixBoundary}\r\nContent-Type: ${bodySection.contentType}\r\n${bodySection.body}`;

  return `${
    headers.join("\r\n")
  }\r\nContent-Type: multipart/mixed; boundary="${mixBoundary}"\r\n\r\n${
    [mainPart, ...attachmentParts, `--${mixBoundary}--`].join("\r\n")
  }`;
};

const fetchHistoryPage = async (
  token: string,
  startHistoryId: string,
  pageToken: string | undefined,
  accIds: readonly string[],
  latestHistoryId: string,
): Promise<GmailHistoryResult> => {
  const qs = new URLSearchParams({
    startHistoryId,
    historyTypes: "messageAdded",
    maxResults: "100",
    ...(pageToken ? { pageToken } : {}),
  });
  const res = await fetch(`${gmailApiBaseUrl}/history?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) {
    return { messageIds: [], historyId: "", expired: true };
  }
  if (!res.ok) {
    const errBody = await res.text();
    console.error("[gmail] history.list failed:", res.status, errBody);
    throw new Error(`Gmail history.list error ${res.status}`);
  }
  const data: {
    readonly history?: readonly {
      readonly messagesAdded?: readonly {
        readonly message?: { readonly id?: string };
      }[];
    }[];
    readonly historyId?: string;
    readonly nextPageToken?: string;
  } = await res.json();

  const pageIds = (data.history ?? []).flatMap((h) =>
    (h.messagesAdded ?? [])
      .map((item) => item.message?.id ?? "")
      .filter(Boolean)
  );
  const nextIds = [...accIds, ...pageIds];
  const nextHistoryId = data.historyId ?? latestHistoryId;

  return data.nextPageToken
    ? fetchHistoryPage(
      token,
      startHistoryId,
      data.nextPageToken,
      nextIds,
      nextHistoryId,
    )
    : {
      messageIds: unique(nextIds),
      historyId: nextHistoryId,
      expired: false,
    };
};

const defaultGmailTransport: GmailTransport = {
  sendRaw: async (subjectEmail, rawMimeBase64Url, threadId) => {
    const token = await getGmailAccessToken(subjectEmail);
    const res = await fetch(`${gmailApiBaseUrl}/messages/send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        raw: rawMimeBase64Url,
        ...(threadId ? { threadId } : {}),
      }),
    });
    if (!res.ok) {
      const errBody = await res.text();
      console.error("[gmail] messages.send failed:", res.status, errBody);
      throw {
        status: res.status >= 400 && res.status < 500 ? res.status : 502,
        error: "Email delivery provider error",
        code: "EMAIL_PROVIDER_ERROR",
      };
    }
    const data: { readonly id?: string; readonly threadId?: string } = await res
      .json();
    return { id: data.id ?? "", threadId: data.threadId };
  },
  getProfile: async (subjectEmail) => {
    const token = await getGmailAccessToken(subjectEmail);
    const res = await fetch(`${gmailApiBaseUrl}/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const errBody = await res.text();
      console.error("[gmail] profile failed:", res.status, errBody);
      throw new Error(`Gmail profile error ${res.status}`);
    }
    const data: { readonly historyId?: string } = await res.json();
    return { historyId: data.historyId ?? "" };
  },
  listHistory: async (subjectEmail, startHistoryId) => {
    const token = await getGmailAccessToken(subjectEmail);
    return fetchHistoryPage(
      token,
      startHistoryId,
      undefined,
      [],
      startHistoryId,
    );
  },
  getMessage: async (subjectEmail, gmailMessageId) => {
    const token = await getGmailAccessToken(subjectEmail);
    const res = await fetch(
      `${gmailApiBaseUrl}/messages/${
        encodeURIComponent(gmailMessageId)
      }?format=full`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      const errBody = await res.text();
      console.error("[gmail] messages.get failed:", res.status, errBody);
      throw new Error(`Gmail messages.get error ${res.status}`);
    }
    return res.json();
  },
};

const activeTransportRef: { current: GmailTransport } = {
  current: defaultGmailTransport,
};

export const setGmailTransportForTests = (
  transport: GmailTransport | null,
): void => {
  activeTransportRef.current = transport ?? defaultGmailTransport;
};

export const isGmailTransportReady = (): boolean =>
  activeTransportRef.current !== defaultGmailTransport || isGmailConfigured();

export const sendGmailEmail = (
  params: SendEmailParams & { readonly displayName?: string },
): Promise<GmailSendResult> => {
  const rawMime = buildRawMimeMessage(params);
  const rawBase64Url = base64UrlEncodeString(rawMime);
  return activeTransportRef.current.sendRaw(params.from, rawBase64Url);
};

export const fetchGmailProfile = (
  subjectEmail: string,
): Promise<{ readonly historyId: string }> =>
  activeTransportRef.current.getProfile(subjectEmail);

export const listGmailHistory = (
  subjectEmail: string,
  startHistoryId: string,
): Promise<GmailHistoryResult> =>
  activeTransportRef.current.listHistory(subjectEmail, startHistoryId);

export const fetchGmailMessage = (
  subjectEmail: string,
  gmailMessageId: string,
): Promise<GmailApiMessage | null> =>
  activeTransportRef.current.getMessage(subjectEmail, gmailMessageId);

const collectBodies = (
  part: GmailMimePart | undefined,
): { readonly text: string; readonly html: string } => {
  if (!part) return { text: "", html: "" };
  const mimeType = (part.mimeType ?? "").toLowerCase();
  const decoded = part.body?.data
    ? base64UrlDecodeToString(part.body.data)
    : "";
  const ownText = mimeType === "text/plain" && !part.filename ? decoded : "";
  const ownHtml = mimeType === "text/html" && !part.filename ? decoded : "";
  const children = (part.parts ?? []).map(collectBodies);
  const childText = children.map((c) => c.text).find(Boolean) ?? "";
  const childHtml = children.map((c) => c.html).find(Boolean) ?? "";
  return {
    text: ownText || childText,
    html: ownHtml || childHtml,
  };
};

const splitAddressList = (raw: string | undefined): readonly string[] =>
  pipe(
    (s: string) => s.split(","),
    map((item: string) => item.trim()),
    filter((item: string) => item.length > 0),
  )(raw ?? "");

const extractEmailOnly = (raw: string): string => {
  const match = raw.match(/<([^>]+)>/);
  return (match ? match[1]! : raw).trim().toLowerCase();
};

const excludedInboundLabels = new Set(["SENT", "DRAFT", "TRASH", "SPAM"]);

export const parseGmailInboundMessage = (
  msg: GmailApiMessage,
  accountAddress: string,
): InboundEmail | null => {
  const labels = msg.labelIds ?? [];
  if (labels.some((label) => excludedInboundLabels.has(label))) {
    return null;
  }
  const rawHeaders = msg.payload?.headers ?? [];
  const headerEntries: readonly [string, string][] = rawHeaders
    .filter((h): h is { readonly name: string; readonly value: string } =>
      Boolean(h.name) && typeof h.value === "string"
    )
    .map((h) => [h.name.toLowerCase(), h.value]);
  const headers = Object.fromEntries(headerEntries);
  const from = headers["from"] ?? "";
  if (!from || extractEmailOnly(from) === accountAddress.toLowerCase()) {
    return null;
  }
  const to = splitAddressList(headers["to"]);
  const cc = splitAddressList(headers["cc"]);
  const { text, html } = collectBodies(msg.payload);
  return {
    from,
    to: to.length > 0 ? to : [accountAddress],
    cc: cc.length > 0 ? cc : undefined,
    subject: headers["subject"] ?? "",
    text: text || undefined,
    html: html || undefined,
    headers,
    messageId: headers["message-id"] ??
      (msg.id ? `gmail:${msg.id}` : undefined),
    inReplyTo: headers["in-reply-to"],
    references: headers["references"],
  };
};
