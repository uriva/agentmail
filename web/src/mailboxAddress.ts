export const defaultEmailDomain = "theagentmail.net";

export const reservedMailboxKeywords: readonly string[] = [
  "meta",
  "facebook",
  "instagram",
  "whatsapp",
  "google",
  "microsoft",
  "apple",
  "amazon",
  "paypal",
  "stripe",
  "support",
  "security",
  "admin",
  "administrator",
  "postmaster",
  "hostmaster",
  "webmaster",
  "abuse",
  "dmarc",
  "noreply",
  "no-reply",
  "mailer-daemon",
  "root",
  "noc",
  "notifications",
  "notification",
  "info",
  "sales",
  "legal",
  "privacy",
  "agentmail",
  "theagentmail",
  "billing",
  "verification",
  "official",
  "helpdesk",
  "service",
  "system",
  "alert",
  "verify",
  "uri",
];

const validLocalPartPattern = /^[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?$/;

export type MailboxValidationResult =
  | { readonly ok: true; readonly address: string }
  | { readonly ok: false; readonly error: string };

const splitAddressParts = (
  trimmed: string,
  selectedDomain: string,
): readonly [string, string] => {
  const atIndex = trimmed.indexOf("@");
  return atIndex === -1
    ? [trimmed, selectedDomain]
    : [trimmed.slice(0, atIndex), trimmed.slice(atIndex + 1)];
};

const findReservedKeyword = (value: string): string | undefined => {
  const normalized = value.trim().toLowerCase();
  return normalized
    ? reservedMailboxKeywords.find((kw) => normalized.includes(kw))
    : undefined;
};

export const validateMailboxDraft = ({
  rawAddress,
  displayName,
  selectedDomain,
  verifiedCustomDomains,
  isAdmin,
}: {
  readonly rawAddress: string;
  readonly displayName: string;
  readonly selectedDomain: string;
  readonly verifiedCustomDomains: readonly string[];
  readonly isAdmin: boolean;
}): MailboxValidationResult => {
  const trimmed = rawAddress.trim().toLowerCase();
  if (!trimmed) return { ok: false, error: "Enter a mailbox name." };

  const [localPart, domainPart] = splitAddressParts(trimmed, selectedDomain);
  if (!domainPart) {
    return {
      ok: false,
      error:
        "Remove the trailing @ and enter just the mailbox name (e.g. my-agent).",
    };
  }

  const isAllowedDomain = domainPart === defaultEmailDomain ||
    verifiedCustomDomains.includes(domainPart);
  if (!isAllowedDomain) {
    return {
      ok: false,
      error:
        `External domains like @${domainPart} can't be created here. Enter just the mailbox name for @${defaultEmailDomain}, or verify a custom domain below.`,
    };
  }

  if (!validLocalPartPattern.test(localPart) || localPart.includes("..")) {
    return {
      ok: false,
      error:
        "Use lowercase letters, numbers, dots, hyphens, or underscores (no spaces or consecutive dots).",
    };
  }

  const isCustomDomain = domainPart !== defaultEmailDomain;
  if (!isAdmin && !isCustomDomain) {
    const reservedLocal = findReservedKeyword(localPart);
    if (reservedLocal) {
      return {
        ok: false,
        error:
          `"${reservedLocal}" is reserved on @${defaultEmailDomain}. Try a different mailbox name like my-agent.`,
      };
    }
    const reservedDisplay = findReservedKeyword(displayName);
    if (reservedDisplay) {
      return {
        ok: false,
        error:
          `Display name cannot contain reserved word "${reservedDisplay}" on @${defaultEmailDomain}.`,
      };
    }
  }

  return { ok: true, address: `${localPart}@${domainPart}` };
};
