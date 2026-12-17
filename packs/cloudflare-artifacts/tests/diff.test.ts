import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { cloneRemote, git, headOf, parseNameStatus, renderDiff, writeArtifactText } from "../backend/diff.js";
import { usageNotes, workspaceDir, workspaceSlug } from "../backend/workspace.js";

const exec = promisify(execFile);

test("parseNameStatus handles add/modify/delete and rename pairs", () => {
  const raw = ["A", "new.txt", "M", "changed.txt", "D", "gone.txt", "R100", "old.txt", "renamed.txt", ""].join("\0");
  const entries = parseNameStatus(raw);
  assert.deepEqual(entries.map((e) => [e.status[0], e.path, e.oldPath]), [
    ["A", "new.txt", undefined],
    ["M", "changed.txt", undefined],
    ["D", "gone.txt", undefined],
    ["R", "renamed.txt", "old.txt"],
  ]);
});

test("renderDiff lists added/modified/deleted paths and reports an empty diff explicitly", () => {
  const report = renderDiff([
    { status: "A", path: "a.txt" },
    { status: "M", path: "b.txt" },
    { status: "D", path: "c.txt" },
  ], { baseline: "default/baseline", fork: "default/fork" });
  assert.match(report, /- added: a\.txt/);
  assert.match(report, /- modified: b\.txt/);
  assert.match(report, /- deleted: c\.txt/);
  assert.match(report, /3 changed files/);
  const empty = renderDiff([], { baseline: "b", fork: "f" });
  assert.match(empty, /No changed files/);
});

test("end-to-end diff against a local fixture repo: clone, fetch, diff, artifact text", async () => {
  // Baseline: two commits. Fork: one more commit changing files.
  const baseline = await mkdtemp(path.join(tmpdir(), "cfart-baseline-"));
  const fork = await mkdtemp(path.join(tmpdir(), "cfart-fork-"));
  for (const dir of [baseline, fork]) {
    await exec("git", ["init", "-b", "main", dir]);
    await exec("git", ["-C", dir, "config", "user.email", "t@e.com"]);
    await exec("git", ["-C", dir, "config", "user.name", "T"]);
  }
  await writeFile(path.join(baseline, "keep.txt"), "keep\n");
  await writeFile(path.join(baseline, "modify.txt"), "v1\n");
  await writeFile(path.join(baseline, "delete.txt"), "bye\n");
  await exec("git", ["-C", baseline, "add", "."]);
  await exec("git", ["-C", baseline, "commit", "-m", "baseline"]);
  // Simulate the fork as an independent clone of baseline via a file remote.
  const remote = await mkdtemp(path.join(tmpdir(), "cfart-remote-"));
  await exec("git", ["clone", baseline, remote]);
  await exec("git", ["-C", remote, "config", "user.email", "t@e.com"]);
  await exec("git", ["-C", remote, "config", "user.name", "T"]);
  await writeFile(path.join(remote, "modify.txt"), "v2\n");
  await writeFile(path.join(remote, "added.txt"), "new\n");
  await exec("git", ["-C", remote, "rm", "delete.txt"]);
  await exec("git", ["-C", remote, "add", "."]);
  await exec("git", ["-C", remote, "commit", "-m", "agent changes"]);

  // Clone the fork with the pack helper (file:// remote works without tokens).
  const work = path.join(await mkdtemp(path.join(tmpdir(), "cfart-work-")), "clone");
  await cloneRemote(remote, "unused-token", work);
  await exec("git", ["-C", work, "remote", "add", "baseline", baseline]);
  await exec("git", ["-C", work, "fetch", "baseline"]);
  const baselineRef = await headOf(work, "baseline/HEAD");
  const raw = await exec("git", ["-C", work, "diff", "--name-status", "-z", `${baselineRef}..HEAD`]);
  const entries = parseNameStatus(raw.stdout);
  const statuses = Object.fromEntries(entries.map((e) => [e.path, e.status[0]]));
  assert.equal(statuses["added.txt"], "A");
  assert.equal(statuses["modify.txt"], "M");
  assert.equal(statuses["delete.txt"], "D");
  const report = renderDiff(entries, { baseline: "ns/baseline", fork: "ns/fork", baselineRef });
  const artifact = await writeArtifactText(work, "diff.md", report);
  assert.match(await import("node:fs/promises").then((m) => m.readFile(artifact, "utf8")), /changed files/);
});

test("missing baseline remote fails with a bounded git error naming the failing operation", async () => {
  const work = await mkdtemp(path.join(tmpdir(), "cfart-miss-"));
  await exec("git", ["init", "-b", "main", work]);
  await exec("git", ["-C", work, "remote", "add", "baseline", "/nonexistent/baseline.git"]);
  await assert.rejects(() => git(["fetch", "baseline"], work), /fetch failed/);
});

test("workspace helpers produce unique, repo-name-safe forks and safe usage notes", () => {
  const a = workspaceSlug("workspace");
  const b = workspaceSlug("workspace");
  assert.notEqual(a, b);
  assert.match(a, /^workspace-[0-9a-f]{12}$/);
  assert.match(workspaceSlug("weird name!"), /^weirdname-[0-9a-f]{12}$/);
  const notes = usageNotes("https://acc.artifacts.cloudflare.net/git/ns/r.git", "tok", 3600);
  assert.match(notes, /http\.extraHeader="Authorization: Bearer <token>"/);
  assert.match(notes, /3600 seconds/);
  assert.match(notes, /cfart_token_issue/);
  assert.equal(workspaceDir("/data", "w-1"), "/data/workspaces/w-1");
});
