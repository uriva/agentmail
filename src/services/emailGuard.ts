import {
  accessRespanToken,
  callDecisionModel,
  callRespanDecisionModel,
  type DecisionAnswer,
  type DecisionQuestion,
  isDecisionModelAvailable,
  isDecisionModelInjected,
} from "@uriv/chaff";
import { isMockMode } from "../db.ts";
import { captureOrgEvent } from "./posthog.ts";
import { emailDomain } from "./resend.ts";

type ScanParams = {
  readonly to: readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
};

type InboundScanParams = {
  readonly from: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
};

type ScanResult = {
  readonly allowed: boolean;
  readonly reason?: string;
  readonly unavailable?: boolean;
};

type InboundScanResult = ScanResult & {
  readonly isVerification: boolean;
};

type ScanScopeAccount = {
  readonly address: string;
  readonly skipOutboundScan?: boolean;
};

const sharedDomain = emailDomain.trim().toLowerCase().replace(/\.+$/, "");

const addressDomain = (address: string): string => {
  const atIdx = address.lastIndexOf("@");
  return atIdx < 0
    ? ""
    : address.slice(atIdx + 1).trim().toLowerCase().replace(/\.+$/, "");
};

const isSharedDomainAddress = (address: string): boolean => {
  const domain = addressDomain(address);
  return domain === sharedDomain || domain.endsWith(`.${sharedDomain}`);
};

const shouldScanOutboundContent = (
  { address, skipOutboundScan }: ScanScopeAccount,
): boolean => skipOutboundScan !== true || isSharedDomainAddress(address);

const verificationPatterns: readonly RegExp[] = [
  /\b(verification|verify|confirm|confirmation|activation|activate)\b.{0,30}\b(code|email|account|link)\b/i,
  /\b(code|link)\b.{0,10}\b(verify|confirm|activate|sign[- ]?in|log[- ]?in|reset)\b/i,
  /\b(one(?:-|\s+)?time(?:\s+\w+)?\s+(code|passcode|password|pin|link)|otp|2fa|two[- ]?factor|passcode|magic[- ]?link|security code|login code|sign[- ]?in code|reset your password|confirm your sign[- ]?up)\b/i,
  /\bactivate your\b.{0,40}\baccount\b/i,
  /\b(verify|confirm) your\b.{0,40}\b(email|account)\b/i,
];

const htmlNoisePattern =
  /<!--[\s\S]*?-->|<(style|script|blockquote|head)\b[\s\S]*?<\/\1>/gi;
const tagPattern = /<[^>]*>/g;
const urlPattern = /\b(https?:\/\/|www\.)\S+/gi;
const quoteAttributionPattern =
  /^\s*(On\b.{0,200}\bwrote:|-{2,}\s*(Forwarded message|Original Message)\s*-{2,})\s*$/i;

const visibleHtmlText = (html: string): string =>
  html.replace(htmlNoisePattern, " ").replace(tagPattern, " ");

// Quoted history is the sender's previous mail, not this message's own copy.
const ownText = (text: string): string => {
  const lines = text.split("\n");
  const attributionIndex = lines.findIndex((line) =>
    quoteAttributionPattern.test(line)
  );
  return (attributionIndex >= 0 ? lines.slice(0, attributionIndex) : lines)
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n");
};

const isLikelyVerificationEmail = ({
  subject,
  text,
  html,
}: Pick<InboundScanParams, "subject" | "text" | "html">): boolean => {
  const haystack = `${subject}\n${ownText(text ?? "")}\n${
    visibleHtmlText(html ?? "")
  }`.replace(urlPattern, " ");
  return verificationPatterns.some((pattern) => pattern.test(haystack));
};

const outboundQuestions = {
  email_classification: {
    type: "choice" as const,
    instructions:
      "Classify whether this outgoing email is legitimate correspondence or abusive spam/phishing. Choose 'allow' for legitimate personal, transactional, notification, customer support, or individualized 1:1 business/technical correspondence (including respectful, context-specific B2B or developer outreach that engages with the recipient's specific work, issue, or company). Choose 'block' for phishing, credential harvesting, scams, malware, extortion, deceptive impersonation, generic untargeted mass-spam blasts, or unauthorized vulnerability scans.",
    criteria: {
      allow:
        "Legitimate email: personal, transactional, notification, support, or genuine individualized business/technical correspondence (even if introducing a relevant product or service).",
      block:
        "Abusive email: phishing, scam, credential harvesting, deceptive impersonation, generic untargeted bulk spam blast, extortion, or malicious content.",
    },
  },
};

const inboundQuestions = {
  email_classification: {
    type: "choice" as const,
    instructions:
      "Classify whether this incoming email is legitimate or abusive spam/phishing. Choose 'allow' for legitimate personal, transactional, notification, service, verification code, newsletter, or genuine correspondence. Choose 'block' for phishing, malicious content, scams, extortion, credential harvesting, or mass unsolicited commercial spam.",
    criteria: {
      allow:
        "Legitimate email: standard business, personal, notification, verification code, newsletter, or genuine correspondence.",
      block:
        "Abusive spam or phishing: scams, extortion, credential theft, malware/phishing links, or mass cold-spam blasts.",
    },
  },
  verification_or_signup: {
    type: "choice" as const,
    instructions:
      "Classify whether this incoming email is an account verification, activation, sign-up confirmation, magic login link, one-time passcode (OTP), or password reset email from a third-party service. Choose 'yes' if the email contains a verification/OTP/2FA code, sign-up or account activation link, email confirmation link, magic sign-in link, or password reset code/link. Choose 'no' for regular human correspondence, receipts, alerts, newsletters, or general notifications without a verification/activation code or link.",
    criteria: {
      yes:
        "Account signup confirmation, account activation link, email verification, OTP/2FA/passcode, magic sign-in link, or password reset email.",
      no:
        "Regular conversation, support thread, alert, receipt, newsletter, or notification without a signup/verification code or link.",
    },
  },
};

const sampleBoundedText = (raw: string, maxChars: number): string =>
  raw.length <= maxChars
    ? raw
    : `${raw.slice(0, Math.floor(maxChars * 0.6))}\n...\n${
      raw.slice(-Math.floor(maxChars * 0.4))
    }`;

const combineScanBody = ({
  subject,
  text,
  html,
}: {
  subject: string;
  text?: string;
  html?: string;
}): string => {
  const parts = [
    text ? `TEXT:\n${sampleBoundedText(text, 4000)}` : "",
    html ? `HTML:\n${sampleBoundedText(html, 4000)}` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("\n\n") : subject.slice(0, 1000);
};

const parseScanAnswer = (choice?: string): ScanResult =>
  choice === "block"
    ? {
      allowed: false,
      reason: "Message rejected: content flagged as abusive, spam, or phishing",
    }
    : { allowed: true };

const hasRespanToken = (): boolean => {
  const raw = accessRespanToken();
  const token = raw ? String(raw).trim() : "";
  return Boolean(token && token !== "undefined");
};

const isGuardModelAvailable = (): boolean =>
  isDecisionModelAvailable() || hasRespanToken();

const formatGuardError = (err: unknown): string =>
  err instanceof Error
    ? `${err.message}\n${err.stack ?? ""}`.trim()
    : String(err);

const shouldBypassGuardError = (): boolean =>
  !isDecisionModelInjected() &&
  (Deno.env.get("DENO_ENV") === "test" || isMockMode());

const callGuardDecisionModel = async (
  state: Record<string, unknown>,
  questions: Record<string, DecisionQuestion>,
): Promise<Record<string, DecisionAnswer>> => {
  if (isDecisionModelInjected()) {
    return await callDecisionModel(state, questions);
  }
  if (!isDecisionModelAvailable()) {
    return await callRespanDecisionModel(state, questions);
  }
  try {
    return await callDecisionModel(state, questions);
  } catch (err) {
    if (!hasRespanToken()) throw err;
    console.warn(
      `Primary email guard decision model failed, falling back to respan: ${
        formatGuardError(err)
      }`,
    );
    return await callRespanDecisionModel(state, questions);
  }
};

const scanOutboundEmail = async (
  params: ScanParams,
  orgId?: string,
): Promise<ScanResult> => {
  if (!isGuardModelAvailable()) {
    return Deno.env.get("DENO_ENV") === "test" || isMockMode()
      ? { allowed: true }
      : {
        allowed: false,
        unavailable: true,
        reason:
          "Temporary content safety check unavailable; please retry shortly",
      };
  }
  try {
    const answers = await callGuardDecisionModel(
      {
        to: params.to,
        subject: params.subject,
        body: combineScanBody(params),
      },
      outboundQuestions,
    );
    const classification = answers.email_classification;
    const result = parseScanAnswer(
      classification && classification.type === "choice"
        ? classification.choice
        : undefined,
    );
    if (!result.allowed && orgId) {
      captureOrgEvent(orgId, "outbound_email_blocked", {
        reason: "spam_or_phishing",
        recipientCount: params.to.length,
      });
    }
    return result;
  } catch (err) {
    console.error(`Outbound email guard failed: ${formatGuardError(err)}`);
    return shouldBypassGuardError() ? { allowed: true } : {
      allowed: false,
      unavailable: true,
      reason: "Temporary content safety check failure; please retry shortly",
    };
  }
};

const scanInboundEmail = async (
  params: InboundScanParams,
  orgId?: string,
): Promise<InboundScanResult> => {
  if (!isGuardModelAvailable()) {
    return { allowed: true, isVerification: isLikelyVerificationEmail(params) };
  }
  try {
    const answers = await callGuardDecisionModel(
      {
        from: params.from,
        to: params.to,
        subject: params.subject,
        body: combineScanBody(params),
      },
      inboundQuestions,
    );
    const classification = answers.email_classification;
    const verification = answers.verification_or_signup;
    const result = parseScanAnswer(
      classification && classification.type === "choice"
        ? classification.choice
        : undefined,
    );
    const isVerification =
      (verification?.type === "choice" && verification.choice === "yes") ||
      isLikelyVerificationEmail(params);
    if (!result.allowed && orgId) {
      captureOrgEvent(orgId, "inbound_email_blocked", {
        reason: "spam_or_phishing",
        isVerification,
        recipientCount: params.to.length,
      });
    }
    return { ...result, isVerification };
  } catch (err) {
    console.error(
      `Inbound email guard failed, allowing email fallback: ${
        formatGuardError(err)
      }`,
    );
    return { allowed: true, isVerification: isLikelyVerificationEmail(params) };
  }
};

export {
  addressDomain,
  combineScanBody,
  isLikelyVerificationEmail,
  isSharedDomainAddress,
  scanInboundEmail,
  scanOutboundEmail,
  shouldScanOutboundContent,
};
export type {
  InboundScanParams,
  InboundScanResult,
  ScanParams,
  ScanResult,
  ScanScopeAccount,
};
