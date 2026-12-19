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
import { BINARY_BASENAME, DENO_COMPILE_TARGETS, ESBUILD_BANNER, binaryOutName, DEP_INSTALL_MARKERS, ensureDenoBuildDeps, depInstallFailureMessage } from "../../../scripts/backend-deno-shared.mjs";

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

test("dep install markers cover both monorepo apps the deno build depends on", () => {
  // fleet-backend bundles fleet-sdk sources; esbuild resolves fleet-sdk's own
  // deps from apps/fleet-sdk/node_modules (no workspace config in this repo).
  assert.ok(DEP_INSTALL_MARKERS["fleet-sdk"].length > 0);
  assert.ok(DEP_INSTALL_MARKERS["fleet-backend"].includes("node_modules/.bin/esbuild"));
});

test("ensureDenoBuildDeps: clean state triggers npm ci in BOTH apps", () => {
  const calls: string[] = [];
  const result = ensureDenoBuildDeps({
    appRoot: "/r/backend",
    sdkRoot: "/r/sdk",
    exists: (p: string) => calls.some((d) => p.startsWith(d)),
    runNpmCi: (dir) => { calls.push(dir); return { status: 0 }; },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.installed, ["apps/fleet-backend", "apps/fleet-sdk"]);
  assert.deepEqual(calls, ["/r/backend", "/r/sdk"]);
});

test("ensureDenoBuildDeps: populated node_modules skips npm ci", () => {
  const result = ensureDenoBuildDeps({
    appRoot: "/r/backend",
    sdkRoot: "/r/sdk",
    exists: () => true,
    runNpmCi: () => { throw new Error("npm ci must not run"); },
  });
  assert.deepEqual(result, { ok: true, installed: [], missing: [] });
});

test("ensureDenoBuildDeps: offline npm ci failure reports the missing app", () => {
  let sdkCiRan = false;
  const result = ensureDenoBuildDeps({
    appRoot: "/r/backend",
    sdkRoot: "/r/sdk",
    // backend installed, sdk's node_modules empty and npm ci fails (offline).
    exists: (p: string) => p.startsWith("/r/backend") || (sdkCiRan && p.startsWith("/r/sdk")),
    runNpmCi: (dir) => { if (dir === "/r/sdk") sdkCiRan = true; return { status: 1 }; },
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.missing, ["apps/fleet-sdk"]);
  assert.deepEqual(result.installed, []);
  const msg = depInstallFailureMessage(result.missing);
  assert.match(msg, /apps\/fleet-sdk/);
  assert.match(msg, /npm ci/);
  assert.match(msg, /offline/);
});

test("ensureDenoBuildDeps: npm ci succeeds but markers still absent counts as missing", () => {
  const result = ensureDenoBuildDeps({
    appRoot: "/r/backend",
    sdkRoot: "/r/sdk",
    exists: () => false,
    runNpmCi: () => ({ status: 0 }),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.missing, ["apps/fleet-backend", "apps/fleet-sdk"]);
});

test("build script wires the install guard before esbuild", () => {
  const build = readFileSync(join(repoRoot, "scripts/build-backend-deno.mjs"), "utf8");
  assert.match(build, /ensureDenoBuildDeps/);
  assert.match(build, /npm ci/);
  assert.match(build, /depInstallFailureMessage/);
});
