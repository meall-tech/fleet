#!/usr/bin/env node
// Full deno single-binary distribution build (#174): backend (with embedded web
// UI), TUI and CLI. Additive to the checkout distribution: nothing here touches
// ./fleet, npm/tsx sources, or real fleet data.
//
// Usage: node scripts/build-deno-distribution.mjs [--target <rust-triple>]...
//        [--no-web] [--rebuild-web] [--only backend|tui|cli]
//
// Outputs in dist/:
//   fleet-backend-deno[-<target>]   device backend + embedded web UI hub
//   fleet-tui-deno[-<target>]       terminal UI
//   fleet-cli-deno[-<target>]       service install/status CLI (systemd/launchd)
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values: flags } = parseArgs({
  options: {
    target: { type: "string", multiple: true, short: "t" },
    deno: { type: "string", short: "d" },
    "no-web": { type: "boolean", default: false },
    "rebuild-web": { type: "boolean", default: false },
    only: { type: "string" },
  },
});

const pass = (args) => {
  if (flags.deno) args.push("--deno", flags.deno);
  for (const target of flags.target ?? []) args.push("--target", target);
  return args;
};

const parts = [];
if (!flags.only || flags.only === "backend") {
  parts.push({
    name: "backend",
    args: pass(["node", "scripts/build-backend-deno.mjs", ...(flags["no-web"] ? ["--no-web"] : []), ...(flags["rebuild-web"] ? ["--rebuild-web"] : [])]),
  });
}
if (!flags.only || flags.only === "tui") parts.push({ name: "tui", args: pass(["node", "scripts/build-tui-deno.mjs"]) });
if (!flags.only || flags.only === "cli") parts.push({ name: "cli", args: pass(["node", "scripts/build-deno-cli.mjs"]) });

let failed = 0;
for (const part of parts) {
  console.log(`=== building ${part.name} binary ===`);
  const result = spawnSync(part.args[0], part.args.slice(1), { cwd: repoRoot, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`build failed: ${part.name}`);
    failed++;
  }
}
process.exit(failed ? 1 : 0);
