import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lockFile } from "../src/locks.js";

test("database locks record process identity, reject another owner, and release cleanly", () => {
  const dir = mkdtempSync(join(tmpdir(), "fleet-lock-"));
  const path = join(dir, "agent.sqlite.lock");
  try {
    const release = lockFile(path);
    const owner = JSON.parse(readFileSync(path, "utf8")) as { pid: number; token: string };
    assert.equal(owner.pid, process.pid);
    assert.ok(owner.token);
    assert.throws(() => lockFile(path), /Database already owned/);
    release();
    assert.throws(() => readFileSync(path), { code: "ENOENT" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("database locks recover a reused Linux PID", { skip: process.platform !== "linux" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "fleet-lock-"));
  const path = join(dir, "catalog.sqlite.lock");
  try {
    writeFileSync(path, JSON.stringify({ pid: process.pid, startTime: "-1", token: "stale" }));
    const release = lockFile(path);
    const owner = JSON.parse(readFileSync(path, "utf8")) as { token: string };
    assert.notEqual(owner.token, "stale");
    release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("database locks migrate legacy PID files when the PID names a non-Fleet Linux process", { skip: process.platform !== "linux" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "fleet-lock-"));
  const path = join(dir, "catalog.sqlite.lock");
  try {
    writeFileSync(path, String(process.pid));
    const release = lockFile(path);
    const owner = JSON.parse(readFileSync(path, "utf8")) as { pid: number; token: string };
    assert.equal(owner.pid, process.pid);
    assert.ok(owner.token);
    release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
