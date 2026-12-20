/**
 * Cloudflare Artifacts connector core.
 *
 * Port of the meall-supabase connector pattern: owner-only plaintext credential
 * storage in pack-private data, credential-redacted bounded responses, stable
 * request_id receipts with in_flight/uncertain states and no automatic retries.
 *
 * Verified against the Cloudflare Artifacts REST API reference
 * (developers.cloudflare.com/artifacts/api/rest-api/, Dec 2026):
 * - Base: https://api.cloudflare.com/client/v4/accounts/{account_id}/artifacts[/namespaces/{ns}]
 * - Auth: Authorization: Bearer <Cloudflare API token>
 * - Standard Cloudflare v4 JSON envelope: {result, success, errors, messages}
 */
import { mkdir, open, rename, rm, lstat } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";

export const ARTIFACTS_ORIGIN = "https://api.cloudflare.com";
export const DEFAULT_NAMESPACE = "default";
export const MAX_RESPONSE = 96 * 1024;

const sensitive = /^(?:.*(?:password|secret|token|authorization|api[_-]?key|private[_-]?key|client[_-]?secret).*|key|access_key|refresh_key|credentials?|connection_string|dsn)$/i;
/** Repo tokens minted by Artifacts carry an `art_v2_` prefix; JWTs start with `eyJ`. */
const tokenish = /\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|art_v2_[A-Za-z0-9]+)\b/g;

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** Redact credentials and sensitive fields from any value bound for tool output. */
export function redact(value: unknown, credentials: string[] = []): unknown {
  if (typeof value === "string") {
    let text = value.replace(tokenish, "[REDACTED]");
    for (const credential of credentials) if (credential) text = text.split(credential).join("[REDACTED]");
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, credentials));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) =>
      [key, sensitive.test(key) ? "[REDACTED]" : redact(item, credentials)]));
  }
  return value;
}

/** Cloudflare API tokens are 40+ unreserved characters; repo tokens (art_v2_…) are not control-plane credentials. */
export function validateCredential(secret: string): void {
  check(typeof secret === "string" && secret.length >= 30 && secret.length < 4_000 && !/\s/.test(secret),
    "Invalid credential format");
  check(!secret.startsWith("art_v2_"), "That is a repo-scoped git token, not a Cloudflare API token; use the account API token from the Cloudflare dashboard");
}

export function safeId(value: string): string {
  check(/^[A-Za-z0-9_-]{1,100}$/.test(value), "request_id must be 1-100 letters, digits, _ or -");
  return value;
}

/** Control-plane namespace names: Cloudflare allows 1-32 lowercase alphanumerics, `_` and `-`. */
export function namespace(value = DEFAULT_NAMESPACE): string {
  check(/^[A-Za-z0-9_-]{1,32}$/.test(value), "Invalid namespace name");
  return value;
}

/** Artifacts repo names follow the same charset as namespaces. */
export function repoName(value: string): string {
  check(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(value), "Invalid repo name");
  return value;
}

async function directory(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  check(stat.isDirectory() && !stat.isSymbolicLink() && (stat.mode & 0o077) === 0 && stat.uid === process.getuid?.(),
    "Pack storage must be an owner-only directory");
}

async function load(filename: string): Promise<any> {
  let file;
  try {
    file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await file.stat();
    check(stat.isFile() && stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0,
      "Unsafe private file permissions/owner");
    const raw = await file.readFile("utf8");
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error("Private connector file is corrupt; operator recovery required");
    }
  } catch (error: any) {
    if (error?.code === "ENOENT") return undefined;
    throw error;
  } finally {
    if (file) await file.close();
  }
}

async function save(filename: string, value: unknown, exclusive = false): Promise<void> {
  const target = exclusive ? filename : `${filename}.${randomUUID()}.tmp`;
  const file = await open(target, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(value));
    await file.sync();
  } finally {
    await file.close();
  }
  if (!exclusive) await rename(target, filename);
  const dir = await open(path.dirname(filename), "r");
  try {
    await dir.sync();
  } finally {
    await dir.close();
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("body must contain valid JSON");
  }
}

export interface Prepared {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  requestId?: string;
  fingerprint: string;
  review: Record<string, unknown>;
}

export const REQUEST_METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;

/**
 * Build a verified control-plane request. Paths are absolute API paths under
 * /client/v4/accounts/{account_id}/artifacts; encoded/traversal paths are forbidden.
 */
export function prepare(args: {
  path: string;
  method?: string;
  namespace?: string;
  account_id: string;
  body?: string;
  request_id?: string;
  write?: boolean;
}, credential: { accountId: string }): Prepared {
  const method = (args.write ? args.method ?? "POST" : "GET").toUpperCase();
  check((REQUEST_METHODS as readonly string[]).includes(method), "Unsupported HTTP method");
  const accountId = /^[a-f0-9]{32}$/i.test(args.account_id) ? args.account_id : "";
  check(Boolean(accountId), "Invalid Cloudflare account id (expected 32 hex characters)");
  const endpoint = args.path;
  check(typeof endpoint === "string" && endpoint.startsWith("/") && !endpoint.startsWith("//") && !/[\\\r\n\0#]/.test(endpoint),
    "Use an absolute API path, not a URL");
  const [rawPath, query] = endpoint.split("?");
  const decoded = decodeURIComponent(rawPath);
  check(!decoded.includes("//") && !decoded.split("/").some((part) => part === "." || part === "..") && !/%(?:2e|2f|5c)/i.test(decoded),
    "Encoded/traversal paths are forbidden");
  check(decoded.startsWith(`/client/v4/accounts/${credential.accountId}/artifacts/`),
    "Artifacts paths must start /client/v4/accounts/<account_id>/artifacts/");
  for (const pair of new URLSearchParams(query ?? "").keys()) {
    check(!sensitive.test(pair), "Do not put credentials in URL query parameters");
  }
  const url = `${ARTIFACTS_ORIGIN}${endpoint}`;
  const text = args.body ?? "";
  check(Buffer.byteLength(text) <= 2 * 1024 * 1024, "Request body exceeds 2 MiB");
  check(method === "GET" || text === "" || method === "POST" || method === "PATCH" || method === "PUT",
    "DELETE cannot have a body");
  if (text) parseJson(text);
  const headers: Record<string, string> = {};
  if (text) headers["content-type"] = "application/json";
  const requestId = args.write ? safeId(args.request_id ?? "") : undefined;
  const fingerprint = hash(JSON.stringify({ method, url, headers, text, accountId: credential.accountId }));
  return {
    method,
    url,
    headers,
    body: text || undefined,
    requestId,
    fingerprint,
    review: {
      method,
      url: redact(url),
      body: text ? redact(parseJson(text)) : null,
      sha256: fingerprint,
    },
  };
}

/** Read at most MAX_RESPONSE bytes of a response body; anything larger is an error, not a truncation. */
export async function boundedResponse(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  let total = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_RESPONSE) {
        await reader.cancel();
        throw new Error("Response exceeds 96 KiB; narrow the query or paginate. For a mutation reconcile before retrying.");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface ConnectorDeps {
  dataDir: string;
  ask: (spec: { title: string; prompt: string; secret: boolean; choices?: string[] }, scope?: any) => Promise<string>;
  transport?: typeof fetch;
}

/** Extract the human-readable Cloudflare v4 error message from a response body. */
export function envelopeErrors(data: unknown): string {
  if (data && typeof data === "object" && Array.isArray((data as any).errors) && (data as any).errors.length > 0) {
    return (data as any).errors.map((e: any) => e?.message ?? String(e?.code ?? "error")).join("; ");
  }
  return "request failed";
}

export function createConnector({ dataDir, ask, transport = fetch }: ConnectorDeps) {
  const root = path.join(dataDir, "connector");
  const vault = path.join(root, "credentials");
  const receipts = path.join(root, "receipts");
  const reviews = path.join(root, "reviews");

  async function init(): Promise<void> {
    await directory(root);
    await directory(vault);
    await directory(receipts);
    await directory(reviews);
  }

  async function credential(): Promise<{ secret: string; accountId: string; namespace: string; revision?: string; storedAt?: string }> {
    await init();
    const value = await load(path.join(vault, "credential.json"));
    check(value?.secret, "No Cloudflare credential. Use cfart_connect first.");
    return value;
  }

  async function receipt(id: string, view?: string) {
    await init();
    check(view === undefined || view === "request", "view must be request or omitted");
    return (await load(path.join(view === "request" ? reviews : receipts, `${safeId(id)}.json`))) ?? { state: "not_found" };
  }

  return {
    async status() {
      await init();
      const stored = await load(path.join(vault, "credential.json"));
      return {
        provider: "cloudflare-artifacts",
        configured: Boolean(stored?.secret),
        accountId: stored?.accountId,
        namespace: stored?.namespace ?? DEFAULT_NAMESPACE,
        storedAt: stored?.storedAt,
        authentication: "Not checked; use a read request to verify permissions",
      };
    },
    receipt,
    async disconnect(_args: unknown, scope?: any) {
      await init();
      const answer = await ask({
        title: "Disconnect Cloudflare Artifacts",
        prompt: "Remove this locally stored Cloudflare API token. The token is not revoked at Cloudflare; operation receipts are retained for reconciliation. Revoke it in the Cloudflare dashboard separately if needed.",
        secret: false,
        choices: ["Remove local credential", "Cancel"],
      }, scope);
      check(answer === "Remove local credential", "Operator declined; credential unchanged");
      scope?.signal?.throwIfAborted();
      await rm(path.join(vault, "credential.json"), { force: true });
      return { provider: "cloudflare-artifacts", configured: false, remote_token_revoked: false };
    },
    async connect(args: { account_id: string; namespace?: string }, scope?: any) {
      await init();
      const accountId = String(args.account_id ?? "").trim();
      check(/^[a-f0-9]{32}$/i.test(accountId), "Invalid Cloudflare account id (expected 32 hex characters)");
      const ns = namespace((args.namespace ?? DEFAULT_NAMESPACE).trim());
      const secret = (await ask({
        title: `Connect Cloudflare Artifacts: account ${accountId}`,
        prompt: `Enter the Cloudflare API token with Artifacts Read and Edit permission. Stored owner-only in this pack's private data directory (not encrypted at rest); it will not be returned to the model. Existing credential will be replaced. Use a least-privilege token.`,
        secret: true,
      }, scope)).trim();
      validateCredential(secret);
      await save(path.join(vault, "credential.json"), {
        secret,
        accountId,
        namespace: ns,
        revision: randomUUID(),
        storedAt: new Date().toISOString(),
      });
      return { provider: "cloudflare-artifacts", account_id: accountId, namespace: ns, configured: true, authentication: "Not checked; verify with a read request" };
    },
    /** One control-plane request. Writes carry stable request_id receipts and operator confirmation.
     *  opts.rawToken additionally returns the unredacted provider result.token directly to the
     *  caller (as `token`) for mint flows like git read/write tokens; the durable receipt and the
     *  redacted `data` field stay redacted either way. */
    async request(args: any, scope?: any, write = false, opts?: { rawToken?: boolean }): Promise<Record<string, unknown>> {
      scope?.signal?.throwIfAborted();
      const stored = await credential();
      const secret = stored.secret;
      const credentialRevision = stored.revision ?? hash(secret);
      const spec = prepare({ ...args, account_id: stored.accountId, namespace: args.namespace ?? stored.namespace, write }, stored);
      const fingerprint = hash(`${spec.fingerprint}:${credentialRevision}`);
      spec.fingerprint = fingerprint;
      (spec.review as any).sha256 = fingerprint;
      const file = write ? path.join(receipts, `${spec.requestId}.json`) : undefined;
      if (write) {
        const existing = await load(file!);
        if (existing) {
          check(existing.fingerprint === fingerprint, "request_id already belongs to different request bytes");
          if (existing.state === "completed") return { ...existing.result, receipt_reused: true };
          throw new Error("Previous request may have executed. Inspect receipt and provider state; never blindly resend. Use a new request_id only after reconciliation and new approval.");
        }
        const action = String(args.action_summary ?? `Send this ${spec.method} request to Cloudflare Artifacts.`).slice(0, 220);
        const expected = String(args.expected_result ?? "A provider response; success still needs verification.").slice(0, 220);
        const reviewFile = path.join(reviews, `${spec.requestId}.json`);
        const priorReview = await load(reviewFile);
        check(!priorReview || priorReview.sha256 === fingerprint, "request_id already belongs to different request bytes");
        if (!priorReview) await save(reviewFile, { ...(redact(spec.review, [secret]) as Record<string, unknown>), action_summary: redact(action, [secret]), expected_result: redact(expected, [secret]) }, true);
        const answer = await ask({
          title: "Cloudflare Artifacts approval",
          prompt: `Do: ${redact(action, [secret])}\nExpect: ${redact(expected, [secret])}\nTarget: ${spec.method} ${redact(spec.url, [secret])}\nRequest: ${spec.requestId} · SHA256 ${fingerprint}\nFull request: cfart_receipt with view=request. Approval covers this exact request only.`,
          secret: false,
          choices: ["Approve this request", "Cancel"],
        }, scope);
        check(answer === "Approve this request", "Operator declined; no API request sent");
        scope?.signal?.throwIfAborted();
        const current = await credential();
        check((current.revision ?? hash(current.secret)) === credentialRevision, "Credential changed during approval; no API request sent. Review again.");
        await save(file!, { state: "in_flight", fingerprint, provider: "cloudflare-artifacts", method: spec.method, startedAt: new Date().toISOString() }, true);
      }
      try {
        const response = await transport(spec.url, {
          method: spec.method,
          headers: { ...spec.headers, authorization: `Bearer ${secret}` },
          body: spec.body,
          redirect: "error",
          signal: (scope?.signal ? AbortSignal.any([AbortSignal.timeout(60_000), scope.signal]) : AbortSignal.timeout(60_000)) as AbortSignal,
        });
        const text = await boundedResponse(response);
        let data: unknown = text;
        try {
          data = JSON.parse(text);
        } catch {
          /* non-JSON body: keep raw text */
        }
        const result: Record<string, unknown> = {
          ok: response.ok,
          status: response.status,
          success: !response.ok ? false : (data as any)?.success !== false,
          errors: (data as any)?.errors ?? [],
          data: redact(data, [secret]),
        };
        if (!response.ok) result.provider_error = envelopeErrors(data);
        if (write) result.receipt = spec.requestId;
        if (write) await save(file!, { state: "completed", fingerprint, result, completedAt: new Date().toISOString() });
        // Attach the raw token only after the redacted receipt is persisted, so mint flows get a
        // usable secret while receipts and the redacted data field never contain it.
        if (opts?.rawToken && response.ok) {
          const rawToken = (data as any)?.result?.token;
          if (rawToken !== undefined) result.token = rawToken;
        }
        return result;
      } catch {
        if (write) await save(file!, { state: "uncertain", fingerprint, message: "Network, cancellation, response-size or receipt failure; reconcile provider state before a new request." });
        throw new Error(write
          ? "API outcome uncertain; inspect receipt and reconcile provider state before retrying."
          : "API read failed (network, cancellation or response limit). Narrow the query and check connectivity.");
      }
    },
  };
}

export type Connector = ReturnType<typeof createConnector>;
