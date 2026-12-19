#!/usr/bin/env node
// Single-binary distribution of fleet-backend via `deno compile` (#174).
//
// Produces a self-contained executable (dist/fleet-backend-deno[-<target>]) that
// bundles the TypeScript backend, the express/ws/semver/pi-* runtime deps and the
// Deno runtime itself — no system Node.js or npm install is needed on the target.
//
// Usage:
//   node scripts/build-backend-deno.mjs [--target <rust-triple>]...
//
// Targets default to the host platform (linux-x64). Cross targets supported by
// `deno compile` (x86_64-unknown-linux-gnu, aarch64-unknown-linux-gnu,
// x86_64-apple-darwin, aarch64-apple-darwin, x86_64-pc-windows-msvc) can be
// requested via --target; cross-compiled binaries cannot be smoke-run here.
//
// Why the intermediate esbuild bundle (#174):
// - `deno compile` directly on src/main.ts produces erratic snapshots with
//   node-modules-dir=manual ("Import @earendil-works/pi-durable not a
//   dependency" at runtime, depending on import shapes such as pure
//   `export {} from` re-exports), so we fully bundle the dependency graph with
//   esbuild (a devDependency, already used by pack builds) and compile that
//   single ESM file. Only node:* builtins remain external; Deno provides them
//   in the compiled runtime.
// - The esbuild banner supplies `createRequire`-based `require` for CJS
//   interop inside the bundle (debug/express dynamic requires).
// - The bundle is compiled from apps/fleet-backend so `node_modules/*` is
//   embedded in the Deno VFS; `createRequire(import.meta.url)
//   ("@earendil-works/pi-durable/package.json")` in src/packs.ts and
//   src/store.ts then resolves against the embedded copy (version lookup
//   verified by scripts/test-backend-deno.mjs).
// - User-installed pack backends are imported *from disk* at runtime
//   (src/packs.ts, file:// URLs with a ?sha256= cache buster). Deno compiled
//   binaries keep runtime dynamic import of on-disk modules; the round-trip
//   test proves it end to end.
// - TypeScript checking stays with the existing `npm run check` (tsc); Deno's
//   own checker is skipped (--no-check) because it cannot handle the
//   monorepo's two node_modules copies of @earendil-works/pi-durable whose
//   branded types it treats as incompatible.
// - Checkout mode (./fleet, npm/tsx) is untouched; this is additive.
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync } from "node:fs";
import { binaryOutName, ensureDenoBuildDeps, depInstallFailureMessage } from "./backend-deno-shared.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(repoRoot, "apps", "fleet-backend");
const esbuild = join(appDir, "node_modules", ".bin", "esbuild");
const distDir = process.env.FLEET_DENO_DIST_DIR ? resolve(process.env.FLEET_DENO_DIST_DIR) : join(repoRoot, "dist");

const { values: flags } = parseArgs({
  options: {
    target: { type: "string", multiple: true, short: "t" },
    deno: { type: "string", short: "d", default: process.env.DENO_BIN ?? "deno" },
  },
});

function findDeno() {
  if (flags.deno !== "deno") return flags.deno;
  for (const candidate of [join(process.env.DENO_INSTALL ?? "/tmp/deno-install", "bin", "deno")])
    if (existsSync(candidate)) return candidate;
  return "deno";
}
const deno = findDeno();

// Monorepo note (#174, review feedback): fleet-backend bundles apps/fleet-sdk
// sources, which resolve their own deps from apps/fleet-sdk/node_modules. There
// is no workspace config, so a clean-state build fails unless BOTH apps are
// installed. Verify and trigger the lockfile installs up front; fail with a
// clear message (e.g. offline) instead of an opaque esbuild resolution error.
const depState = ensureDenoBuildDeps({
  appRoot: appDir,
  sdkRoot: join(repoRoot, "apps", "fleet-sdk"),
  exists: (p) => existsSync(p),
  runNpmCi: (appDir) => {
    console.log(`$ npm ci (in ${appDir})`);
    return spawnSync("npm", ["ci"], { cwd: appDir, stdio: "inherit" });
  },
  log: (m) => console.log(m),
});
if (!depState.ok) {
  console.error(depInstallFailureMessage(depState.missing));
  process.exit(1);
}

const targets = flags.target?.length ? flags.target : [null];
let failed = 0;

for (const target of targets) {
  const out = join(distDir, binaryOutName(target));
  // 1. Bundle the whole backend + dependency graph into one ESM file.
  const scratch = mkdtempSync(join("/tmp", "fleet-backend-deno-entry."));
  const bundle = join(scratch, "bundle.mjs");
  console.log(`$ esbuild src/main.ts --bundle --platform=node --format=esm -> ${bundle}`);
  const esbuildResult = spawnSync(esbuild, [
    "src/main.ts", "--bundle", "--platform=node", "--format=esm",
    "--banner:js=import { createRequire as __createRequire } from \"node:module\"; const require = __createRequire(import.meta.url);",
    `--outfile=${bundle}`, "--log-level=warning",
  ], { cwd: appDir, stdio: "inherit" });
  if (esbuildResult.status !== 0) { failed++; continue; }
  // The bundle must live inside apps/fleet-backend for the embedded VFS
  // node_modules lookup used by createRequire; keep a stable name in the tree.
  const entry = join(appDir, ".deno-compile-entry.mjs");
  spawnSync("cp", [bundle, entry]);
  // 2. Compile to a single binary.
  const args = ["compile", "--allow-all", "--node-modules-dir=manual", "--no-check", "--output", out];
  if (target) {
    if (!DENO_COMPILE_TARGETS.has(target)) { console.error(`Unsupported deno compile target: ${target}`); failed++; continue; }
    args.push("--target", target);
  }
  args.push(".deno-compile-entry.mjs");
  console.log(`$ deno ${args.join(" ")}`);
  const result = spawnSync(deno, args, { cwd: appDir, stdio: "inherit" });
  spawnSync("rm", ["-rf", scratch]);
  spawnSync("rm", ["-f", entry]);
  if (result.status !== 0) failed++;
}

process.exit(failed ? 1 : 0);
