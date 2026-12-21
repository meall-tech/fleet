// `service` subcommands for the #175 single binary: install/update/start/stop/
// restart/status/uninstall of the local Web UI hub service, with unit/plist
// semantics matching the ./fleet launcher (meall-fleet-ui.service on Linux
// systemd, meall-fleet-ui LaunchAgent on macOS launchd) except that
// ExecStart/ProgramArguments run this binary's `ui` subcommand instead of
// `./fleet ui` (no node, no checkout needed at runtime).
//
// The launcher's refuse-to-replace guard is preserved: if an installed service
// points at some other program (another checkout), installation is refused.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { findForeignFleetAgent, realScanDeps, type ForeignFleetAgent } from "./fleet-agent-scan.js";

export const UNIT_DIR = join(
  process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
  "systemd",
  "user",
);
export const UNIT_NAME = "meall-fleet-ui.service";
export const UNIT_FILE = join(UNIT_DIR, UNIT_NAME);
export const LAUNCHD_DIR = join(homedir(), "Library", "LaunchAgents");
export const LAUNCHD_LABEL = "meall-fleet-ui";
export const LAUNCHD_PLIST = join(LAUNCHD_DIR, `${LAUNCHD_LABEL}.plist`);

export interface UiServiceSpec {
  /** Absolute path of the compiled binary. */
  binaryPath: string;
  fleetHome: string;
  hubHost: string;
  hubPort: number | string;
  /** WorkingDirectory for the unit; where fleet-network.yaml is expected. */
  workDir: string;
  logFile: string;
}

export function defaultSpec(): UiServiceSpec {
  // In a compiled Bun binary argv[1] is a virtual "/$bunfs" path;
  // process.execPath is the real executable on disk.
  const binaryPath = resolve(process.execPath);
  const invokeDir = process.env.FLEET_INVOKE_DIR ?? process.cwd();
  return {
    binaryPath,
    fleetHome:
      process.env.FLEET_HOME ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet"),
    hubHost: process.env.FLEET_HUB_HOST ?? "127.0.0.1",
    hubPort: process.env.FLEET_HUB_PORT ?? 14781,
    workDir: serviceWorkDir(invokeDir),
    logFile: join(
      process.env.FLEET_HOME ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "meall-fleet"),
      "ui.log",
    ),
  };
}

/** Working directory of the installed service: the nearest fleet-network.yaml dir, else $HOME. */
export function serviceWorkDir(invokeDir: string, exists: (p: string) => boolean = existsSync, home = homedir()): string {
  if (process.env.FLEET_NETWORK_FILE) return dirname(process.env.FLEET_NETWORK_FILE);
  let dir = resolve(invokeDir);
  while (true) {
    if (exists(join(dir, "fleet-network.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return home;
    dir = parent;
  }
}

export function systemdUnitText(spec: UiServiceSpec): string {
  return [
    "[Unit]",
    "Description=MeAll Fleet local UI hub",
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${spec.workDir}`,
    `Environment=FLEET_HOME=${spec.fleetHome}`,
    `Environment=FLEET_HUB_APP_DIR=${spec.workDir}`,
    `Environment=FLEET_HUB_HOST=${spec.hubHost}`,
    `Environment=FLEET_HUB_PORT=${spec.hubPort}`,
    `ExecStart=${spec.binaryPath} ui`,
    "Restart=on-failure",
    "RestartSec=3",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function launchdPlistText(spec: UiServiceSpec): string {
  const e = xmlEscape;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${e(LAUNCHD_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${e(spec.binaryPath)}</string>
    <string>ui</string>
  </array>
  <key>WorkingDirectory</key><string>${e(spec.workDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>${e(homedir())}</string>
    <key>FLEET_HOME</key><string>${e(spec.fleetHome)}</string>
    <key>FLEET_HUB_APP_DIR</key><string>${e(spec.workDir)}</string>
    <key>FLEET_HUB_HOST</key><string>${e(spec.hubHost)}</string>
    <key>FLEET_HUB_PORT</key><string>${e(String(spec.hubPort))}</string>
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
 * The program an installed unit/plist currently points at (first argument of
 * ExecStart / ProgramArguments), or undefined when nothing is installed or the
 * file is unparseable.
 */
export function installedUiServiceTarget(
  text: string | undefined,
): string | undefined {
  if (!text) return undefined;
  const execStart = text.match(/^ExecStart=(.+)$/m)?.[1];
  if (execStart) return execStart.trim().split(/\s+/)[0];
  const program = text.match(/<key>ProgramArguments<\/key>[\s\S]*?<array>([\s\S]*?)<\/array>/)?.[1];
  const first = program?.match(/<string>([^<]*)<\/string>/)?.[1];
  return first;
}

export function readUnitText(
  os = process.platform,
  read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : undefined),
): string | undefined {
  return os === "darwin" ? read(LAUNCHD_PLIST) : read(UNIT_FILE);
}

export function uiServiceInstalled(os = process.platform): boolean {
  return os === "darwin" ? existsSync(LAUNCHD_PLIST) : existsSync(UNIT_FILE);
}

function systemctl(...args: string[]) {
  const r = spawnSync("systemctl", ["--user", ...args], { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

/** Injectables for the #178 foreign-fleet-agent scan and the hub-port backstop. */
export interface HubGuardDeps {
  list: (dir: string) => readonly string[];
  read: (file: string) => string | undefined;
  /** Resolve true when something already serves (host, port). */
  portInUse: (host: string, port: number) => Promise<boolean> | boolean;
}

export function defaultHubGuardDeps(): HubGuardDeps {
  return {
    ...realScanDeps(),
    portInUse: (host, port) => probePortInUse(host, port),
  };
}

/** True when a TCP connection to host:port succeeds (something is listening). */
export async function probePortInUse(host: string, port: number, timeoutMs = 750): Promise<boolean> {
  const net = await import("node:net");
  return new Promise((resolveProbe) => {
    const socket = new net.Socket();
    const done = (result: boolean) => {
      socket.destroy();
      resolveProbe(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.once("connect", () => done(true));
    socket.connect(port, host);
  });
}

export function serviceCommands(
  spec = defaultSpec(),
  os = process.platform,
  readUnit = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : undefined),
  // #178: undefined in tests without explicit guard deps keeps the old
  // behaviour; production call sites pass defaultHubGuardDeps().
  guard: HubGuardDeps | undefined,
) {
  const readUnitTextForOs = () => readUnitText(os, readUnit);
  const writeUnit = () => {
    mkdirSync(dirname(os === "darwin" ? LAUNCHD_PLIST : UNIT_FILE), { recursive: true });
    mkdirSync(spec.fleetHome, { recursive: true });
    if (os === "darwin") writeFileSync(LAUNCHD_PLIST, launchdPlistText(spec));
    else {
      writeFileSync(UNIT_FILE, systemdUnitText(spec));
      systemctl("daemon-reload");
      systemctl("enable", UNIT_NAME);
    }
  };
  const ownFile = os === "darwin" ? LAUNCHD_PLIST : UNIT_FILE;
  const agentDirs = os === "darwin" ? [LAUNCHD_DIR] : [dirname(UNIT_FILE)];

  /** #178: any other Fleet hub agent whose program is not this binary → refuse, naming it. */
  const foreignAgent = (): ForeignFleetAgent | undefined =>
    guard
      ? findForeignFleetAgent({
          kind: "hub",
          binaryPath: spec.binaryPath,
          hubPort: spec.hubPort,
          dirs: agentDirs,
          ownFiles: [ownFile],
          list: guard.list,
          read: guard.read,
        })
      : undefined;

  const foreignRefusal = (): boolean => {
    const found = foreignAgent();
    if (!found) return false;
    console.error(
      `A Fleet Web UI hub from another install is already present: ${found.label} (${found.file}), running ${found.target}.\n` +
        "Refusing to install a second hub — the two would fight over the hub port.\n" +
        "Uninstall that one first (from its own install: `fleet service uninstall`, or remove the plist/unit manually).",
    );
    return true;
  };

  return {
    install: async () => {
      if (foreignRefusal()) process.exit(1);
      const existing = readUnitTextForOs();
      const target = installedUiServiceTarget(existing);
      if (target && target !== spec.binaryPath) {
        console.error(
          `A Web UI service from another checkout/instance is installed (${target}); refusing to replace it.\n` +
            "Uninstall it first: its own checkout's `./fleet service uninstall` (or remove the unit manually).",
        );
        process.exit(1);
      }
      // #178 backstop: with nothing compatible installed, refuse when the hub
      // port is already served by another process (a second hub would fight
      // over it even when its plist is not fleet-named).
      if (!target && guard) {
        const port = Number(spec.hubPort);
        if (Number.isFinite(port) && (await guard.portInUse(spec.hubHost, port))) {
          console.error(
            `Port ${port} on ${spec.hubHost} is already served by another process (possibly a Fleet hub from another install);\n` +
              "refusing to install a second hub. Stop that process first, or pick another port with FLEET_HUB_PORT.",
          );
          process.exit(1);
        }
      }
      writeUnit();
      console.log(
        os === "darwin"
          ? `Installed LaunchAgent at ${LAUNCHD_PLIST}. Start it with: fleet service start`
          : `Installed user service. Start it with: fleet service start`,
      );
    },
    update: async (options: { ifInstalled?: boolean } = {}) => {
      if (foreignRefusal()) process.exit(1);
      const existing = readUnitTextForOs();
      const target = installedUiServiceTarget(existing);
      if (target && target !== spec.binaryPath) {
        if (options.ifInstalled) {
          console.log("Skipped Web UI refresh: no UI service for this binary is installed.");
          return;
        }
        console.error(
          `A Web UI service from another checkout/instance is installed (${target}); refusing to replace it.`,
        );
        process.exit(1);
      }
      if (!existing) {
        if (options.ifInstalled) {
          console.log("Skipped Web UI refresh: no UI service for this binary is installed.");
          return;
        }
        console.error("No UI service is installed. Run: fleet service install");
        process.exit(1);
      }
      // Binary mode: there is no web build to rebuild — rewriting the unit is
      // how the service picks up a moved/replaced binary.
      writeUnit();
      console.log(`Refreshed service definition to ${spec.binaryPath}. Restart to apply: fleet service restart`);
    },
    start: () => {
      if (os === "darwin") {
        const uid = userInfo().uid;
        const r = spawnSync("launchctl", ["print", `gui/${uid}/${LAUNCHD_LABEL}`], { stdio: "ignore" });
        if (r.status !== 0) {
          // A disabled agent cannot be bootstrapped (launchctl fails with EIO,
          // e.g. after an upgrade flow ran `launchctl disable`); re-enable first.
          spawnSync("launchctl", ["enable", `gui/${uid}/${LAUNCHD_LABEL}`], { stdio: "ignore" });
          spawnSync("launchctl", ["bootstrap", `gui/${uid}`, LAUNCHD_PLIST], { stdio: "inherit" });
        }
        const k = spawnSync("launchctl", ["kickstart", `gui/${uid}/${LAUNCHD_LABEL}`], { stdio: "inherit" });
        if (k.status !== 0) process.exit(k.status ?? 1);
      } else systemctl("start", UNIT_NAME);
    },
    stop: () => {
      if (os === "darwin") {
        spawnSync("launchctl", ["bootout", `gui/${userInfo().uid}/${LAUNCHD_LABEL}`], { stdio: "ignore" });
      } else systemctl("stop", UNIT_NAME);
    },
    restart: () => {
      if (os === "darwin") {
        spawnSync("launchctl", ["bootout", `gui/${userInfo().uid}/${LAUNCHD_LABEL}`], { stdio: "ignore" });
        serviceCommands(spec, os, readUnit, guard).start();
      } else {
        systemctl("restart", UNIT_NAME);
      }
    },
    status: () => {
      if (os === "darwin") {
        const uid = userInfo().uid;
        const r = spawnSync("launchctl", ["print", `gui/${uid}/${LAUNCHD_LABEL}`], { encoding: "utf8" });
        if (r.status !== 0) {
          console.error("meall-fleet-ui is not loaded (no plist installed? run: fleet service install)");
          process.exit(1);
        }
        const state = r.stdout?.match(/state = (\S+)/)?.[1];
        console.log(state ?? "unknown");
      } else systemctl("status", UNIT_NAME);
    },
    uninstall: () => {
      // Mirror the launcher's guard: never remove a service that belongs to
      // another checkout/instance — the user must uninstall it from there.
      const target = installedUiServiceTarget(readUnitTextForOs());
      if (target && target !== spec.binaryPath) {
        console.error(
          `A Web UI service from another checkout/instance is installed (${target}); refusing to remove it.\n` +
            "Uninstall it first: its own checkout's `./fleet service uninstall` (or remove the unit manually).",
        );
        process.exit(1);
      }
      if (os === "darwin") {
        spawnSync("launchctl", ["bootout", `gui/${userInfo().uid}/${LAUNCHD_LABEL}`], { stdio: "ignore" });
        if (existsSync(LAUNCHD_PLIST)) unlinkSync(LAUNCHD_PLIST);
      } else {
        systemctl("disable", "--now", UNIT_NAME);
        if (existsSync(UNIT_FILE)) unlinkSync(UNIT_FILE);
        systemctl("daemon-reload");
      }
      console.log(`Removed service unit; Fleet data in ${spec.fleetHome} was kept.`);
    },
  };
}

