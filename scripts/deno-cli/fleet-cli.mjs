#!/usr/bin/env deno
// fleet CLI binary (deno compile) — launcher-level commands without a checkout (#174).
//
// Covers the ./fleet commands a machine without Node/npm needs:
//   service install|uninstall|start|stop|restart|status   (systemd user unit on Linux,
//                                                         LaunchAgent plist on macOS,
//                                                         same semantics as ./fleet service)
//   install [--name ID]      seed FLEET_HOME (backend.env token + starter fleet-network.yaml),
//                            then service install + start
//   uninstall                service uninstall; data in FLEET_HOME is kept
//   setup                    no-op: runtime dependencies are embedded in the binary
//   status [--json]          same device summary the ./fleet status prints (hub /api/network)
//   update                   how to update a binary install
//
// Not bundled (documented in docs/install-and-upgrade.md): the checkout-only
// commands (device/network/core/pack/docs/browser, ./fleet ui, ./fleet tui
// stays available as the separate fleet-tui-deno binary).
//
// This file uses only node:* builtins so `deno compile` can compile it directly.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  CHECKOUT_UI_UNIT_LABEL,
  LAUNCHD_LABEL,
  UNIT_LABEL,
  launchdPlistPath,
  looksLikeForeignFleetService,
  renderLaunchdPlist,
  renderSystemdUnit,
  serviceBelongsToThisInstall,
  unitFilePath,
} from "./service-spec.mjs";

const isDarwin = platform() === "darwin";
const isLinux = platform() === "linux";

const cliBinaryPath = resolve(globalThis.Deno ? Deno.execPath() : process.execPath);

/**
 * The service runs the fleet-backend-deno binary (it serves both the device API
 * and the embedded web UI hub). The CLI and backend are installed as a pair in
 * the same directory (PATH install drops both); FLEET_BACKEND_BIN overrides.
 */
function backendBinaryPath() {
  const sibling = ownerBinaryPath();
  if (!existsSync(sibling))
    fail(
      `Cannot find the fleet backend binary next to the CLI (looked for ${sibling}).` +
        " Install fleet-backend-deno and fleet-cli-deno in the same directory, or set FLEET_BACKEND_BIN.",
    );
  return sibling;
}

/** Path of the backend binary this install owns (for ownership checks): FLEET_BACKEND_BIN if set,
 *  otherwise the colocated fleet-backend-deno even when it is not present yet. */
function ownerBinaryPath() {
  const explicit = process.env.FLEET_BACKEND_BIN;
  if (explicit) return resolve(explicit);
  return join(dirname(cliBinaryPath), platform() === "win32" ? "fleet-backend-deno.exe" : "fleet-backend-deno");
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

function envDefault(name, fallback) {
  const value = process.env[name];
  return value && value.trim() ? value : fallback;
}

function fleetHome() {
  return resolve(envDefault("FLEET_HOME", join(envDefault("XDG_DATA_HOME", join(homedir(), ".local", "share")), "meall-fleet")));
}

function hubTarget() {
  return { host: envDefault("FLEET_HUB_HOST", "127.0.0.1"), port: envDefault("FLEET_HUB_PORT", "14781") };
}

const USAGE = `Usage: fleet <command>

  install [--name ID]     Seed FLEET_HOME and install + start the service
  uninstall               Remove the service unit; FLEET_HOME data is kept
  setup                   No-op (dependencies are embedded in this binary)
  service install|uninstall|start|stop|restart|status
                          Manage the user service (systemd user unit / LaunchAgent)
  service install --dry-run [DIR]
                          Render the unit/plist into DIR without touching the service manager
  status [--json]         Device summary from the local Web UI hub
  update                  How to update a binary install
`;

// --- service management -----------------------------------------------------

function serviceFilePaths() {
  return isDarwin
    ? { file: launchdPlistPath(), unitDir: dirname(launchdPlistPath()) }
    : { file: unitFilePath(), unitDir: dirname(unitFilePath()) };
}

function readServiceFile() {
  const { file } = serviceFilePaths();
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  return { file, text, ours: serviceBelongsToThisInstall(text, ownerBinaryPath()) };
}

/** Refuse to replace/remove a service owned by another checkout or another binary (#174 parity). */
function guardOwnership(existing, action) {
  if (!existing) return;
  if (existing.ours) return;
  if (looksLikeForeignFleetService(existing.text))
    fail(
      `A Fleet service from another checkout or install is present at ${existing.file}; refusing to ${action} it.\n` +
        "Uninstall it from its own checkout (./fleet service uninstall) first.",
    );
  fail(`An unrecognized service exists at ${existing.file}; refusing to ${action} it.`);
}

function renderServiceSpec() {
  const home = fleetHome();
  const hub = hubTarget();
  return isDarwin
    ? {
        binaryPath: backendBinaryPath(),
        fleetHome: home,
        hubHost: hub.host,
        hubPort: hub.port,
        home: homedir(),
        path: envDefault("PATH", "/usr/local/bin:/usr/bin:/bin"),
        logFile: join(home, "fleet.log"),
      }
    : {
        binaryPath: backendBinaryPath(),
        fleetHome: home,
        hubHost: hub.host,
        hubPort: hub.port,
        workDir: home,
      };
}

function serviceManagerRun(args, { okCodes = [0] } = {}) {
  if (isDarwin) {
    const [action] = args;
    const label = LAUNCHD_LABEL;
    if (action === "start") {
      const uid = process.getuid();
      spawnSync("launchctl", ["print", `gui/${uid}/${label}`], { stdio: "ignore" }) .status !== 0 &&
        spawnSync("launchctl", ["bootstrap", `gui/${uid}`, launchdPlistPath()], { stdio: "inherit" });
      return spawnSync("launchctl", ["kickstart", `gui/${uid}/${label}`], { stdio: "inherit" }).status;
    }
    if (action === "stop") return spawnSync("launchctl", ["bootout", `gui/${process.getuid()}/${label}`], { stdio: "ignore" }).status;
    if (action === "restart") {
      spawnSync("launchctl", ["bootout", `gui/${process.getuid()}/${label}`], { stdio: "ignore" });
      return spawnSync("launchctl", ["kickstart", `gui/${process.getuid()}/${label}`], { stdio: "inherit" }).status === 0
        ? 0
        : 1;
    }
    if (action === "status") {
      const result = spawnSync("launchctl", ["print", `gui/${process.getuid()}/${label}`], { encoding: "utf8" });
      if (result.status !== 0) {
        console.error(`${label} is not loaded (no plist installed? run: fleet service install)`);
        return 1;
      }
      const line = (result.stdout ?? "").split("\n").find((l) => l.includes("state = "));
      if (line) console.log(line.trim().replace(/^.*state = /, ""));
      return 0;
    }
    return 0;
  }
  if (!isLinux) fail(`Service management supports Linux (systemd) and macOS (launchd); ${platform()} is not supported.`);
  requireServiceManager();
  const verb = args[0];
  if (verb === "start" || verb === "stop" || verb === "restart" || verb === "status") {
    const result = spawnSync("systemctl", ["--user", verb, UNIT_LABEL], { stdio: "inherit" });
    return okCodes.includes(result.status) ? result.status : result.status;
  }
  return 0;
}

/** Launcher parity: ./fleet refuses service-manager commands when systemctl/launchctl is missing. */
function requireServiceManager() {
  if (isDarwin) {
    if (spawnSync("launchctl", ["help"], { stdio: "ignore" }).error) fail("launchctl not found; macOS launchd service management is unavailable.");
    return;
  }
  if (isLinux) {
    const check = spawnSync("systemctl", ["--version"], { stdio: "ignore" });
    if (check.error || check.status !== 0)
      fail("systemctl not found or not usable; install systemd (or use the checkout's ./fleet with a user systemd session).");
  }
}

function serviceInstall(argv) {
  const dryRunDir = argv.includes("--dry-run")
    ? (argv[argv.indexOf("--dry-run") + 1] && !argv[argv.indexOf("--dry-run") + 1].startsWith("--")
        ? argv[argv.indexOf("--dry-run") + 1]
        : ".")
    : null;
  if (!isDarwin && !isLinux) fail(`Service install supports Linux (systemd) and macOS (launchd); ${platform()} is not supported.`);
  guardOwnership(readServiceFile(), "replace");

  const spec = renderServiceSpec();
  const { file, unitDir } = serviceFilePaths();
  const rendered = isDarwin ? renderLaunchdPlist(spec) : renderSystemdUnit(spec);

  if (dryRunDir !== null) {
    const out = resolve(dryRunDir, isDarwin ? `${LAUNCHD_LABEL}.plist` : UNIT_LABEL);
    mkdirSync(resolve(dryRunDir), { recursive: true });
    writeFileSync(out, rendered);
    console.log(`dry-run: wrote ${out}`);
    console.log(
      isDarwin
        ? `dry-run: would mkdir -p ${unitDir} and: launchctl bootout gui/$(id -u)/${LAUNCHD_LABEL} || true`
        : `dry-run: would mkdir -p ${unitDir}, write ${file}, and run: systemctl --user daemon-reload && systemctl --user enable ${UNIT_LABEL}`,
    );
    return;
  }

  mkdirSync(unitDir, { recursive: true });
  mkdirSync(spec.fleetHome, { recursive: true });
  writeFileSync(file, rendered);
  if (isDarwin) {
    requireServiceManager();
    spawnSync("launchctl", ["bootout", `gui/${process.getuid()}/${LAUNCHD_LABEL}`], { stdio: "ignore" });
    console.log(`Installed LaunchAgent at ${file}. Start it with: fleet service start`);
  } else {
    requireServiceManager();
    spawnSync("systemctl", ["--user", "daemon-reload"], { stdio: "inherit" });
    spawnSync("systemctl", ["--user", "enable", UNIT_LABEL], { stdio: "inherit" });
    console.log(`Installed user service (${file}). Start it with: fleet service start`);
  }
}

function serviceUninstall() {
  guardOwnership(readServiceFile(), "remove");
  if (isDarwin) {
    requireServiceManager();
    spawnSync("launchctl", ["bootout", `gui/${process.getuid()}/${LAUNCHD_LABEL}`], { stdio: "ignore" });
    rmSync(launchdPlistPath(), { force: true });
  } else {
    requireServiceManager();
    spawnSync("systemctl", ["--user", "disable", "--now", UNIT_LABEL], { stdio: "ignore" });
    rmSync(unitFilePath(), { force: true });
    spawnSync("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
  }
  console.log(`Removed service unit; Fleet data in ${fleetHome()} was kept.`);
}

// --- install / uninstall / setup -------------------------------------------

function deviceNameFrom(argv) {
  const i = argv.indexOf("--name");
  return i >= 0 ? argv[i + 1] : undefined;
}

function seedFleetHome(deviceId) {
  const home = fleetHome();
  mkdirSync(home, { recursive: true });
  const envFile = join(home, "backend.env");
  if (!existsSync(envFile)) {
    const token = randomBytes(24).toString("hex");
    writeFileSync(envFile, `FLEET_TOKEN=${token}\nFLEET_DEVICE_NAME=${deviceId}\nFLEET_PORT=${envDefault("FLEET_PORT", "4780")}\nFLEET_HOST=${envDefault("FLEET_HOST", "127.0.0.1")}\n`, { mode: 0o600 });
    console.log(`Wrote ${envFile} with a generated FLEET_TOKEN.`);
  } else console.log(`${envFile} already exists; kept.`);
  const networkFile = process.env.FLEET_NETWORK_FILE
    ? resolve(process.env.FLEET_NETWORK_FILE)
    : join(home, "fleet-network.yaml");
  if (!existsSync(networkFile)) {
    writeFileSync(
      networkFile,
      `# Generated by the fleet binary install (#174). Edit freely; keep it private.\ndefaults:\n  port: ${envDefault("FLEET_PORT", "4780")}\n  start_dirs:\n    - ~/fleet-work\ndevices:\n  ${deviceId}:\n    kind: local\n    token_env: FLEET_TOKEN\n`,
      { mode: 0o600 },
    );
    console.log(`Wrote ${networkFile} with a local device "${deviceId}".`);
  } else console.log(`${networkFile} already exists; kept.`);
}

function installCommand(argv) {
  if (isDarwin) {
    // launchd parity with the launcher: macOS full install works without systemd.
  } else if (!isLinux) {
    fail(`A full Fleet install supports Linux with systemd and macOS; ${platform()} is not supported.`);
  }
  const existing = readServiceFile();
  if (existing && !existing.ours) guardOwnership(existing, "replace");
  const name = deviceNameFrom(argv) ?? "workstation";
  seedFleetHome(name);
  serviceInstall([]);
  if (serviceManagerRun(["start"]) !== 0) fail("Service start failed; check the service manager output.", 1);
  const hub = hubTarget();
  console.log(`MeAll Fleet installed. UI: http://${hub.host}:${hub.port}/`);
}

function uninstallCommand() {
  guardOwnership(readServiceFile(), "remove");
  serviceManagerRun(["stop"]);
  serviceUninstall();
  console.log(`Local Fleet service removed. Data in ${fleetHome()} was kept.`);
}

// --- status ----------------------------------------------------------------

function printDeviceSummary(network) {
  const devices = network.devices ?? [];
  console.log(`MeAll Fleet · ${devices.length} device${devices.length === 1 ? "" : "s"}`);
  if (!devices.length) {
    console.log("  No devices configured.");
    return;
  }
  const width = Math.max(6, ...devices.map((d) => d.id.length));
  for (const d of devices) {
    const sessions = d.tree?.sessions ?? [];
    const agents = sessions.flatMap((x) => x.agents ?? []);
    const busy = sessions.filter((x) => x.busy).length;
    console.log(`  ${d.status === "online" ? "●" : "○"} ${d.id.padEnd(width)}  ${(d.status ?? "unknown").padEnd(12)} ${d.name}`);
    console.log(`    ${d.url} · ${sessions.length} sessions · ${agents.length} agents · ${busy} busy · ${d.info?.models?.length ?? 0} models`);
    if (d.error) console.log(`    ${d.error}`);
  }
}

async function statusCommand(argv) {
  const hub = hubTarget();
  const url = `http://${hub.host}:${hub.port}/api/network`;
  let body;
  try {
    body = await (await fetch(url, { signal: AbortSignal.timeout(10_000) })).json();
  } catch (error) {
    fail(`Could not reach the Web UI hub at ${url}: ${error instanceof Error ? error.message : error}`);
  }
  if (argv.includes("--json")) {
    console.log(JSON.stringify(body, null, 2));
    return;
  }
  printDeviceSummary(body);
}

// --- dispatch --------------------------------------------------------------

const [command, ...rest] = process.argv.slice(2);
const log = (line) => console.log(line);

if (!command || command === "help" || command === "--help" || command === "-h") {
  console.log(USAGE);
} else if (command === "service") {
  const action = rest[0];
  if (action === "install") serviceInstall(rest.slice(1));
  else if (action === "uninstall") serviceUninstall();
  else if (["start", "stop", "restart", "status"].includes(action)) {
    const code = serviceManagerRun([action]);
    process.exitCode = code === 0 || code === undefined ? 0 : code;
  } else fail(`${USAGE}unknown service action: ${action ?? "(none)"}`);
} else if (command === "install") {
  await installCommand(rest);
} else if (command === "uninstall") {
  uninstallCommand();
} else if (command === "setup") {
  log("Nothing to set up: this binary embeds the backend, the web UI, and their dependencies (#174).");
  log("Point FLEET_HOME at a data directory and run: fleet install");
} else if (command === "status") {
  await statusCommand(rest);
} else if (command === "update") {
  log("To update a binary install: download the new fleet-backend-deno binary, replace this file, then run: fleet service restart");
} else {
  fail(`${USAGE}unknown command: ${command}`, 2);
}
