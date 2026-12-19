// Single-binary distribution of fleet-backend via `deno compile` (#174).
//
// Produces a self-contained executable (dist/fleet-backend-deno[-<target>]) that
// bundles the TypeScript backend, the express/ws/semver/pi-* runtime deps, the
// embedded prebuilt web UI (fleet-web-hub + fleet-web-fe dist) and the Deno
// runtime itself — no system Node.js or npm install is needed on the target.
//
// Usage:
//   node scripts/build-backend-deno.mjs [--target <rust-triple>]... [--no-web] [--rebuild-web]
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
// - The web UI (#174): src/main.ts imports "#embedded-hub" (package.json
//   "imports" -> the checked-in no-op stub src/embedded-hub.ts in checkout
//   mode). At bundle time we pass --alias:#embedded-hub=<generated entry> with
//   a real implementation that wires apps/fleet-web/apps/fleet-web-hub
//   src/hub.ts (bundled in) to an embedded manifest of the prebuilt
//   apps/fleet-web-fe dist (base64 module). The compiled binary therefore
//   serves the hub on FLEET_HUB_HOST/FLEET_HUB_PORT; checkout mode keeps the
//   stub and identical behavior.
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
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, dirname, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync } from "node:fs";
import { binaryOutName, ensureDenoBuildDeps, depInstallFailureMessage, embeddedAssetContentType, DENO_COMPILE_TARGETS } from "./backend-deno-shared.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(repoRoot, "apps", "fleet-backend");
const webRoot = join(repoRoot, "apps", "fleet-web");
const webFeDist = join(webRoot, "apps", "fleet-web-fe", "dist");
const esbuild = join(appDir, "node_modules", ".bin", "esbuild");
const distDir = process.env.FLEET_DENO_DIST_DIR ? resolve(process.env.FLEET_DENO_DIST_DIR) : join(repoRoot, "dist");

const { values: flags } = parseArgs({
  options: {
    target: { type: "string", multiple: true, short: "t" },
    deno: { type: "string", short: "d", default: process.env.DENO_BIN ?? "deno" },
    "no-web": { type: "boolean", default: false },
    "rebuild-web": { type: "boolean", default: false },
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

// Web embedding (#174): the frontend dist is built once here and inlined as a
// base64 manifest into the bundle via the generated "#embedded-hub" entry.
// fleet-web has its own package.json/node_modules (no workspace config); both
// the hub server deps (express, web-push, ...) and the prebuilt dist are needed.
function buildWebFrontend() {
  const markers = [join(webRoot, "node_modules", ".bin", "vite"), join(webRoot, "node_modules", "express", "package.json")];
  if (!markers.every(existsSync)) {
    console.log("$ npm ci (in apps/fleet-web)");
    if (spawnSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: webRoot, stdio: "inherit" }).status !== 0) {
      console.error("npm ci failed in apps/fleet-web; cannot embed the web UI.");
      process.exit(1);
    }
  }
  if (flags["rebuild-web"] || !existsSync(join(webFeDist, "index.html"))) {
    console.log("$ npm run build (in apps/fleet-web: vue-tsc + vite build of fleet-web-fe)");
    if (spawnSync("npm", ["run", "build"], { cwd: webRoot, stdio: "inherit" }).status !== 0) {
      console.error("Web frontend build failed; cannot embed the web UI.");
      process.exit(1);
    }
  }
}

/** Walk the built frontend dist and emit an ESM manifest of base64 bodies. */
function writeEmbeddedAssetsManifest(out) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(webFeDist);
  const entries = files
    .map((file) => {
      const key = `/${relative(webFeDist, file).split("\\").join("/")}`;
      return `  ${JSON.stringify(key)}: { base64: ${JSON.stringify(readFileSync(file).toString("base64"))}, type: ${JSON.stringify(embeddedAssetContentType(extname(file)))} },`;
    })
    .join("\n");
  const body = `// Generated by scripts/build-backend-deno.mjs — prebuilt fleet-web-fe dist inlined
// for the deno-compiled fleet-backend binary (#174). Not committed.
export const embeddedAssets = {
${entries}
};
`;
  writeFileSync(out, body);
}

const targets = flags.target?.length ? flags.target : [null];
let failed = 0;

for (const target of targets) {
  const out = join(distDir, binaryOutName(target));
  const scratch = mkdtempSync(join("/tmp", "fleet-backend-deno-entry."));
  let embedded = false;
  if (!flags["no-web"]) {
    try {
      buildWebFrontend();
      writeEmbeddedAssetsManifest(join(scratch, "embedded-assets.generated.mjs"));
      // Real "#embedded-hub" implementation: bundles the hub server and the
      // embedded frontend manifest into the backend bundle. Runtime behavior:
      // hub port/host come from FLEET_HUB_PORT/FLEET_HUB_HOST (launcher parity).
      const hubEntry = join(scratch, "embedded-hub-real.mjs");
      writeFileSync(
        hubEntry,
        `import { embeddedAssets } from "./embedded-assets.generated.mjs";
import { startHub } from ${JSON.stringify(join(webRoot, "apps", "fleet-web-hub", "src", "hub.ts"))};
export const EMBEDDED_UI_AVAILABLE = true;
export async function startEmbeddedHub(options) {
  await startHub({
    appDir: ${JSON.stringify(webRoot)},
    dev: false,
    configDirs: options.configDirs,
    managementFileFallback: options.managementFileFallback,
    repoRoot: process.env.FLEET_HOME ?? process.cwd(),
    embeddedAssets,
    port: Number(process.env.FLEET_HUB_PORT ?? "14781"),
    host: process.env.FLEET_HUB_HOST ?? "127.0.0.1",
  });
}
`,
      );
      embedded = true;
    } catch (error) {
      console.error(`Web UI embedding skipped/failed: ${error instanceof Error ? error.message : error}`);
      process.exit(1);
    }
  }

  // 1. Bundle the whole backend + dependency graph into one ESM file.
  const bundle = join(scratch, "bundle.mjs");
  console.log(`$ esbuild src/main.ts --bundle --platform=node --format=esm -> ${bundle}`);
  const esbuildArgs = [
    "src/main.ts", "--bundle", "--platform=node", "--format=esm",
    "--banner:js=import { createRequire as __createRequire } from \"node:module\"; const require = __createRequire(import.meta.url);",
    `--outfile=${bundle}`, "--log-level=warning",
    "--external:vite", // dev-only dynamic import; the embedded binary never uses it
  ];
  if (embedded) esbuildArgs.push(`--alias:#embedded-hub=${join(scratch, "embedded-hub-real.mjs")}`);
  const esbuildResult = spawnSync(esbuild, esbuildArgs, { cwd: appDir, stdio: "inherit" });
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
