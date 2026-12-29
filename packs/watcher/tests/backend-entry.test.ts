import assert from "node:assert/strict";
import { test } from "node:test";
import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

test("backend entry imports cleanly on the 1.12.0 pin", async () => {
  const entry = join(dirname(fileURLToPath(import.meta.url)), "../backend/index.ts");
  assert.equal(statSync(entry).isFile(), true);
  const module = await import(entry);
  assert.equal(typeof (module as { register?: unknown }).register, "function");
});

test("pack source matches the shipped manifest identity", async () => {
  const packDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const { readFile } = await import("node:fs/promises");
  const manifest = JSON.parse(await readFile(join(packDir, "fleet-pack.json"), "utf8")) as { id: string; version: string; activation: string };
  assert.equal(manifest.id, "fleet-watcher");
  assert.equal(manifest.version, "2.0.0");
  assert.equal(manifest.activation, "core");
});
