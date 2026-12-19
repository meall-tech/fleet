// Single-binary distribution via deno compile (#174): unit tests for the pure
// build-script logic. The expensive end-to-end boot + pack round-trip against
// the compiled binary lives in scripts/test-backend-deno.mjs (run in CI);
// these tests keep the shared helpers honest in the normal test suite.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { BINARY_BASENAME, DENO_COMPILE_TARGETS, ESBUILD_BANNER, binaryOutName } from "../../../scripts/backend-deno-shared.mjs";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

test("binaryOutName: host build has no target suffix", () => {
  assert.equal(binaryOutName(), BINARY_BASENAME);
  assert.equal(binaryOutName(null), BINARY_BASENAME);
});

test("binaryOutName: cross builds get platform-arch suffix", () => {
  assert.equal(binaryOutName("aarch64-unknown-linux-gnu"), "fleet-backend-deno-aarch64-linux");
  assert.equal(binaryOutName("x86_64-apple-darwin"), "fleet-backend-deno-x86_64-darwin");
  assert.equal(binaryOutName("x86_64-pc-windows-msvc"), "fleet-backend-deno-x86_64-windows");
});

test("deno compile targets cover the documented platform matrix", () => {
  for (const target of [
    "x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu",
    "x86_64-apple-darwin", "aarch64-apple-darwin", "x86_64-pc-windows-msvc",
  ]) assert.ok(DENO_COMPILE_TARGETS.has(target), target);
  assert.ok(!DENO_COMPILE_TARGETS.has("wasm32-unknown-unknown"));
});

test("esbuild banner wires createRequire for CJS dynamic requires in the bundle", () => {
  assert.match(ESBUILD_BANNER, /createRequire/);
  assert.match(ESBUILD_BANNER, /"node:module"/);
  assert.match(ESBUILD_BANNER, /import\.meta\.url/);
});

test("build and test scripts exist and reference the compiled entry", () => {
  const build = readFileSync(join(repoRoot, "scripts/build-backend-deno.mjs"), "utf8");
  assert.match(build, /main\.ts/);
  assert.match(build, /deno/);
  assert.match(build, /--node-modules-dir=manual/);
  assert.ok(existsSync(join(repoRoot, "scripts/test-backend-deno.mjs")));
  const smoke = readFileSync(join(repoRoot, "scripts/test-backend-deno.mjs"), "utf8");
  assert.match(smoke, /healthz/);
  assert.match(smoke, /packs\/install/);
  assert.match(smoke, /sha256/); // pack entries are imported with a ?sha256= cache buster
});

test("createRequire pi-durable version lookup matches the installed dependency", () => {
  // The compiled binary resolves the same package.json from its embedded VFS.
  const pkg = createRequire(import.meta.url)("@earendil-works/pi-durable/package.json") as { version: string };
  assert.ok(/^\d+\.\d+\.\d+/.test(pkg.version), pkg.version);
});
