import { coerce } from "gamla";
import { isMockMode } from "../db.ts";

const resendApiKey = () => coerce(Deno.env.get("RESEND_API_KEY"));
const baseUrl = "https://api.resend.com";
const emailDomain = Deno.env.get("EMAIL_DOMAIN") ??
  Deno.env.get("FORWARD_EMAIL_DOMAIN") ??
  "theagentmail.net";

const authHeader = () => `Bearer ${resendApiKey()}`;

type SendEmailParams = {
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly bcc?: readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
  readonly inReplyTo?: string;
  readonly references?: string;
  readonly replyTo?: string | readonly string[];
  readonly attachments?: readonly {
    readonly filename: string;
    readonly contentType?: string;
    readonly content: string;
  }[];
};

const sendEmail = async (params: SendEmailParams): Promise<unknown> => {
  if (
    (Deno.env.get("DENO_ENV") === "test" || isMockMode()) &&
    !Deno.env.get("RESEND_API_KEY")
  ) {
    if (isMockMode()) {
      console.log(
        `[mock-resend] Outbound email from=${params.from} to=${
          params.to.join(",")
        } subject=${JSON.stringify(params.subject)}`,
      );
    }
    return { id: `mock-${crypto.randomUUID()}` };
  }
  const res = await fetch(`${baseUrl}/emails`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: params.from,
      to: params.to,
      ...(params.replyTo && { reply_to: params.replyTo }),
      ...(params.cc && { cc: params.cc }),
      ...(params.bcc && { bcc: params.bcc }),
      subject: params.subject,
      text: params.text || params.html || params.subject || " ",
      ...(params.html && { html: params.html }),
      ...((params.inReplyTo || params.references) && {
        headers: {
          ...(params.inReplyTo && { "In-Reply-To": params.inReplyTo }),
          ...(params.references && { "References": params.references }),
        },
      }),
      ...(params.attachments && {
        attachments: params.attachments.map((a) => ({
          filename: a.filename,
          content: a.content,
          ...(a.contentType && { content_type: a.contentType }),
        })),
      }),
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    console.error("[resend] Email send failed:", res.status, body);
    throw {
      status: res.status >= 400 && res.status < 500 ? res.status : 502,
      error: "Email delivery provider error",
      code: "EMAIL_PROVIDER_ERROR",
    };
  }
  return res.json();
};

export { emailDomain, sendEmail };
export type { SendEmailParams };
