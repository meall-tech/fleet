// Shared bits for the deno-compiled fleet-backend distribution (#174), kept in
// a pure module so unit tests can exercise them without spawning deno/esbuild.
import { join } from "node:path";
export const BINARY_BASENAME = "fleet-backend-deno";

/** rust triples accepted by `deno compile --target`. */
export const DENO_COMPILE_TARGETS = new Set([
  "x86_64-unknown-linux-gnu",
  "aarch64-unknown-linux-gnu",
  "x86_64-apple-darwin",
  "aarch64-apple-darwin",
  "x86_64-pc-windows-msvc",
]);

/** Output file name for a binary: host build has no suffix, cross builds do. */
export function binaryOutName(target) {
  if (!target) return BINARY_BASENAME;
  const parts = target.split("-");
  return `${BINARY_BASENAME}-${parts[0]}-${parts[2]}`;
}

/** The esbuild banner that supplies a createRequire-based `require` inside the
 *  bundled ESM (CJS deps like debug/express do dynamic require of node builtins). */
export const ESBUILD_BANNER =
  'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);';

/**
 * Dependency-install markers per app, relative to that app's root.
 *
 * This is a monorepo WITHOUT workspace config: each app has its own
 * package.json/lockfile and its own node_modules, and fleet-backend bundles
 * apps/fleet-sdk sources (which import @earendil-works/pi-durable). esbuild
 * resolves those imports by walking up from apps/fleet-sdk/src, so a build from
 * a clean state fails unless BOTH apps' dependencies are installed. The markers
 * below are the cheapest files that prove an app's node_modules is populated.
 */
export const DEP_INSTALL_MARKERS = {
  "fleet-backend": ["node_modules/.bin/esbuild", "node_modules/@earendil-works/pi-durable/package.json"],
  "fleet-sdk": ["node_modules/@earendil-works/pi-durable/package.json"],
};

/**
 * Verify (and if missing, trigger) the per-app dependency installs the deno
 * build needs. Returns { ok, installed, missing }: `installed` lists apps for
 * which npm ci was actually run and succeeded, `missing` lists apps whose
 * markers are still absent afterwards (e.g. offline npm ci failure).
 *
 * All I/O is injected so unit tests can exercise the logic without touching a
 * real checkout: `exists` (path => boolean), `runNpmCi` (appDir => {status}).
 */
export function ensureDenoBuildDeps({ appRoot, sdkRoot, exists, runNpmCi, log = () => {} }) {
  const apps = [
    { name: "apps/fleet-backend", root: appRoot, markers: DEP_INSTALL_MARKERS["fleet-backend"] },
    { name: "apps/fleet-sdk", root: sdkRoot, markers: DEP_INSTALL_MARKERS["fleet-sdk"] },
  ];
  const installed = [];
  const missing = [];
  for (const app of apps) {
    if (app.markers.every((m) => exists(join(app.root, m)))) continue;
    log(`node_modules incomplete in ${app.name}; running npm ci (lockfile install)`);
    const result = runNpmCi(app.root);
    if (result?.status === 0 && app.markers.every((m) => exists(join(app.root, m)))) {
      installed.push(app.name);
      continue;
    }
    missing.push(app.name);
  }
  return { ok: missing.length === 0, installed, missing };
}

/** Clear failure text for the offline / broken-install case. */
export function depInstallFailureMessage(missing) {
  return [
    `deno build cannot proceed: dependencies missing in ${missing.join(" and ")} after attempted \`npm ci\`.`,
    "This monorepo has no workspace config: apps/fleet-backend AND apps/fleet-sdk must each have their dependencies installed from their own lockfile before bundling (fleet-backend's esbuild bundle resolves @earendil-works/pi-durable from apps/fleet-sdk sources).",
    "If you are offline, install dependencies on a networked machine (npm ci in each app dir) or use a prebuilt binary instead of building from source.",
  ].join("\n");
}
