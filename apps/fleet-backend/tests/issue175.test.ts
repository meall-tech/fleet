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

// Review feedback on the PR (#175): the monorepo has per-app package.json/lockfiles and no
// workspace config, so a bare install in apps/fleet-backend leaves apps/fleet-sdk's deps
// (including @earendil-works/pi-durable, which fleet-sdk sources import) unresolvable for
// `bun build --compile`. The build must probe and install each bundled app's deps itself.
test("ensureBundledDeps installs only apps whose deps are missing/incomplete (#175 review feedback)", async () => {
  const { depsInstalled, ensureBundledDeps, bundledAppDirs, requiredPackages } =
    await import("../scripts/ensure-deps.mjs");
  const dirs = bundledAppDirs();
  // #175 hardening: build:full bundles the TUI, so apps/fleet-tui is a bundled app too.
  assert.deepEqual(dirs, ["apps/fleet-backend", "apps/fleet-sdk", "apps/fleet-tui", "apps/fleet-browser-bridge"]);
  assert.ok(requiredPackages("apps/fleet-sdk").includes("@earendil-works/pi-durable/package.json"));
  assert.ok(requiredPackages("apps/fleet-tui").includes("@earendil-works/pi-tui/package.json"));

  const calls: string[] = [];
  const exists = (path: string) => {
    // Simulate a complete fleet-backend install but a fleet-sdk node_modules
    // missing the pi-durable package (the reviewer's failure state).
    if (path.includes("apps/fleet-sdk") && path.endsWith("pi-durable/package.json")) return false;
    if (path.includes("apps/fleet-tui")) return true;
    return path.endsWith(".package-lock.json") || path.includes("apps/fleet-sdk") === false || path.endsWith("package.json");
  };
  const repoRoot = "/repo";
  assert.equal(depsInstalled("/repo", "apps/fleet-sdk", exists), false);
  const run = async (cwd: string, args: string[]) => {
    calls.push(`${cwd} ${args.join(" ")}`);
    return { status: 0 };
  };
  const installed = await ensureBundledDeps(repoRoot, { exists, run });
  assert.deepEqual(installed, ["apps/fleet-sdk"]);
  assert.deepEqual(calls, [`${repoRoot}/apps/fleet-sdk install`]);
});

test("ensureBundledDeps no-ops when every bundled app is fully installed (#175)", async () => {
  const { ensureBundledDeps } = await import("../scripts/ensure-deps.mjs");
  const installed = await ensureBundledDeps("/repo", {
    exists: () => true,
    run: async () => {
      throw Error("must not be called");
    },
  });
  assert.deepEqual(installed, []);
});

test("ensureBundledDeps fails with an actionable message when bun is missing (#175)", async () => {
  const { ensureBundledDeps } = await import("../scripts/ensure-deps.mjs");
  await assert.rejects(
    ensureBundledDeps("/repo", {
      exists: () => false,
      run: async () => ({ status: 1, error: Object.assign(new Error("spawn bun ENOENT"), { code: "ENOENT" }) }),
    }),
    /'bun' executable not found/,
  );
});

test("ensureBundledDeps fails with an actionable message when install fails offline (#175)", async () => {
  const { ensureBundledDeps } = await import("../scripts/ensure-deps.mjs");
  await assert.rejects(
    ensureBundledDeps("/repo", {
      exists: () => false,
      run: async () => ({ status: 1 }),
    }),
    /'bun install' failed in apps\/fleet-backend[\s\S]*offline[\s\S]*npm ci/,
  );
});

test("the build script delegates dep provisioning to ensure-deps (#175)", async () => {
  const script = await readFile(new URL("../scripts/build-backend-bun.mjs", import.meta.url), "utf8");
  assert.match(script, /ensureBundledDeps\(repoRoot\)/);
  // The scripts must not exit silently on failure: ensure-deps throws, the build aborts.
  assert.doesNotMatch(script, /catch[\s\S]*process\.exit\(0\)/);
});
