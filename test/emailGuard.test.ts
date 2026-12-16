import { assertEquals } from "@std/assert";
import {
  injectDecisionModel,
  injectGeminiDecisionToken,
  injectGeminiDecisionUrl,
  injectRespanToken,
  injectRespanUrl,
  isDecisionModelAvailable,
} from "@uriv/chaff";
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

    const anomalisaAlert = await scanOutboundEmail({
      to: ["uri.valevski@gmail.com"],
      subject: "[agent-fomo] Percentage Spike: Agent Tool Call",
      text: [
        "Anomalies:",
        "",
        "  Agent Tool Call ▂▁▂█▁▂▃▂▁▁▁▂▁▁▁▁▁▁▁▁▁▁▁▁▂▂▁▂▂[▄] in Wed Dec 16, 4pm–5pm UTC — expected 18.07, got 104",
        "    Percentage Spike (4.76)",
        "    Helpful? Good: https://anomalisa.uriv.me/feedback?token=f812d588-be93-4fee-9334-0516fa08e49b&vote=good | Bad: https://anomalisa.uriv.me/feedback?token=f812d588-be93-4fee-9334-0516fa08e49b&vote=bad",
        "    Create GitHub issue: https://anomalisa.uriv.me/investigate?token=f812d588-be93-4fee-9334-0516fa08e49b",
      ].join("\n"),
      html: `
    <style>
      @media only screen and (max-width: 600px) {
        .email-container {
          padding: 12px !important;
        }
        .email-card {
          border-radius: 8px !important;
        }
        .email-header {
          padding: 16px !important;
        }
        .email-body {
          padding: 16px !important;
        }
        .sparkline {
          font-size: 11px !important;
        }
        .feedback-row {
          display: block !important;
        }
        .feedback-label {
          display: block !important;
          width: 100% !important;
          padding-bottom: 8px !important;
          text-align: left !important;
        }
        .feedback-actions {
          display: block !important;
          width: 100% !important;
          text-align: left !important;
          white-space: nowrap !important;
        }
        .feedback-btn {
          display: inline-block !important;
          text-align: center !important;
          vertical-align: middle !important;
        }
      }
    </style>
    <div class="email-container" style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 24px; min-height: 100%;">
      <div class="email-card" style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);">
        <!-- Header -->
        <div class="email-header" style="background-color: #0f172a; padding: 24px; color: #ffffff; text-align: left;">
          <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: #94a3b8; margin-bottom: 4px;">anomalisa alert</div>
          <h1 style="margin: 0; font-size: 20px; font-weight: 700; color: #ffffff; line-height: 1.2;">
            agent-fomo: Anomaly Detected
          </h1>
        </div>
        
        <!-- Body -->
        <div class="email-body" style="padding: 24px; background-color: #ffffff;">
          
    <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 16px; background-color: #ffffff; text-align: left;">
      <div style="margin-bottom: 12px;">
        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: #64748b; margin-bottom: 2px;">Event</div>
        <div style="font-size: 16px; font-weight: 600; color: #0f172a; word-break: break-all; overflow-wrap: break-word;">Agent Tool Call</div>
        
    <div style="margin-top: 6px; word-break: break-all; overflow-wrap: break-word;">
      <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: #64748b; margin-bottom: 4px;">History (30h)</div>
      <span class="sparkline" style="font-family:monospace;font-size:11px;white-space:nowrap;display:inline-block;"><span style="color:#cbd5e0;">▂▁▂█▁▂▃▂▁▁▁▂▁▁▁▁▁▁▁▁▁▁▁▁▂▂▁▂▂</span><span style="color:#e53e3e;">▄</span><span style="color:#cbd5e0;"></span></span>
    </div>
      </div>

      <div style="background-color: #f8fafc; border-radius: 6px; padding: 12px; margin-bottom: 12px;">
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="padding: 0; vertical-align: top;">
              <div style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: #64748b; margin-bottom: 2px;">Bucket (UTC)</div>
              <div style="font-size: 13px; color: #334155; word-break: break-all; overflow-wrap: break-word;">Wed Dec 16, 4pm–5pm UTC</div>
            </td>
            <td style="padding: 0 8px; vertical-align: top; text-align: right; width: 70px;">
              <div style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: #64748b; margin-bottom: 2px;">Expected</div>
              <div style="font-size: 13px; font-family: monospace; color: #475569;">18.07</div>
            </td>
            <td style="padding: 0; vertical-align: top; text-align: right; width: 70px;">
              <div style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: #64748b; margin-bottom: 2px;">Actual</div>
              <div style="font-size: 13px; font-family: monospace; font-weight: 600; color: #0f172a;">104</div>
            </td>
          </tr>
        </table>
      </div>

      <div>
        <div style="font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: #64748b; margin-bottom: 4px;">Alerts / Metrics</div>
        <div style="font-size: 13px; color: #334155; line-height: 1.4; word-break: break-all; overflow-wrap: break-word;">
          
    <div style="margin-bottom: 8px; line-height: 1.5;">
      <span style="display: inline-block; padding: 2px 6px; font-size: 11px; font-weight: 600; border-radius: 4px; background-color: #ecfdf5; color: #047857; margin-right: 6px; vertical-align: middle;">▲ Uptick</span>
      <span style="font-weight:600; vertical-align: middle; color: #0f172a;">Percentage Spike</span><span style="color: #64748b; vertical-align: middle;"> (4.76)</span>
      
    </div>
        </div>
      </div>
      
      <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid #f1f5f9;">
        <table class="feedback-table" style="width: 100%; border-collapse: collapse;">
          <tr class="feedback-row">
            <td class="feedback-label" style="padding: 0; vertical-align: middle; font-size: 12px; color: #64748b; font-weight: 500;">Was this alert helpful?</td>
            <td class="feedback-actions" style="padding: 0; vertical-align: middle; text-align: right; white-space: nowrap;"><a class="feedback-btn feedback-btn-good" href="https://anomalisa.uriv.me/feedback?token=f812d588-be93-4fee-9334-0516fa08e49b&vote=good" style="display: inline-block; padding: 5px 12px; font-size: 12px; font-weight: 600; line-height: 1.4; border-radius: 6px; text-decoration: none; white-space: nowrap; vertical-align: middle; box-sizing: border-box; color: #047857; background-color: #ecfdf5; border: 1px solid #a7f3d0; margin-right: 6px;">Good alert</a><a class="feedback-btn feedback-btn-bad" href="https://anomalisa.uriv.me/feedback?token=f812d588-be93-4fee-9334-0516fa08e49b&vote=bad" style="display: inline-block; padding: 5px 12px; font-size: 12px; font-weight: 600; line-height: 1.4; border-radius: 6px; text-decoration: none; white-space: nowrap; vertical-align: middle; box-sizing: border-box; color: #b91c1c; background-color: #fef2f2; border: 1px solid #fecaca;">Bad alert</a></td>
          </tr>
        </table>
      </div>
      
      <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid #f1f5f9;">
        <table class="feedback-table" style="width: 100%; border-collapse: collapse;">
          <tr class="feedback-row">
            <td class="feedback-label" style="padding: 0; vertical-align: middle; font-size: 12px; color: #64748b; font-weight: 500;">Track on GitHub</td>
            <td class="feedback-actions" style="padding: 0; vertical-align: middle; text-align: right; white-space: nowrap;"><a class="feedback-btn feedback-btn-agent" href="https://anomalisa.uriv.me/investigate?token=f812d588-be93-4fee-9334-0516fa08e49b" style="display: inline-block; padding: 5px 12px; font-size: 12px; font-weight: 600; line-height: 1.4; border-radius: 6px; text-decoration: none; white-space: nowrap; vertical-align: middle; box-sizing: border-box; color: #1d4ed8; background-color: #eff6ff; border: 1px solid #bfdbfe;">Create GitHub issue</a></td>
          </tr>
        </table>
      </div>
    </div>
          
          <!-- Footer info -->
          <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #f1f5f9; font-size: 12px; color: #64748b; line-height: 1.5; text-align: left;">
            <p style="margin: 0 0 6px 0;"><strong>Expected</strong> is the hourly baseline calculated using running historical data.</p>
            <p style="margin: 0 0 6px 0;"><strong>Actual</strong> is the recorded count during this hour.</p>
            <p style="margin: 0;"><strong>Score (Z)</strong> indicates how many standard deviations the count is from the mean baseline.</p>
          </div>
        </div>
      </div>
    </div>`,
    });
    assertEquals(anomalisaAlert.allowed, true);
  },
});

Deno.test("scanOutboundEmail falls back to Respan when Gemini fails with unsupported location", async () => {
  const counts = { gemini: 0, respan: 0 };
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (req) => {
      await req.body?.cancel();
      const { pathname } = new URL(req.url);
      if (pathname === "/gemini") {
        counts.gemini += 1;
        return Response.json(
          {
            error: {
              code: 400,
              message: "User location is not supported for the API use.",
              status: "FAILED_PRECONDITION",
            },
          },
          { status: 400 },
        );
      }
      if (pathname === "/respan") {
        counts.respan += 1;
        return Response.json({
          answers: {
            email_classification: { type: "choice", choice: "allow" },
          },
        });
      }
      return new Response("Not found", { status: 404 });
    },
  );
  const baseUrl = `http://127.0.0.1:${server.addr.port}`;
  try {
    const result = await injectGeminiDecisionUrl(`${baseUrl}/gemini`)(() =>
      injectGeminiDecisionToken("test-gemini-key")(() =>
        injectRespanUrl(`${baseUrl}/respan`)(() =>
          injectRespanToken("test-respan-key")(() =>
            scanOutboundEmail({
              to: ["uri.valevski@gmail.com"],
              subject:
                `[agent-fomo] Percentage Spike: Agent Tool Call (${crypto.randomUUID()})`,
              text: "Anomalies: Agent Tool Call expected 18.07, got 104",
            })
          )()
        )()
      )()
    )();
    assertEquals(counts.gemini, 1);
    assertEquals(counts.respan, 1);
    assertEquals(result, { allowed: true });
  } finally {
    await server.shutdown();
  }
});

Deno.test("scanOutboundEmail marks guard failures as unavailable rather than spam", async () => {
  const result = await injectDecisionModel(() =>
    Promise.reject(
      new Error("User location is not supported for the API use."),
    )
  )(() =>
    scanOutboundEmail({
      to: ["uri.valevski@gmail.com"],
      subject: "[agent-fomo] Percentage Spike: Agent Tool Call",
      text: "Anomalies: Agent Tool Call expected 18.07, got 104",
    })
  )();
  assertEquals(result, {
    allowed: false,
    unavailable: true,
    reason: "Temporary content safety check failure; please retry shortly",
  });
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
