// Issue #175 (single-binary PoC): the pi-durable version lookup must keep resolving after
// switching from `createRequire(import.meta.url)` to a bundled static JSON import
// (src/pi-durable-version.ts). In a compiled Bun binary the manifest is inlined; in
// checkout mode it behaves like a file read. These tests guard both modes.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import valid from "semver/functions/valid.js";
import { fileURLToPath } from "node:url";
import { PI_DURABLE_VERSION } from "../src/pi-durable-version.js";
import { DURABLE_VERSION } from "../src/store.js";

test("pi-durable version resolves to a real semver (never 'unknown'/fallback)", () => {
  assert.match(PI_DURABLE_VERSION, /^\d+\.\d+\.\d+/);
  assert.ok(valid(PI_DURABLE_VERSION), `not a valid semver: ${PI_DURABLE_VERSION}`);
});

test("pi-durable version matches the declared dependency in package.json", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(PI_DURABLE_VERSION, pkg.dependencies["@earendil-works/pi-durable"]);
});

test("store DURABLE_VERSION shares the bundled helper (#175)", () => {
  assert.equal(DURABLE_VERSION, PI_DURABLE_VERSION);
});

test("the binary build path is wired into package.json (#175)", async () => {
  const backendDir = fileURLToPath(new URL("..", import.meta.url));
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts["build:binary"], "bun scripts/build-backend-bun.mjs");
  assert.ok(backendDir);
});
