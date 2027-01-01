// #175 (full distribution): build the single self-contained fleet executable —
// backend + Web UI hub (frontend dist embedded with --asset) + TUI + launcher-
// level CLI subcommands (install/uninstall/service/status) — with
// `bun build --compile`, entry apps/fleet-backend/src/bin.ts.
//
// Output: dist/fleet-<os>-<arch> for every target (#179: uniform release-asset
// naming, no bare `fleet`); targets like build-backend-bun.mjs
// (bun-linux-x64 default). ./fleet and checkout mode are untouched.
//
// Unlike the backend-only PoC binary, this build also needs the fleet-web
// frontend built once (vite). The FE toolchain runs on node/npm at *build*
// time; the artifact itself still needs no node/npm at runtime. Set
// FLEET_BUN_SKIP_WEB_BUILD=1 to reuse an existing apps/fleet-web-fe/dist.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureBundledDeps } from "./ensure-deps.mjs";
import { artifactName, bunTarget } from "./fleet-target-name.mjs";

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(backendDir, "..", "..");
const distDir = resolve(repoRoot, "dist");
const entry = join(backendDir, "src", "bin.ts");
const webApp = resolve(repoRoot, "apps", "fleet-web");
const feDist = join(webApp, "apps", "fleet-web-fe", "dist");

const targets = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["bun-linux-x64"];

// #179: every artifact is named fleet-<os>-<arch> (fleet-linux-x64,
// fleet-linux-arm64, fleet-darwin-x64, fleet-darwin-arm64) so the release
// assets are consistent and the four SHA256 hashes can live in one
// SHA256SUMS file without filename collisions.

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { cwd: repoRoot, stdio: "inherit", ...opts });

for (const appDir of await ensureBundledDeps(repoRoot)) {
  console.log(`[build-fleet-bun] installed dependencies for ${appDir} (bun install)`);
}

// Fleet version = the repo's own release train (latest GitHub release), not the
// pi-* dependency family. Synced into package.json so the compiled binary's
// `fleet --version` matches the release the binary is built from (#175).
const { syncReleaseVersion } = await import("./fleet-release-version.mjs");
console.log(`[build-fleet-bun] fleet version: ${await syncReleaseVersion(backendDir)}`);

// Fleet-web deps: vite/vue/tsc live in apps/fleet-web/node_modules (workspace root).
if (!existsSync(join(webApp, "node_modules", ".package-lock.json"))) {
  console.log("[build-fleet-bun] installing fleet-web dependencies (npm ci)");
  run("npm", ["--prefix", webApp, "ci", "--no-audit", "--no-fund", "--loglevel=error"]);
}

// Frontend dist, built once and embedded into the binary as static assets.
if (process.env.FLEET_BUN_SKIP_WEB_BUILD !== "1" || !existsSync(join(feDist, "index.html"))) {
  console.log("[build-fleet-bun] building fleet-web-fe (vite)");
  run("npm", ["--prefix", webApp, "run", "-s", "build:fe"]);
}
if (!existsSync(join(feDist, "index.html"))) {
  console.error(`[build-fleet-bun] frontend dist not found at ${feDist}`);
  process.exit(1);
}

// Core pack bundle (#154/#175): provision pack sources' dependencies (the
// bundle archives are built from the pack sources, which bundle their own
// deps), build every bundle archive, and stage a self-contained bundle dir
// (packs/bundle.json + archives) that is embedded in the binary with a second
// --asset. `fleet install` extracts it into FLEET_HOME and points the core
// service's FLEET_PACK_BUNDLE_DIR at it, so a fresh machine gets the full
// bundle without node/npm or a checkout.
const bundleStage = join(distDir, "fleet-bundle");
console.log("[build-fleet-bun] building the core pack bundle (npm run pack:bundle)");
await provisionPacks(repoRoot, "bun");
run("npm", ["--prefix", backendDir, "run", "-s", "pack:bundle"]);
await stageBundle(repoRoot, bundleStage);
console.log(`[build-fleet-bun] bundle staged at ${bundleStage}`);

// #187: stage the backend prompts (the single canonical pack-authoring.md) as
// a third --asset so the compiled binary can serve pack_authoring_guide
// without ENOENT on /$bunfs paths.
const promptsStage = join(distDir, "fleet-prompts");
await stagePrompts(backendDir, promptsStage);
console.log(`[build-fleet-bun] prompts staged at ${promptsStage}`);

async function stagePrompts(backendDir, stageDir) {
  const { rm, mkdir, copyFile, readdir } = await import("node:fs/promises");
  const sourceDir = join(backendDir, "prompts");
  if (!existsSync(join(sourceDir, "pack-authoring.md"))) {
    console.error(`[build-fleet-bun] prompts/pack-authoring.md not found at ${sourceDir}`);
    process.exit(1);
  }
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(join(stageDir, "prompts"), { recursive: true });
  for (const file of await readdir(sourceDir)) {
    await copyFile(join(sourceDir, file), join(stageDir, "prompts", file));
  }
}

async function provisionPacks(repoRoot, bin) {
  const { existsSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const manifest = JSON.parse(existsSync(join(repoRoot, "packs", "bundle.json"))
    ? readFileSync(join(repoRoot, "packs", "bundle.json"), "utf8")
    : "{}\n");
  for (const pack of manifest.packs ?? []) {
    const dir = pack.source ? join(repoRoot, pack.source) : undefined;
    if (!dir || !existsSync(join(dir, "package.json"))) continue;
    if (existsSync(join(dir, "node_modules", ".package-lock.json"))) continue;
    console.log(`[build-fleet-bun] provisioning pack deps (${bin} install): ${pack.source}`);
    execFileSync(bin, ["install", "--frozen-lockfile"], { cwd: dir, stdio: "inherit" });
  }
}

async function stageBundle(repoRoot, stageDir, clear = true) {
  const { rm, mkdir, copyFile, readFile, writeFile } = await import("node:fs/promises");
  if (clear) await rm(stageDir, { recursive: true, force: true });
  await mkdir(join(stageDir, "packs"), { recursive: true });
  await copyFile(join(repoRoot, "packs", "bundle.json"), join(stageDir, "packs", "bundle.json"));
  const manifest = JSON.parse(await readFile(join(repoRoot, "packs", "bundle.json"), "utf8"));
  for (const pack of manifest.packs) {
    if (!pack.archive) continue;
    const out = join(stageDir, pack.archive);
    await mkdir(join(out, ".."), { recursive: true });
    await copyFile(join(repoRoot, pack.archive), out);
  }
}

const { stageDistributionSources } = await import("../../../scripts/stage-distribution-sources.mjs");
const sourcesStage = join(distDir, "fleet-sources");
console.log(`[build-fleet-bun] staged ${await stageDistributionSources(repoRoot, sourcesStage)} deployment/tooling source files`);
await stageBundle(repoRoot, sourcesStage, false);

await mkdir(distDir, { recursive: true });
for (const target of targets) {
  const outfile = join(distDir, artifactName(target));
  console.log(`[build-fleet-bun] building ${target} -> ${outfile}`);
  execFileSync(
    "bun",
    ["build", "--compile", `--target=${bunTarget(target)}`, `--asset=${feDist}`, `--asset=${bundleStage}`, `--asset=${promptsStage}`, `--asset=${sourcesStage}`, entry, `--outfile=${outfile}`],
    { cwd: backendDir, stdio: "inherit" },
  );
  const info = statSync(outfile);
  console.log(`[build-fleet-bun] ${outfile} (${(info.size / 1024 / 1024).toFixed(1)} MiB)`);
}
