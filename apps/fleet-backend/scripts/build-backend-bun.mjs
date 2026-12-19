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
//
// Monorepo note (review feedback on the PR for #175): fleet-backend has no workspace
// config; each app dir carries its own package.json/lockfile. The backend bundles
// fleet-sdk sources (../../fleet-sdk/src/...), which import @earendil-works/pi-durable.
// Bun resolves that package from the importing file's node_modules chain, so
// apps/fleet-sdk must have its dependencies installed too — a bare
// `bun install` in apps/fleet-backend is not enough. ensureBundledDeps() below
// installs each required app's dependencies with Bun before bundling and fails with
// a clear message when the packages cannot be fetched (offline).
import { execFileSync } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureBundledDeps } from "./ensure-deps.mjs";

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(backendDir, "..", "..");
const distDir = resolve(repoRoot, "dist");
const entry = join(backendDir, "src", "main.ts");

const targets = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["bun-linux-x64"];

const defaultName = { "bun-linux-x64": "fleet-backend-bun" };

for (const appDir of await ensureBundledDeps(repoRoot)) {
  console.log(`[build-backend-bun] installed dependencies for ${appDir} (bun install)`);
}

// Fleet version = the repo's own release train (latest GitHub release), not the
// pi-* dependency family. Synced into package.json so the compiled binary's
// `fleet --version` matches the release the binary is built from (#175).
const { syncReleaseVersion } = await import("./fleet-release-version.mjs");
console.log(`[build-backend-bun] fleet version: ${await syncReleaseVersion(backendDir)}`);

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
