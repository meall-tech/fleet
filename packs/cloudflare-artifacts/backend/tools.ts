/**
 * High-level Cloudflare Artifacts tool logic.
 *
 * Each function maps tool arguments to the documented REST endpoint
 * (developers.cloudflare.com/artifacts/api/rest-api/) as a plan that the
 * backend executes through the connector's confirmed, receipt-covered
 * request path. Plans are pure and unit-testable; tool wrappers in
 * backend/index.ts await the connector and return the real HTTP status —
 * never a fabricated success string.
 */
import { hash } from "./connector.js";
import { namespace, repoName, DEFAULT_NAMESPACE } from "./connector.js";

export interface RepoToolPlan {
  request_id: string;
  action_summary: string;
  expected_result: string;
  path: string;
  method: string;
  body?: string;
}

const NS_BASE = (accountId: string, ns?: string) => `/client/v4/accounts/${accountId}/artifacts/namespaces/${namespace(ns ?? DEFAULT_NAMESPACE)}`;

/** Stable request_id derived from the exact request payload (method+path+body).
 *  An optional nonce scopes the id further (it never changes the request body),
 *  so mint-fresh callers (e.g. per-run token issuance) get a new request even
 *  when the payload bytes are identical to a previous run's. */
function planRequestId(plan: Omit<RepoToolPlan, "request_id">, nonce?: string): string {
  return `cfart-${hash(JSON.stringify(plan) + (nonce ? `\u0000${nonce}` : "")).slice(0, 24)}`;
}

function finish(plan: Omit<RepoToolPlan, "request_id">, nonce?: string): RepoToolPlan {
  return { ...plan, request_id: planRequestId(plan, nonce) };
}

export function repoList(args: { account_id: string; namespace?: string; limit?: number; search?: string }): RepoToolPlan {
  const params = new URLSearchParams();
  if (args.limit !== undefined) params.set("limit", String(args.limit));
  if (args.search) params.set("search", String(args.search));
  const query = params.toString();
  return finish({
    action_summary: `List Artifacts repos in namespace ${namespace(args.namespace ?? DEFAULT_NAMESPACE)}.`,
    expected_result: "A JSON repo listing with result_info pagination.",
    path: `${NS_BASE(args.account_id, args.namespace)}/repos${query ? `?${query}` : ""}`,
    method: "GET",
  });
}

export function repoCreate(args: {
  account_id: string; namespace?: string; name: string; description?: string; default_branch?: string; read_only?: boolean;
}): RepoToolPlan {
  repoName(args.name);
  return finish({
    action_summary: `Create Artifacts repo ${args.name} in namespace ${namespace(args.namespace ?? DEFAULT_NAMESPACE)}.`,
    expected_result: "201 with the repo remote URL and a short-lived token.",
    path: `${NS_BASE(args.account_id, args.namespace)}/repos`,
    method: "POST",
    body: JSON.stringify({
      name: args.name,
      ...(args.description !== undefined ? { description: args.description } : {}),
      ...(args.default_branch !== undefined ? { default_branch: args.default_branch } : {}),
      ...(args.read_only !== undefined ? { read_only: args.read_only } : {}),
    }),
  });
}

export function repoImport(args: {
  account_id: string; namespace?: string; name: string; url: string; branch?: string; depth?: number; read_only?: boolean;
}): RepoToolPlan {
  repoName(args.name);
  check(typeof args.url === "string" && /^https:\/\//.test(args.url), "Import requires a public HTTPS git remote URL");
  return finish({
    action_summary: `Import ${args.url} into new Artifacts repo ${args.name} in namespace ${namespace(args.namespace ?? DEFAULT_NAMESPACE)}.`,
    expected_result: "201 with the repo remote URL and a short-lived token.",
    path: `${NS_BASE(args.account_id, args.namespace)}/repos/${args.name}/import`,
    method: "POST",
    body: JSON.stringify({
      url: args.url,
      ...(args.branch !== undefined ? { branch: args.branch } : {}),
      ...(args.depth !== undefined ? { depth: args.depth } : {}),
      ...(args.read_only !== undefined ? { read_only: args.read_only } : {}),
    }),
  });
}

export function repoFork(args: {
  account_id: string; namespace?: string; name: string; fork_name: string; description?: string; read_only?: boolean; default_branch_only?: boolean;
}): RepoToolPlan {
  repoName(args.name);
  repoName(args.fork_name);
  return finish({
    action_summary: `Fork Artifacts repo ${args.name} to ${args.fork_name} in namespace ${namespace(args.namespace ?? DEFAULT_NAMESPACE)}.`,
    expected_result: "201 with the fork remote URL and a short-lived token.",
    path: `${NS_BASE(args.account_id, args.namespace)}/repos/${args.name}/fork`,
    method: "POST",
    body: JSON.stringify({
      name: args.fork_name,
      ...(args.description !== undefined ? { description: args.description } : {}),
      ...(args.read_only !== undefined ? { read_only: args.read_only } : {}),
      ...(args.default_branch_only !== undefined ? { default_branch_only: args.default_branch_only } : {}),
    }),
  });
}

export function tokenIssue(args: {
  account_id: string; namespace?: string; repo: string; scope?: "read" | "write"; ttl?: number;
  /** Mint-fresh scoping only: changes the request_id, never the HTTP body. */
  nonce?: string;
}): RepoToolPlan {
  repoName(args.repo);
  const scope = args.scope ?? "write";
  check(["read", "write"].includes(scope), "Token scope must be read or write");
  if (args.ttl !== undefined) check(Number.isInteger(args.ttl) && args.ttl >= 60 && args.ttl <= 31_536_000, "Token ttl must be 60..31536000 seconds");
  return finish({
    action_summary: `Mint a short-lived ${scope} token for Artifacts repo ${args.repo} in namespace ${namespace(args.namespace ?? DEFAULT_NAMESPACE)}.`,
    expected_result: "200 with a repo token and expires_at.",
    path: `${NS_BASE(args.account_id, args.namespace)}/tokens`,
    method: "POST",
    body: JSON.stringify({ repo: args.repo, scope, ...(args.ttl !== undefined ? { ttl: args.ttl } : {}) }),
  }, args.nonce);
}

export function repoDelete(args: { account_id: string; namespace?: string; name: string }): RepoToolPlan {
  repoName(args.name);
  return finish({
    action_summary: `Delete Artifacts repo ${args.name} in namespace ${namespace(args.namespace ?? DEFAULT_NAMESPACE)}. This is destructive and not undoable.`,
    expected_result: "202 Accepted.",
    path: `${NS_BASE(args.account_id, args.namespace)}/repos/${args.name}`,
    method: "DELETE",
  });
}

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
