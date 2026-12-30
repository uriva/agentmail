import { db, id } from "../db.ts";
import { captureOrgEvent } from "../services/posthog.ts";

export type ApiKeyScope = "read" | "read_write";

export const normalizeApiKeyScope = (raw: unknown): ApiKeyScope =>
  raw === "read" ? "read" : "read_write";

const parseRequestedScope = (raw: unknown): ApiKeyScope | null =>
  raw === undefined
    ? "read_write"
    : raw === "read" || raw === "read_write"
    ? raw
    : null;

const generateApiKey = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return (
    "am_" +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
};

const hashKey = async (key: string): Promise<string> => {
  const data = new TextEncoder().encode(key);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

export const createApiKey = async (
  req: Request,
  _params: Record<string, string>,
  _orgId: string,
): Promise<Response> => {
  // This endpoint uses InstantDB user token auth (not API key auth)
  // The orgId will be resolved from the user token inside main.ts
  // and passed as _orgId. But we also need the user-provided name.
  const body = await req.json();
  const name = body.name || "Default";
  const accountId: string | undefined = body.accountId;
  const scope = parseRequestedScope(body.scope);
  const orgId = _orgId;

  if (!scope) {
    return Response.json(
      { error: "scope must be 'read' or 'read_write'", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }

  if (!orgId) {
    return Response.json(
      { error: "No organization found", code: "NO_ORG" },
      { status: 400 },
    );
  }

  // If account-scoped, verify the account belongs to this org
  if (accountId) {
    const { accounts } = await db.query({
      accounts: {
        $: { where: { id: accountId, "organization.id": orgId } },
      },
    });
    if (accounts.length === 0) {
      return Response.json(
        { error: "Account not found in this organization", code: "NOT_FOUND" },
        { status: 404 },
      );
    }
  }

  const plainKey = generateApiKey();
  const keyHash = await hashKey(plainKey);
  const prefix = plainKey.slice(0, 10);

  const keyId = id();
  // deno-lint-ignore no-explicit-any
  const txOps: any[] = [
    db.tx.apiKeys[keyId]!.update({
      keyHash,
      prefix,
      name,
      scope,
      createdAt: Date.now(),
    }),
    db.tx.apiKeys[keyId]!.link({ organization: orgId }),
  ];

  if (accountId) {
    txOps.push(db.tx.apiKeys[keyId]!.link({ account: accountId }));
  }

  await db.transact(txOps);
  captureOrgEvent(orgId, "api_key_created", {
    org_id: orgId,
    ...(accountId ? { mailbox_id: accountId } : {}),
    scope,
  });

  return Response.json({
    data: {
      id: keyId,
      key: plainKey,
      prefix,
      name,
      scope,
      accountId: accountId ?? null,
      createdAt: Date.now(),
    },
  });
};

export const listApiKeys = async (
  _req: Request,
  _params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const { apiKeys } = await db.query({
    apiKeys: {
      $: { where: { "organization.id": orgId } },
      account: {},
    },
  });

  return Response.json({
    data: apiKeys.map((k) => ({
      id: k.id,
      prefix: k.prefix,
      name: k.name,
      scope: normalizeApiKeyScope(k.scope),
      accountId: k.account?.id ?? null,
      accountAddress: k.account?.address ?? null,
      createdAt: k.createdAt,
      lastUsedAt: k.lastUsedAt,
    })),
  });
};

export const createAccountApiKey = async (
  req: Request,
  params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const { accountId } = params;

  // Verify the account belongs to this org
  const { accounts } = await db.query({
    accounts: {
      $: { where: { id: accountId, "organization.id": orgId } },
    },
  });
  if (accounts.length === 0) {
    return Response.json(
      { error: "Account not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }

  let name = "Default";
  let rawScope: unknown = undefined;
  try {
    const body = await req.json();
    name = body.name || name;
    rawScope = body.scope;
  } catch {
    // empty body is fine
  }

  const scope = parseRequestedScope(rawScope);
  if (!scope) {
    return Response.json(
      { error: "scope must be 'read' or 'read_write'", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }

  const plainKey = generateApiKey();
  const keyHash = await hashKey(plainKey);
  const prefix = plainKey.slice(0, 10);

  const keyId = id();
  // deno-lint-ignore no-explicit-any
  const txOps: any[] = [
    db.tx.apiKeys[keyId]!.update({
      keyHash,
      prefix,
      name,
      scope,
      createdAt: Date.now(),
    }),
    db.tx.apiKeys[keyId]!.link({ organization: orgId }),
    db.tx.apiKeys[keyId]!.link({ account: accountId }),
  ];

  await db.transact(txOps);
  captureOrgEvent(orgId, "api_key_created", {
    org_id: orgId,
    mailbox_id: accountId,
    scope,
  });

  return Response.json({
    data: {
      id: keyId,
      key: plainKey,
      prefix,
      name,
      scope,
      accountId,
      createdAt: Date.now(),
    },
  });
};

export const deleteApiKey = async (
  _req: Request,
  params: Record<string, string>,
  orgId: string,
): Promise<Response> => {
  const { apiKeyId } = params;

  // Verify key belongs to this org
  const { apiKeys } = await db.query({
    apiKeys: {
      $: { where: { id: apiKeyId, "organization.id": orgId } },
    },
  });

  if (apiKeys.length === 0) {
    return Response.json(
      { error: "API key not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }

  await db.transact([db.tx.apiKeys[apiKeyId]!.delete()]);

  return Response.json({ data: { deleted: true } });
};
