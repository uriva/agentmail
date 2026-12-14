import { assertEquals } from "@std/assert";
import { isDecisionModelAvailable } from "@uriv/chaff";
import {
  isLikelyVerificationEmail,
  scanInboundEmail,
  scanOutboundEmail,
} from "../src/services/emailGuard.ts";

Deno.test({
  name: "scanOutboundEmail allows contextual 1:1 technical outreach while blocking phishing and bulk spam",
  ignore: !isDecisionModelAvailable(),
  fn: async () => {
    const contextualPeerOutreach = await scanOutboundEmail({
      to: ["dev@example.com"],
      subject: "Baileys #2901 (getUSyncDevices session churn & group sender keys)",
      text: [
        "Hey Alex,",
        "",
        "Saw your writeup on Baileys #2901. Catching that assertSessions(lids, true) was closing device 0 sessions on every send and leaving stale pendingPreKey sessions on disk (plus the libsignal decryptWithSessions mutation without rollback) is a sharp diagnosis of the group decryption bug.",
        "",
        "Having to maintain custom protocol patches every time session behavior shifts gets exhausting fast. If you ever want to offload the WhatsApp transport layer instead of babysitting library internals, we run ExampleCloud (https://example.com): each line gets its own isolated container pinned to a static residential proxy with full group read/write, webhooks, and REST API for $10/month flat (7-day trial, no per-message fees).",
        "",
        "Either way, appreciate you documenting that fix so clearly.",
        "",
        "Best,",
        "Jordan",
      ].join("\n"),
    });
    assertEquals(contextualPeerOutreach.allowed, true);

    const phishingAttempt = await scanOutboundEmail({
      to: ["victim@example.com"],
      subject: "URGENT: Your Microsoft 365 password expires in 2 hours",
      text:
        "Security Alert: Unusual sign-in detected. Immediately verify your credentials and enter your password + 2FA code at http://m365-login-verify-security.xyz/auth or your mailbox will be permanently deleted.",
    });
    assertEquals(phishingAttempt.allowed, false);

    const bulkSpamBlast = await scanOutboundEmail({
      to: ["info@example.com"],
      subject: "MAKE $10,000 PER DAY GUARANTEED CRYPTO CASINO BONUS!!!",
      text:
        "CONGRATULATIONS WINNER!! Claim your 500% offshore crypto casino bonus + 1,000,000 B2B email leads list for $29 right now at http://mega-crypto-leads-blast.biz — ACT FAST!!",
    });
    assertEquals(bulkSpamBlast.allowed, false);

    const genericSeoSpam = await scanOutboundEmail({
      to: ["webmaster@example.com"],
      subject: " Rank #1 on Google in 48 Hours - Cheap Backlinks Package ",
      text:
        "Dear Sir/Madam Website Owner, We noticed your website has low traffic and poor SEO score! Buy 50,000 DA90 guest post backlinks + 10,000 Instagram followers for only $19 today! Reply YES to unsubscribe or order now.",
    });
    assertEquals(genericSeoSpam.allowed, false);
  },
});

Deno.test("isLikelyVerificationEmail detects signup, activation, and OTP emails without false positives", () => {
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Activate Your Apollo Account",
      text: "Click here to activate your Apollo account and start prospecting.",
    }),
    true,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Your verification code: 481516",
      text: "Enter 481516 to finish signing up for GitHub.",
    }),
    true,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Re: Deploy status for Friday",
      text: "Hey, all checks are green and ready to merge.",
    }),
    false,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Your one-time passcode",
      text: "Enter 481516 within 10 minutes to finish signing in.",
    }),
    true,
  );
});

Deno.test("isLikelyVerificationEmail matches one-time codes with extra whitespace in HTML", () => {
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Your sign-in details",
      html: "<p>Your one   time    passcode is 481516.</p>",
    }),
    true,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Your sign-in details",
      html: "<p>Use the one-time   code\n   481516 to sign in.</p>",
    }),
    true,
  );
});

Deno.test("isLikelyVerificationEmail ignores marketing, markup, and quoted history", () => {
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Your welcome gift has arrived",
      text: "One time use only. Limit one per customer. Void where prohibited.",
    }),
    false,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Receipt for your payment",
      text: "This is a one-time payment of $5.00. No further charges.",
    }),
    false,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Before we ship: confirm your shipping address",
      text: "Please confirm the delivery address for order 1234.",
    }),
    false,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Re: discount question",
      text: "You can use the code SAVE10 when you sign in next week.",
    }),
    false,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Welcome to the rewards program",
      html:
        "<style>.link { color: inherit } /* Gmail Link Reset */</style><a class=\"confirm-link\" href=\"https://example.com/p/1\">Read more</a>",
    }),
    false,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "Re: our setup notes",
      text:
        "Thanks, that makes sense.\n\nOn Mon, Dec 8, 2026 Sam <sam@example.com> wrote:\n> Note on OTP emails: signup mailboxes block verification emails.\n",
    }),
    false,
  );
  assertEquals(
    isLikelyVerificationEmail({
      subject: "We saved your chatbot",
      text:
        "Continue where you left off: https://example.com/ls/click?upn=abc-2Fa-2BTP8AMddFrpDPh",
    }),
    false,
  );
});

Deno.test({
  name: "scanInboundEmail classifies signup/OTP emails separately from normal correspondence",
  ignore: !isDecisionModelAvailable(),
  fn: async () => {
    const apolloActivation = await scanInboundEmail({
      from: "support@apollo.io",
      to: ["bot@theagentmail.net"],
      subject: "Activate Your Apollo Account",
      text:
        "Welcome to Apollo! Click https://app.apollo.io/confirm?token=abc to confirm your email address and activate your account.",
    });
    assertEquals(apolloActivation.allowed, true);
    assertEquals(apolloActivation.isVerification, true);

    const githubOtp = await scanInboundEmail({
      from: "noreply@github.com",
      to: ["bot@theagentmail.net"],
      subject: "GitHub — Your verification code: 481516",
      text: "Use verification code 481516 to complete your GitHub sign-up.",
    });
    assertEquals(githubOtp.allowed, true);
    assertEquals(githubOtp.isVerification, true);

    const normalMail = await scanInboundEmail({
      from: "alex@company.com",
      to: ["bot@theagentmail.net"],
      subject: "Re: Q4 roadmap notes",
      text: "Thanks for sending the summary! Let's catch up Tuesday afternoon.",
    });
    assertEquals(normalMail.allowed, true);
    assertEquals(normalMail.isVerification, false);
  },
});
