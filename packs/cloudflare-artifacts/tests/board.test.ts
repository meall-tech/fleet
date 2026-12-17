import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { emptyBoard, loadBoard, readBoard, writeBoard, boardView, recordRepo, recordToken, recordJob } from "../backend/board.js";

async function tempDir() {
  return await mkdtemp(path.join(tmpdir(), "cfart-board-"));
}

test("a missing snapshot reads as an empty board; corruption fails loudly", async () => {
  const dir = await tempDir();
  const board = await readBoard(dir);
  assert.deepEqual(board, emptyBoard());
  await writeBoard(dir, { ...board, repos: [{ name: "r", namespace: "default", at: "t" }] });
  assert.equal((await readBoard(dir)).repos.length, 1);
  const file = path.join(dir, "cfartifacts.board");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(file, "{corrupt");
  await assert.rejects(() => readBoard(dir), /corrupt/);
  await writeFile(file, JSON.stringify({ version: 2 }));
  await assert.rejects(() => readBoard(dir), /corrupt/);
});

test("writes are atomic (temp file renamed) and owner-only 0600", async () => {
  const dir = await tempDir();
  await writeBoard(dir, emptyBoard());
  const info = await stat(path.join(dir, "cfartifacts.board"));
  assert.equal(info.mode & 0o777, 0o600);
});

test("record helpers cap history and never store token secrets", async () => {
  const dir = await tempDir();
  for (let i = 0; i < 30; i++) await recordRepo(dir, { name: `r${i}`, namespace: "default", at: "t" });
  for (let i = 0; i < 30; i++) await recordToken(dir, { id: `t${i}`, repo: "r", scope: "write", token: "art_v2_secret" } as any, );
  await recordJob(dir, { id: "1", kind: "cf-artifacts-diff", status: "completed", at: "t" });
  const board = await readBoard(dir);
  assert.equal(board.repos.length, 25);
  assert.equal(board.tokens.length, 25);
  const raw = await readFile(path.join(dir, "cfartifacts.board"), "utf8");
  assert.ok(!raw.includes("art_v2_secret"));
  assert.equal(board.lastJob?.kind, "cf-artifacts-diff");
});

test("boardView exposes metadata only; token plaintext is dropped", () => {
  const board = loadBoard({ version: 1, connected: { configured: true, account_id: "a", namespace: "n" }, repos: [{ name: "r", namespace: "n", at: "t" }], tokens: [{ id: "t1", repo: "r", scope: "write", token: "art_v2_secret", at: "t" }], lastJob: { id: "1", kind: "j", status: "completed", at: "t" } } as any);
  const view: any = boardView(board);
  assert.equal(view.connected.configured, true);
  assert.equal(view.tokens[0].token, undefined);
  assert.equal(view.repos[0].name, "r");
  assert.equal(view.lastJob.kind, "j");
});
