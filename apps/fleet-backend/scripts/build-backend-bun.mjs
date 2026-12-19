// #175 (single-binary PoC): build a self-contained fleet-backend executable with
// `bun build --compile`. The binary embeds all npm dependencies (express, ws, semver,
// pi-* packages) and still imports user-installed pack backend entries from disk at
// runtime (Bun compiled binaries support runtime dynamic imports of on-disk files).
//
// Usage: bun scripts/build-backend-bun.mjs [target ...]
//   target: bun-linux-x64 (default), bun-linux-arm64, bun-darwin-x64, bun-darwin-arm64
// Output: dist/fleet-backend-bun[-<target-suffix>]
//
// Checkout mode and the ./fleet launcher are unchanged; this is an additive build path.
import { execFileSync } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = resolve(backendDir, "..", "..", "dist");
const entry = join(backendDir, "src", "main.ts");

const targets = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["bun-linux-x64"];

const defaultName = { "bun-linux-x64": "fleet-backend-bun" };

await mkdir(distDir, { recursive: true });
for (const target of targets) {
  const outfile = join(distDir, defaultName[target] ?? `fleet-backend-bun-${target.replace(/^bun-/, "")}`);
  console.log(`[build-backend-bun] building ${target} -> ${outfile}`);
  execFileSync("bun", ["build", "--compile", `--target=${target}`, entry, `--outfile=${outfile}`], {
    cwd: backendDir,
    stdio: "inherit",
  });
  const info = await stat(outfile);
  console.log(`[build-backend-bun] ${outfile} (${(info.size / 1024 / 1024).toFixed(1)} MiB)`);
}
