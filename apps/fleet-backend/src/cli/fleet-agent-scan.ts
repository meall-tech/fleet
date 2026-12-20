// Issue #178 ship-blocker fix: the binary's service labels differ from the
// rollout-deployed labels on macOS (binary hub `meall-fleet-ui` vs rollout hub
// `com.meall.fleet.ui`), so the per-file refuse-to-clobber guard never fired
// and a second hub agent could be created next to a live one (both would fight
// over the hub port).
//
// Decision (documented in PR #177): keep the canonical labels as they are
// (renaming would strand existing installs of both the launcher and the
// binary), and instead widen the guard: before installing or refreshing a
// service, scan the user agent directories (~/Library/LaunchAgents on macOS,
// the systemd user unit dir on Linux) for ANY other Fleet service — any
// unit/plist whose name or label is fleet-ish and whose program points at a
// Fleet program (a fleet binary, or a checkout's src/main.ts run under node)
// — of the same kind (hub vs core). If one is found and it is not this
// binary's own file, refuse and name the found agent and its program.
// As a backstop for hubs, `fleet service install` also refuses when the hub
// port is already served by another process.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { installedUiServiceTarget } from "./service.js";

export type ServiceKind = "hub" | "core" | "unknown";

export interface ForeignFleetAgent {
  /** Absolute path of the offending unit/plist. */
  file: string;
  /** Plist Label, or the unit file name for systemd. */
  label: string;
  /** The program the agent points at (first ProgramArguments/ExecStart entry). */
  target: string;
}

/** The plist Label, or undefined for systemd units / unparseable files. */
export function plistLabel(text: string): string | undefined {
  return text.match(/<key>Label<\/key>\s*<string>([^<]*)<\/string>/)?.[1];
}

/**
 * Classify an installed unit/plist as hub, core, or unknown, from its label
 * and content: hubs mention FLEET_HUB_PORT or run a `ui` subcommand, cores
 * mention FLEET_PACK_BUNDLE_DIR or run a `serve` subcommand or carry a
 * fleet-backend-ish label.
 */
export function serviceKind(text: string, fileName = ""): ServiceKind {
  const label = plistLabel(text) ?? fileName;
  const args = programArgumentsText(text);
  if (/FLEET_HUB_PORT/.test(text) || /<string>ui<\/string>/.test(args) || /fleet[.\-_]?ui/i.test(label)) {
    return "hub";
  }
  if (
    /FLEET_PACK_BUNDLE_DIR/.test(text) ||
    /<string>serve<\/string>/.test(args) ||
    /fleet[.\-_]?backend|fleet-backend/i.test(label)
  ) {
    return "core";
  }
  return "unknown";
}

/** The raw ExecStart / ProgramArguments command text of a unit/plist. */
export function programArgumentsText(text: string): string {
  const execStart = text.match(/^ExecStart=(.+)$/m)?.[1];
  if (execStart) return execStart.trim();
  const program = text.match(/<key>ProgramArguments<\/key>[\s\S]*?<array>([\s\S]*?)<\/array>/)?.[1];
  return program ?? "";
}

/** True when the program path itself looks like a Fleet binary. */
export function isFleetBinaryPath(target: string): boolean {
  return /fleet/i.test(basename(target));
}

/**
 * Find another Fleet service of the given kind in the agent directories.
 *
 * Rules:
 * - Files this binary owns (`ownFiles`) are skipped: the per-file
 *   refuse-to-clobber guard already compares their program to `binaryPath`.
 * - Agents whose program IS this binary are ours (idempotent re-install).
 * - Same-kind agents pointing at any other Fleet program (a fleet binary or a
 *   checkout's src/main.ts under node) are foreign → refused.
 * - For hubs, a foreign agent is only refused when it would fight over the
 *   same hub port: its FLEET_HUB_PORT (or the 14781 default when unset) must
 *   equal `hubPort`. A genuinely isolated second instance on another port is
 *   allowed.
 * - Unknown-kind agents are only refused when their program is a fleet binary
 *   (conservative: never refuse on a random agent that merely mentions fleet).
 * - Other-kind agents (e.g. a hub when installing a core) are skipped: they do
 *   not fight over this service's identity, and the hub port backstop covers
 *   real conflicts.
 * - Only fleet-named agents (file name or plist label) are considered, so a
 *   random user service that happens to live in a fleet-ish path is ignored.
 */
export function findForeignFleetAgent(options: {
  kind: Exclude<ServiceKind, "unknown">;
  binaryPath: string;
  /** Hub install: the port we would use; a foreign hub on another port is not a conflict. */
  hubPort?: number | string;
  /** Agent directories to scan. */
  dirs: readonly string[];
  /** Files this binary manages itself; never scanned. */
  ownFiles: readonly string[];
  list: (dir: string) => readonly string[];
  read: (file: string) => string | undefined;
}): ForeignFleetAgent | undefined {
  const own = new Set(options.ownFiles);
  for (const dir of options.dirs) {
    let names: readonly string[];
    try {
      names = options.list(dir);
    } catch {
      continue; // no such dir → nothing installed there
    }
    for (const name of names) {
      if (!/\.(plist|service)$/.test(name)) continue;
      const file = join(dir, name);
      if (own.has(file)) continue;
      const text = options.read(file);
      if (!text) continue;
      const target = installedUiServiceTarget(text);
      if (!target) continue;
      if (target === options.binaryPath) continue; // an agent of this same binary
      const label = plistLabel(text) ?? name;
      const fleetNamed = /fleet/i.test(name) || /fleet/i.test(label);
      if (!fleetNamed) continue;
      const kind = serviceKind(text, name);
      if (kind !== options.kind && kind !== "unknown") continue;
      if (kind === "unknown" && !isFleetBinaryPath(target)) continue;
      if (kind === "hub" && options.hubPort !== undefined && foreignHubPort(text) !== String(options.hubPort)) {
        continue; // isolated instance on a different port — no conflict
      }
      // Same-kind foreign agent, or an unknown agent running a fleet binary:
      // also refuse a checkout-managed unit (node …/fleet/…/src/main.ts).
      const cmd = programArgumentsText(text);
      if (isFleetBinaryPath(target) || (/fleet/i.test(cmd) && /src[\/\\]main\.ts/.test(cmd))) {
        return { file, label, target };
      }
    }
  }
  return undefined;
}

/** The hub port an installed agent would use (FLEET_HUB_PORT, else the 14781 default). */
export function foreignHubPort(text: string): string {
  const plist = text.match(/<key>FLEET_HUB_PORT<\/key>\s*<string>(\d+)<\/string>/)?.[1];
  if (plist) return plist;
  return text.match(/FLEET_HUB_PORT=(\d+)/)?.[1] ?? "14781";
}

/** Real-filesystem scan deps. */
export function realScanDeps(): { list: (dir: string) => readonly string[]; read: (file: string) => string | undefined } {
  return {
    list: (dir) => {
      try {
        return readdirSync(dir);
      } catch {
        return [];
      }
    },
    read: (file) => {
      try {
        return readFileSync(file, "utf8");
      } catch {
        return undefined;
      }
    },
  };
}
