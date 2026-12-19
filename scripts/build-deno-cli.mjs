#!/usr/bin/env node
// fleet CLI binary build path (#174): `deno compile` of scripts/deno-cli/fleet-cli.mjs.
//
// The CLI uses only node:* builtins, so no esbuild bundle step is needed.
// Output: dist/fleet-cli-deno[-<target>].
import { parseArgs } from "node:util";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { targetOutName, resolveDenoBinary, denoCompile, DENO_COMPILE_TARGETS } from "./backend-deno-shared.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(repoRoot, "scripts", "deno-cli", "fleet-cli.mjs");
const distDir = process.env.FLEET_DENO_DIST_DIR ? resolve(process.env.FLEET_DENO_DIST_DIR) : join(repoRoot, "dist");

const { values: flags } = parseArgs({
  options: {
    target: { type: "string", multiple: true, short: "t" },
    deno: { type: "string", short: "d" },
  },
});
const deno = resolveDenoBinary(flags.deno ?? process.env.DENO_BIN ?? "deno");

const targets = flags.target?.length ? flags.target : [null];
let failed = 0;
for (const target of targets) {
  if (target && !DENO_COMPILE_TARGETS.has(target)) {
    console.error(`Unsupported deno compile target: ${target}`);
    failed++;
    continue;
  }
  const result = denoCompile({
    deno,
    cwd: repoRoot,
    entry,
    output: join(distDir, targetOutName("fleet-cli-deno", target)),
    target,
  });
  if (result.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
