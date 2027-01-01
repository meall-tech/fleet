// #175 (review feedback on the binary-build PR): fleet-backend has no workspace
// config, so each app under apps/ has its own package.json/lockfile/node_modules.
// The backend bundles fleet-sdk sources, which import @earendil-works/pi-durable
// from fleet-sdk's own node_modules — so `bun install` must have run there too
// before `bun build --compile`, or Bun fails with
// `Could not resolve: @earendil-works/pi-durable`.
//
// The full-distribution build (build:full) additionally bundles the TUI, so
// apps/fleet-tui is part of the bundled set too (real-world finding: a clean
// build failed with `Could not resolve: @earendil-works/pi-tui` until
// apps/fleet-tui was provisioned — #175 hardening).
//
// This helper probes each app dir the backend bundles for the packages Bun must
// resolve and installs missing/incomplete dependency trees with Bun, failing with
// a clear, actionable message when that is impossible (offline machine, no bun).
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export function bundledAppDirs() {
  return [
    "apps/fleet-backend",
    "apps/fleet-sdk",
    "apps/fleet-tui",
    "apps/fleet-browser-bridge",
  ];
}

/** Packages Bun must resolve from a given app's node_modules for the bundle to link. */
export function requiredPackages(appDir) {
  const byDir = {
    "apps/fleet-backend": ["express/package.json", "ws/package.json"],
    "apps/fleet-sdk": ["@earendil-works/pi-durable/package.json"],
    "apps/fleet-browser-bridge": ["ws/package.json"],
    "apps/fleet-tui": ["@earendil-works/pi-tui/package.json", "marked/package.json"],
  };
  return byDir[appDir] ?? [];
}

/**
 * True when node_modules in `repoRoot/appDir` contains a complete-install marker
 * (.package-lock.json, written by both npm and Bun) and every package Bun must
 * resolve from this app. `exists` is injectable for tests.
 */
export function depsInstalled(repoRoot, appDir, exists = existsSync) {
  const probes = [
    join(repoRoot, appDir, "node_modules", ".package-lock.json"),
    ...requiredPackages(appDir).map((pkg) => join(repoRoot, appDir, "node_modules", ...pkg.split("/"))),
  ];
  return probes.every((probe) => exists(probe));
}

/**
 * Run `bun install` in every bundled app whose dependency tree is missing or
 * incomplete. Returns the list of apps that were installed.
 * Injectables: `exists` (probe) and `run(cwd, args)` (spawn, resolves
 * `{ status, error? }`) — both used by tests. Throws a descriptive Error when
 * bun is absent or an install fails.
 */
export async function ensureBundledDeps(repoRoot, options = {}) {
  const exists = options.exists ?? existsSync;
  const run = options.run ?? defaultRun;
  const installed = [];
  for (const appDir of bundledAppDirs()) {
    if (depsInstalled(repoRoot, appDir, exists)) continue;
    const result = await run(join(repoRoot, appDir), ["install"]);
    if (result?.error?.code === "ENOENT") {
      throw new Error(
        "'bun' executable not found. Install Bun (https://bun.sh) to build the single binary.",
      );
    }
    if (!result || result.status !== 0) {
      throw new Error(
        `'bun install' failed in ${appDir} (exit status ${result?.status ?? "unknown"}).\n` +
          "The build needs every bundled app in this monorepo (fleet-backend, fleet-sdk and " +
          "fleet-tui) to have its " +
          "dependencies installed at least once — see apps/fleet-backend/README.md. " +
          "If this machine is offline, run 'bun install' (or 'npm ci') in each app on a networked " +
          "machine and copy the node_modules over, or use checkout mode (./fleet) instead.",
      );
    }
    installed.push(appDir);
  }
  return installed;
}

function defaultRun(cwd, args) {
  return execFileP("bun", args, { cwd }).then(
    (v) => ({ status: 0, stdout: v.stdout, stderr: v.stderr }),
    (err) => ({ status: err.code ?? 1, error: err }),
  );
}
