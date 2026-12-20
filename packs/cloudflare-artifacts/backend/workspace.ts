/**
 * Workspace job logic: unique fork naming, workspace directory layout and
 * usage notes for handing the returned git remote to a standard git client.
 */
import { randomUUID } from "node:crypto";

/** Unique, repo-name-safe workspace slug. */
export function workspaceSlug(prefix = "workspace"): string {
  const id = randomUUID().replace(/-/g, "").slice(0, 12);
  return `${prefix.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "workspace"}-${id}`;
}

/** Clone directory for a workspace fork, under pack-private data. */
export const workspaceDir = (dataDir: string, forkName: string) => `${dataDir}/workspaces/${forkName}`;

export const DIFF_DIR = (dataDir: string) => `${dataDir}/diffs`;

/**
 * Usage notes handed to the agent: header-based auth keeps the short-lived
 * token out of stored remotes (verified Cloudflare Artifacts git guidance).
 */
export function usageNotes(remote: string, token: string, ttlSeconds?: number): string {
  const expiry = token.includes("expires=") ? `The token encodes its expiry in the URL query (expires=<unix-ts>).` : undefined;
  return [
    "Workspace ready. Use a standard git client with header-based auth:",
    `  git -c http.extraHeader="Authorization: Bearer <token>" clone ${remote}`,
    "  git -c http.extraHeader=\"Authorization: Bearer <token>\" push origin HEAD:main",
    "Keep the token out of stored remotes and logs; it is short-lived",
    ...(ttlSeconds ? [`and expires in about ${ttlSeconds} seconds.`] : ["."]),
    ...(expiry ? [expiry] : []),
    "Mint a replacement with cfart_token_issue when it expires.",
  ].join("\n");
}
