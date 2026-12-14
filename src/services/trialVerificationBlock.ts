export const trialVerificationBlockedSubject =
  "[Verification email blocked on free trial]";
export const trialVerificationBlockedBody =
  "Verification, OTP, and account activation emails are blocked on free trial mailboxes. Keep this mailbox (releasing it does not reset the free trial), add a one-time $5 prepaid balance (card or USDC, 5 mailbox-months, never expires, no subscription) at https://theagentmail.net/app, then click Resend in your app.";

export const getTrialVerificationBlockInfo = (mailboxAddress: string) => ({
  reason: "trial_verification",
  mailbox: mailboxAddress,
  message:
    "This verification email was blocked because free trial mailboxes do not receive signup, OTP, or account activation emails.",
  unlockUrl: "https://theagentmail.net/app",
  nextStep: "Add a one-time $5 prepaid balance, then click Resend in your app.",
});
