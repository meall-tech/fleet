/**
 * Panel snapshot document: a small, pack-private, file-backed JSON snapshot of
 * the Cloudflare Artifacts status shown by the read-only web panel. Atomic
 * temp-file rename, owner-only mode, corruption fails loudly.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface BoardRepo {
  name: string;
  namespace: string;
  remote?: string;
  read_only?: boolean;
  source?: string | null;
  at: string;
}
export interface BoardToken {
  id: string;
  repo: string;
  scope: string;
  expires_at?: string;
  at: string;
}
export interface BoardJob {
  id: string;
  kind: string;
  status: string;
  at: string;
  detail?: string;
}
export interface Board {
  version: 1;
  connected: { account_id?: string; namespace?: string; configured: boolean; at?: string };
  repos: BoardRepo[];
  tokens: BoardToken[];
  lastJob?: BoardJob;
  updatedAt?: string;
}

export function emptyBoard(): Board {
  return { version: 1, connected: { configured: false }, repos: [], tokens: [] };
}

/** Validate an unknown parsed value; corruption is an error, never silent data loss. */
export function loadBoard(value: unknown): Board {
  if (value === undefined) return emptyBoard();
  const board = value as Board;
  if (!board || typeof board !== "object" || board.version !== 1
    || typeof board.connected !== "object" || !Array.isArray(board.repos) || !Array.isArray(board.tokens)) {
    throw new Error("Cloudflare Artifacts board snapshot is corrupt; operator recovery required");
  }
  return {
    version: 1,
    connected: board.connected,
    repos: board.repos,
    tokens: board.tokens,
    ...(board.lastJob ? { lastJob: board.lastJob } : {}),
    ...(board.updatedAt ? { updatedAt: board.updatedAt } : {}),
  };
}

const boardFile = (dataDir: string) => join(dataDir, "cfartifacts.board");

/** Load the snapshot; a missing file is an empty board, corruption fails loudly. */
export async function readBoard(dataDir: string): Promise<Board> {
  let raw: string;
  try {
    raw = await readFile(boardFile(dataDir), "utf8");
  } catch (error: any) {
    if (error?.code === "ENOENT") return loadBoard(undefined);
    throw error;
  }
  try {
    return loadBoard(JSON.parse(raw));
  } catch (error: any) {
    if (error?.message?.includes("corrupt")) throw error;
    throw new Error("Cloudflare Artifacts board snapshot is corrupt; operator recovery required");
  }
}

/** Atomic rewrite of the whole small snapshot file. */
export async function writeBoard(dataDir: string, board: Board): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const temp = `${boardFile(dataDir)}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(board, null, 2), { mode: 0o600 });
  await rename(temp, boardFile(dataDir));
}

export async function recordRepo(dataDir: string, repo: BoardRepo): Promise<Board> {
  const board = await readBoard(dataDir);
  board.repos = [repo, ...board.repos.filter((r) => r.name !== repo.name || r.namespace !== repo.namespace)].slice(0, 25);
  board.updatedAt = new Date().toISOString();
  await writeBoard(dataDir, board);
  return board;
}

export async function recordToken(dataDir: string, token: BoardToken): Promise<Board> {
  const board = await readBoard(dataDir);
  // Never persist token plaintext in the snapshot: only metadata survives.
  board.tokens = [{ id: token.id, repo: token.repo, scope: token.scope, ...(token.expires_at ? { expires_at: token.expires_at } : {}), at: token.at }, ...board.tokens].slice(0, 25);
  board.updatedAt = new Date().toISOString();
  await writeBoard(dataDir, board);
  return board;
}

export async function recordConnection(dataDir: string, connected: Board["connected"]): Promise<Board> {
  const board = await readBoard(dataDir);
  board.connected = connected;
  board.updatedAt = new Date().toISOString();
  await writeBoard(dataDir, board);
  return board;
}

export async function recordJob(dataDir: string, job: BoardJob): Promise<Board> {
  const board = await readBoard(dataDir);
  board.lastJob = job;
  board.updatedAt = new Date().toISOString();
  await writeBoard(dataDir, board);
  return board;
}

/** Device-wide panel endpoint payload (read-only). */
export function boardView(board: Board) {
  return {
    connected: board.connected,
    repos: board.repos,
    tokens: board.tokens.map(({ id, repo, scope, expires_at, at }) => ({ id, repo, scope, expires_at, at })),
    lastJob: board.lastJob,
    updatedAt: board.updatedAt,
  };
}
