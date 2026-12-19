#!/usr/bin/env node
// fleet TUI binary build path (#174): `deno compile` of apps/fleet-tui/src/main.ts.
//
// Why bundle apps/fleet-tui/src/main.ts (not bin/fleet-tui.mjs): that entry only
// registers the tsx TypeScript loader; esbuild bundles the TypeScript directly
// instead (same approach as the backend build). TUI imports apps/fleet-sdk
// sources, resolved from apps/fleet-sdk/node_modules.
//
// `sharp` (image conversion for non-PNG artifacts) is a native addon and is kept
// as a runtime require resolved from the embedded apps/fleet-tui node_modules:
// host-platform builds include a working sharp; cross-compiled binaries embed
// the compile host's platform binaries, so image conversion may fail there.
// artifacts.ts treats a failed sharp import as a degrade path (small PNGs are
// kept byte-for-byte), so the TUI still runs; this limitation is documented in
// docs/install-and-upgrade.md.
//
// Output: dist/fleet-tui-deno[-<target>].
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { targetOutName, resolveDenoBinary, denoCompile, DENO_COMPILE_TARGETS, ESBUILD_BANNER, depInstallFailureMessage } from "./backend-deno-shared.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(repoRoot, "apps", "fleet-tui");
const sdkRoot = join(repoRoot, "apps", "fleet-sdk");
const esbuild = join(appDir, "node_modules", ".bin", "esbuild");
const distDir = process.env.FLEET_DENO_DIST_DIR ? resolve(process.env.FLEET_DENO_DIST_DIR) : join(repoRoot, "dist");

const { values: flags } = parseArgs({
  options: {
    target: { type: "string", multiple: true, short: "t" },
    deno: { type: "string", short: "d" },
  },
});
const deno = resolveDenoBinary(flags.deno ?? process.env.DENO_BIN ?? "deno");

// Dependency markers: the TUI bundles fleet-sdk sources (yaml resolves from the
// TUI's own node_modules; pi-* deps resolve from apps/fleet-sdk/node_modules).
const missing = [];
if (!existsSync(join(appDir, "node_modules", ".bin", "esbuild"))) missing.push("apps/fleet-tui");
if (!existsSync(join(sdkRoot, "node_modules", "@earendil-works", "pi-durable", "package.json"))) missing.push("apps/fleet-sdk");
if (missing.length) {
  console.error(depInstallFailureMessage(missing));
  process.exit(1);
}

const targets = flags.target?.length ? flags.target : [null];
let failed = 0;
for (const target of targets) {
  if (target && !DENO_COMPILE_TARGETS.has(target)) {
    console.error(`Unsupported deno compile target: ${target}`);
    failed++;
    continue;
  }
  const scratch = mkdtempSync(join("/tmp", "fleet-tui-deno-entry."));
  const bundle = join(scratch, "bundle.mjs");
  console.log(`$ esbuild src/main.ts --bundle --platform=node --format=esm -> ${bundle}`);
  const result = spawnSync(esbuild, [
    "src/main.ts", "--bundle", "--platform=node", "--format=esm",
    `--banner:js=${ESBUILD_BANNER}`,
    "--external:sharp", // native addon: runtime require from the embedded node_modules
    `--outfile=${bundle}`, "--log-level=warning",
  ], { cwd: appDir, stdio: "inherit" });
  if (result.status !== 0) { failed++; continue; }
  // Compile from apps/fleet-tui so its node_modules (incl. sharp's platform
  // binaries) land in the embedded Deno VFS.
  const entry = join(appDir, ".deno-compile-entry.mjs");
  spawnSync("cp", [bundle, entry]);
  const compile = denoCompile({
    deno,
    cwd: appDir,
    entry: ".deno-compile-entry.mjs",
    output: join(distDir, targetOutName("fleet-tui-deno", target)),
    target,
  });
  spawnSync("rm", ["-rf", scratch]);
  spawnSync("rm", ["-f", entry]);
  if (compile.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
