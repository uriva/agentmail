export const ownSignupDomain = "theagentmail.net";

const blockedSignupDomainList: readonly string[] = [
  ownSignupDomain,
  "mailinator.com",
  "mailinator.net",
  "mailinator.org",
  "mailinator2.com",
  "mailinater.com",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamail.de",
  "guerrillamail.biz",
  "guerrillamailblock.com",
  "grr.la",
  "sharklasers.com",
  "spam4.me",
  "pokemail.net",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net",
  "10minutemail.com",
  "10minutemail.net",
  "temp-mail.org",
  "temp-mail.io",
  "tempmail.com",
  "tempmail.net",
  "tempmailo.com",
  "tmpmail.org",
  "tmpmail.net",
  "throwaway.email",
  "throwawaymail.com",
  "trashmail.com",
  "trashmail.net",
  "trashmail.me",
  "dispostable.com",
  "maildrop.cc",
  "getnada.com",
  "nada.email",
  "mohmal.com",
  "mailnesia.com",
  "burnermail.io",
  "mintemail.com",
  "fakeinbox.com",
  "emailondeck.com",
  "getairmail.com",
  "inboxbear.com",
  "moakt.com",
  "mytemp.email",
  "tempr.email",
  "discard.email",
  "tempail.com",
  "harakirimail.com",
  "dropmail.me",
  "mailsac.com",
  "mailcatch.com",
  "mailnull.com",
  "mailexpire.com",
  "meltmail.com",
  "spamgourmet.com",
  "spambox.us",
  "spambog.com",
  "spambog.de",
  "spambog.ru",
  "tempinbox.com",
  "tempemail.net",
  "emailfake.com",
  "generator.email",
  "minuteinbox.com",
  "crazymailing.com",
  "jetable.org",
  "wegwerfmail.de",
  "wegwerfmail.net",
  "wegwerfmail.org",
  "example.com",
  "example.org",
  "example.net",
];

export const blockedSignupDomains: ReadonlySet<string> = new Set(
  blockedSignupDomainList,
);

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const matchesDomain = (domain: string, target: string): boolean =>
  domain === target || domain.endsWith(`.${target}`);

export const extractEmailDomain = (email: string): string => {
  const trimmed = email.trim().toLowerCase();
  if (!emailPattern.test(trimmed)) return "";
  const domain = trimmed.split("@")[1] ?? "";
  return domain.split(".").every((label) => label.length > 0) ? domain : "";
};

export const isOwnSignupDomain = (domain: string): boolean =>
  Boolean(domain) && matchesDomain(domain, ownSignupDomain);

export const isBlockedSignupDomain = (domain: string): boolean =>
  !domain ||
  blockedSignupDomainList.some((blocked) => matchesDomain(domain, blocked));

export const validateSignupEmail = (email: string): string | null => {
  const domain = extractEmailDomain(email);
  if (!domain) return "Please enter a valid email address";
  if (isOwnSignupDomain(domain)) {
    return "Please sign in with an external email, not an @theagentmail.net address";
  }
  if (isBlockedSignupDomain(domain)) {
    return "Disposable email addresses aren't supported. Use your work or personal email.";
  }
  return null;
};
