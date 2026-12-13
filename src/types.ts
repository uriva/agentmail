export type MessageDirection = "inbound" | "outbound";

export type MessageStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "failed"
  | "received"
  | "spam"
  | "blocked";

export type AccountProvider = "resend" | "gmail";

export type CreateAccountInput = {
  readonly address: string;
  readonly displayName?: string;
  readonly provider?: AccountProvider;
  readonly dailySendCap?: number;
  readonly skipOutboundScan?: boolean;
};

export type UpdateAccountsInput = {
  readonly domains: readonly string[];
  readonly skipOutboundScan: boolean;
};

export type SendEmailInput = {
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly bcc?: readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
  readonly inReplyTo?: string;
  readonly references?: string;
  readonly attachments?: readonly AttachmentInput[];
};

export type AttachmentInput = {
  readonly filename: string;
  readonly contentType: string;
  readonly content: string; // base64 encoded
};

export type CreateWebhookInput = {
  readonly url: string;
  readonly secret?: string;
};

export type DomainDnsRecord = {
  readonly record: string;
  readonly name: string;
  readonly type: string;
  readonly value: string;
  readonly ttl?: string;
  readonly status?: string;
  readonly priority?: number;
};

export type CreateDomainInput = {
  readonly name: string;
};

export type InboundEmail = {
  readonly from: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly subject: string;
  readonly text?: string;
  readonly html?: string;
  readonly headers?: Record<string, string>;
  readonly messageId?: string;
  readonly inReplyTo?: string;
  readonly references?: string;
  readonly attachments?: readonly InboundAttachment[];
};

export type InboundAttachment = {
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  readonly content: string; // base64 encoded
};

export type ApiResponse<T> = {
  readonly data: T;
};

export type ApiError = {
  readonly error: string;
  readonly code: string;
};

export type RouteHandler = (
  req: Request,
  params: Record<string, string>,
  orgId: string,
) => Promise<Response>;

export type Route = {
  readonly method: string;
  readonly pattern: URLPattern;
  readonly handler: RouteHandler;
  readonly requiresAuth: boolean;
};
