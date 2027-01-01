// `core` service management for the #175 single binary: the binary's own
// `fleet serve` backend as a systemd *user* service (Linux) or a per-user
// launchd agent (macOS). Checkout mode installs the core as a system unit
// (`/etc/systemd/system/meall-fleet-backend.service`, needs sudo); the binary
// prefers user-level so a plain `fleet install` needs no sudo, and never
// touches a checkout-managed system unit (refuse-to-clobber: that core already
// belongs to a checkout, and clobbering it would disrupt a live install).
//
// Degradation: on Linux without a usable systemd user bus, and on macOS
// without launchd, install/start report a clear message with foreground-run
// instructions instead of a stack trace. `fleet serve` alone keeps working.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { installedUiServiceTarget } from "./service.js";
import { findForeignFleetAgent, realScanDeps, type ForeignFleetAgent } from "./fleet-agent-scan.js";

export const CORE_UNIT_NAME = "meall-fleet-backend.service";
export const SYSTEM_UNIT_FILE = "/etc/systemd/system/meall-fleet-backend.service";
export const CORE_LAUNCHD_LABEL = "com.meall.fleet.backend";
export const CORE_LAUNCHD_PLIST = join(homedir(), "Library", "LaunchAgents", `${CORE_LAUNCHD_LABEL}.plist`);

export interface CoreServiceSpec {
  /** Absolute path of the compiled binary. */
  binaryPath: string;
  fleetHome: string;
  commandPath?: string;
  /** Embedded/extracted core pack bundle root (FLEET_PACK_BUNDLE_DIR). */
  packBundleDir?: string;
  workDir: string;
  logFile: string;
}

export function defaultCoreSpec(overrides: Partial<CoreServiceSpec> = {}): CoreServiceSpec {
  const home =
    process.env.FLEET_HOME ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet");
  return {
    binaryPath: resolve(process.execPath),
    fleetHome: home,
    commandPath: [...new Set((process.env.PATH ?? "").split(":").filter(p => p.startsWith("/") && !/[\x00-\x1f\x7f]/.test(p)))].join(":"),
    packBundleDir: process.env.FLEET_PACK_BUNDLE_DIR,
    workDir: process.env.FLEET_INVOKE_DIR ?? process.cwd(),
    logFile: join(home, "backend.log"),
    ...overrides,
  };
}

export function systemdCoreUnitText(spec: CoreServiceSpec): string {
  const lines = [
    "[Unit]",
    "Description=MeAll Fleet core (fleet-backend, binary install)",
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${spec.workDir}`,
    `Environment=FLEET_HOME=${spec.fleetHome}`,
    ...(spec.commandPath ? [`Environment="PATH=${spec.commandPath.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`] : []),
    ...(spec.packBundleDir ? [`Environment=FLEET_PACK_BUNDLE_DIR=${spec.packBundleDir}`] : []),
    `ExecStart=${spec.binaryPath} serve`,
    "Restart=on-failure",
    "RestartSec=3",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ];
  return lines.join("\n");
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function launchdCorePlistText(spec: CoreServiceSpec): string {
  const e = xmlEscape;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${e(CORE_LAUNCHD_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${e(spec.binaryPath)}</string>
    <string>serve</string>
  </array>
  <key>WorkingDirectory</key><string>${e(spec.workDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>${e(homedir())}</string>${spec.commandPath ? `\n    <key>PATH</key><string>${e(spec.commandPath)}</string>` : ""}
    <key>FLEET_HOME</key><string>${e(spec.fleetHome)}</string>${spec.packBundleDir ? `\n    <key>FLEET_PACK_BUNDLE_DIR</key><string>${e(spec.packBundleDir)}</string>` : ""}
  </dict>
  <key>RunAtLoad</key><false/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>${e(spec.logFile)}</string>
  <key>StandardErrorPath</key><string>${e(spec.logFile)}</string>
</dict>
</plist>
`;
}

/**
 * True when a systemd *user* instance can be talked to: `systemctl --user
 * is-system-running` exits 0 (running) or 1 (degraded but running). Connect
 * errors and "offline" mean the user bus is unusable → degrade.
 */
export function systemdUserAvailable(
  run: (args: string[]) => { status: number | null } = (args) => spawnSync("systemctl", ["--user", ...args]),
): boolean {
  try {
    const r = run(["is-system-running"]);
    return r.status === 0 || r.status === 1;
  } catch {
    return false;
  }
}

export const FOREGROUND_HINT =
  "Start the core in a foreground terminal instead: `fleet serve` (logs to stderr), " +
  "or run it under your own process manager.";

/** One action's outcome, so callers print and exit coherently (no hidden process.exit). */
export type ServiceAction =
  | { ok: true; note?: string }
  | { ok: false; reason: "refuse-clobber" | "degraded" | "external"; message: string };

export interface CoreServiceDeps {
  exists: (p: string) => boolean;
  readFile: (p: string) => string | undefined;
  writeFile: (p: string, text: string) => void;
  mkdir: (p: string) => void;
  unlink: (p: string) => void;
  run: (program: string, args: string[]) => { status: number | null };
  userAvailable: () => boolean;
  /** #178: lists a directory for the foreign-fleet-agent scan; absent → scan disabled. */
  list?: (dir: string) => readonly string[];
}

export function defaultCoreDeps(os = process.platform): CoreServiceDeps {
  return {
    exists: existsSync,
    readFile: (p) => (existsSync(p) ? readFileSync(p, "utf8") : undefined),
    writeFile: (p, text) => {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text);
    },
    mkdir: (p) => mkdirSync(p, { recursive: true }),
    unlink: (p) => unlinkSync(p),
    run: (program, args) => spawnSync(program, args, { stdio: "inherit" }),
    userAvailable: () => systemdUserAvailable(),
    list: (dir) => realScanDeps().list(dir),
  };
}

const systemctl = (deps: CoreServiceDeps, args: string[]) => deps.run("systemctl", ["--user", ...args]);
const launchctl = (deps: CoreServiceDeps, args: string[]) => deps.run("launchctl", args);

/**
 * The user-level core service manager. Guards:
 * - Linux: a system unit from a checkout (`/etc/systemd/system/…`) is never
 *   touched; installs report where the existing core lives and stop.
 * - Linux: no systemd user bus → degrade with foreground instructions.
 * - macOS: an existing plist pointing at another program is not clobbered.
 * - Linux/macOS: a user unit/plist pointing at another program is not clobbered.
 */
export function coreServiceCommands(
  spec: CoreServiceSpec = defaultCoreSpec(),
  os = process.platform,
  deps: CoreServiceDeps = defaultCoreDeps(os),
) {
  const unitFile = os === "darwin" ? CORE_LAUNCHD_PLIST : join(userUnitDir(), CORE_UNIT_NAME);
  const readCurrent = () => deps.readFile(unitFile);
  const systemUnitOnLinux = () => os === "linux" && deps.exists(SYSTEM_UNIT_FILE);

  const clobberRefusal = (): ServiceAction | undefined => {
    if (systemUnitOnLinux()) {
      return {
        ok: false,
        reason: "external",
        message:
          `A Fleet core is already managed by the system service ${SYSTEM_UNIT_FILE} (installed from a checkout).\n` +
          "The binary install does not duplicate or replace it. Keep using that core, or remove the\n" +
          "checkout's system unit first (`sudo systemctl disable --now meall-fleet-backend.service` and delete the file).",
      };
    }
    const target = installedUiServiceTarget(readCurrent());
    if (target && target !== spec.binaryPath) {
      return {
        ok: false,
        reason: "refuse-clobber",
        message:
          `A core service from another instance is installed (${target}); refusing to replace it.\n` +
          "Uninstall it first (its own instance's uninstall, or remove the unit file manually).",
      };
    }
    // #178: scan the user agent dir for ANY other Fleet core agent (e.g. one
    // deployed under a different label); never create a second core.
    const foreign = deps.list
      ? findForeignFleetAgent({
          kind: "core",
          binaryPath: spec.binaryPath,
          dirs: [dirname(unitFile)],
          ownFiles: [unitFile],
          list: deps.list,
          read: deps.readFile,
        })
      : undefined;
    if (foreign) {
      return foreignAgentRefusal(foreign);
    }
    return undefined;
  };

  const writeUnit = () => {
    deps.mkdir(dirname(unitFile));
    deps.mkdir(spec.fleetHome);
    deps.writeFile(unitFile, os === "darwin" ? launchdCorePlistText(spec) : systemdCoreUnitText(spec));
    if (os !== "darwin") {
      systemctl(deps, ["daemon-reload"]);
      systemctl(deps, ["enable", CORE_UNIT_NAME]);
    }
  };

  return {
    /** True when a unit/plist for this binary (or any binary) is installed. */
    installed: (): boolean => deps.exists(unitFile),
    unitFile: () => unitFile,
    install: (): ServiceAction => {
      const refusal = clobberRefusal();
      if (refusal) return refusal;
      if (os !== "darwin" && !deps.userAvailable()) {
        return {
          ok: false,
          reason: "degraded",
          message:
            "systemd user services are not available in this session (no usable user bus).\n" +
            FOREGROUND_HINT,
        };
      }
      writeUnit();
      return {
        ok: true,
        note: `Installed core service (${os === "darwin" ? `LaunchAgent ${CORE_LAUNCHD_PLIST}` : `user unit ${unitFile}`}).`,
      };
    },
    update: (options: { ifInstalled?: boolean } = {}): ServiceAction => {
      const refusal = clobberRefusal();
      if (refusal) return refusal;
      if (!deps.exists(unitFile)) {
        if (options.ifInstalled) return { ok: true, note: "Skipped core refresh: no core service for this binary is installed." };
        return { ok: false, reason: "external", message: "No core service is installed. Run: fleet service core install" };
      }
      if (os !== "darwin" && !deps.userAvailable()) {
        return { ok: false, reason: "degraded", message: `systemd user services are not available. ${FOREGROUND_HINT}` };
      }
      writeUnit();
      return { ok: true, note: `Refreshed core service to ${spec.binaryPath}. Restart to apply: fleet service core restart` };
    },
    start: (): ServiceAction => {
      if (os === "darwin") {
        const uid = userInfo().uid;
        const r = spawnStatus(launchctl(deps, ["print", `gui/${uid}/${CORE_LAUNCHD_LABEL}`]));
        if (!r) {
          // A disabled agent cannot be bootstrapped (launchctl fails with EIO,
          // e.g. after an upgrade flow ran `launchctl disable`); re-enable first.
          launchctl(deps, ["enable", `gui/${uid}/${CORE_LAUNCHD_LABEL}`]);
          launchctl(deps, ["bootstrap", `gui/${uid}`, CORE_LAUNCHD_PLIST]);
        }
        const k = launchctl(deps, ["kickstart", `gui/${uid}/${CORE_LAUNCHD_LABEL}`]);
        return k.status === 0 ? { ok: true } : { ok: false, reason: "external", message: `launchctl kickstart exited ${k.status}` };
      }
      if (!deps.userAvailable()) {
        return { ok: false, reason: "degraded", message: `systemd user services are not available. ${FOREGROUND_HINT}` };
      }
      const r = systemctl(deps, ["start", CORE_UNIT_NAME]);
      return r.status === 0 ? { ok: true } : { ok: false, reason: "external", message: `systemctl --user start exited ${r.status}` };
    },
    stop: (): ServiceAction => {
      if (os === "darwin") {
        launchctl(deps, ["bootout", `gui/${userInfo().uid}/${CORE_LAUNCHD_LABEL}`]);
        return { ok: true };
      }
      if (!deps.userAvailable()) return { ok: false, reason: "degraded", message: "systemd user services are not available." };
      const r = systemctl(deps, ["stop", CORE_UNIT_NAME]);
      return r.status === 0 ? { ok: true } : { ok: false, reason: "external", message: `systemctl --user stop exited ${r.status}` };
    },
    restart: (): ServiceAction => {
      if (os === "darwin") {
        launchctl(deps, ["bootout", `gui/${userInfo().uid}/${CORE_LAUNCHD_LABEL}`]);
        return coreServiceCommands(spec, os, deps).start();
      }
      if (!deps.userAvailable()) {
        return { ok: false, reason: "degraded", message: `systemd user services are not available. ${FOREGROUND_HINT}` };
      }
      const r = systemctl(deps, ["restart", CORE_UNIT_NAME]);
      return r.status === 0 ? { ok: true } : { ok: false, reason: "external", message: `systemctl --user restart exited ${r.status}` };
    },
    status: (): ServiceAction => {
      if (os === "darwin") {
        const r = spawnSync("launchctl", ["print", `gui/${userInfo().uid}/${CORE_LAUNCHD_LABEL}`], { encoding: "utf8" });
        const state = r.stdout?.match(/state = (\S+)/)?.[1];
        return state ? { ok: true, note: state } : { ok: false, reason: "external", message: `${CORE_LAUNCHD_LABEL} is not loaded` };
      }
      if (!deps.userAvailable()) return { ok: false, reason: "degraded", message: "systemd user services are not available." };
      const r = systemctl(deps, ["status", CORE_UNIT_NAME]);
      return r.status === 0 || r.status === 3 ? { ok: true } : { ok: false, reason: "external", message: `systemctl --user status exited ${r.status}` };
    },
    uninstall: (): ServiceAction => {
      if (systemUnitOnLinux()) {
        return {
          ok: false,
          reason: "external",
          message: `The core is managed by the system service ${SYSTEM_UNIT_FILE}; the binary install does not remove it.`,
        };
      }
      const target = installedUiServiceTarget(readCurrent());
      if (target && target !== spec.binaryPath) {
        return {
          ok: false,
          reason: "refuse-clobber",
          message: `A core service from another instance is installed (${target}); refusing to remove it.`,
        };
      }
      if (!deps.exists(unitFile)) return { ok: true, note: "No core service installed." };
      if (os === "darwin") {
        launchctl(deps, ["bootout", `gui/${userInfo().uid}/${CORE_LAUNCHD_LABEL}`]);
        deps.unlink(CORE_LAUNCHD_PLIST);
      } else {
        systemctl(deps, ["disable", "--now", CORE_UNIT_NAME]);
        deps.unlink(unitFile);
        systemctl(deps, ["daemon-reload"]);
      }
      return { ok: true, note: "Removed core service; Fleet data was kept." };
    },
  };
}

/** The user systemd unit dir (same location the launcher uses for the hub unit). */
export function userUnitDir(xdgConfigHome = process.env.XDG_CONFIG_HOME, home = homedir()): string {
  return join(xdgConfigHome ?? join(home, ".config"), "systemd", "user");
}

function spawnStatus(r: { status: number | null }): boolean {
  return r.status === 0;
}

/** #178 refusal message for a foreign Fleet agent found by the scan. */
function foreignAgentRefusal(found: ForeignFleetAgent): ServiceAction {
  return {
    ok: false,
    reason: "refuse-clobber",
    message:
      `A Fleet core service from another install is already present: ${found.label} (${found.file}), running ${found.target}.\n` +
      "Refusing to install a second core — the two would fight over the same backend.\n" +
      "Uninstall that one first (from its own install, or remove the unit/plist manually).",
  };
}

// Re-exported for callers that want one shared service-reading helper.
export { installedUiServiceTarget };
