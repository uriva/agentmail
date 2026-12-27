export const resendCooldownSeconds = 30;

export const phonePrefixHint =
  "Start with + and your country code (for example +1 for US/Canada or +44 for UK).";

const phoneFormatError =
  "Enter a valid international number starting with + and your country code (7–15 digits, e.g. +14155550199).";

const unsafeNextPattern = /\\|[\u0000-\u001f\u007f]|^[a-z]+:/i;
const validAppPathPattern = /^\/app(?:[/?#]|$)/;
const allowedPhoneCharsPattern = /^\+[\d\s().-]+$/;
const e164DigitsPattern = /^[1-9]\d{6,14}$/;

export const sanitizeNextPath = (raw: string | null | undefined): string => {
  const trimmed = (raw ?? "").trim();
  return validAppPathPattern.test(trimmed) &&
      !unsafeNextPattern.test(trimmed) &&
      !trimmed.includes("://")
    ? trimmed
    : "/app";
};

export const validatePhoneInput = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("+")) return phonePrefixHint;
  const digits = trimmed.replace(/\D/g, "");
  return allowedPhoneCharsPattern.test(trimmed) &&
      e164DigitsPattern.test(digits)
    ? null
    : phoneFormatError;
};
