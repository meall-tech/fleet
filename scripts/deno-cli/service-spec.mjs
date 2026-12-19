// Pure service-unit/plist generation and ownership guards for the deno-compiled
// fleet CLI binary (#174). Kept free of I/O so unit tests can assert exact
// rendered content and the refuse-to-replace-another-install guard without
// touching systemd/launchd.
//
// Parity with the ./fleet launcher (`service install`): same unit/label
// conventions, Restart=on-failure / KeepAlive semantics, FLEET_HOME +
// FLEET_HUB_HOST/FLEET_HUB_PORT environment, and the guard that refuses to
// replace a Web UI service installed from a different checkout. Differences
// (documented in docs/install-and-upgrade.md): ExecStart/ProgramArguments is
// this binary itself (the compiled backend serves both the device API and the
// embedded web UI), and the unit name is meall-fleet.service (meall-fleet-ui
// stays reserved for checkout installs).

/** Labels/names, kept in one place for the guard logic and tests. */
export const UNIT_LABEL = "meall-fleet.service";
export const LAUNCHD_LABEL = "meall-fleet";
/** The checkout launcher's Web UI service (must never be replaced by the binary). */
export const CHECKOUT_UI_UNIT_LABEL = "meall-fleet-ui.service";
export const CHECKOUT_UI_LAUNCHD_LABEL = "meall-fleet-ui";

export function unitFilePath(unitDir = process.env.XDG_CONFIG_HOME
  ? `${process.env.XDG_CONFIG_HOME}/systemd/user`
  : `${process.env.HOME}/.config/systemd/user`) {
  return `${unitDir}/${UNIT_LABEL}`;
}

export function launchdPlistPath(home = process.env.HOME) {
  return `${home}/Library/LaunchAgents/${LAUNCHD_LABEL}.plist`;
}

/**
 * Render the systemd user unit. Mirrors the launcher's meall-fleet-ui.service
 * template (Type=simple, After=network.target, Restart=on-failure, RestartSec=3,
 * WantedBy=default.target, FLEET_HOME/FLEET_HUB_HOST/FLEET_HUB_PORT env) with
 * ExecStart = the compiled binary. FLEET_TOKEN/FLEET_PORT/FLEET_HOST live in
 * $FLEET_HOME/backend.env, which the binary itself loads — the unit stays free
 * of secrets.
 */
export function renderSystemdUnit(spec) {
  const {
    binaryPath, fleetHome, hubHost, hubPort, workDir,
  } = spec;
  for (const [key, value] of Object.entries({ binaryPath, fleetHome, hubHost, hubPort, workDir }))
    if (!value || /[\n\r]/.test(String(value))) throw Error(`service spec.${key} is required and must be a single line`);
  return `[Unit]
Description=MeAll Fleet (deno single binary: device backend + Web UI hub)
After=network.target

[Service]
Type=simple
WorkingDirectory=${workDir}
Environment=FLEET_HOME=${fleetHome}
Environment=FLEET_HUB_HOST=${hubHost}
Environment=FLEET_HUB_PORT=${hubPort}
ExecStart=${binaryPath}
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`;
}

/**
 * Render the launchd LaunchAgent plist. Mirrors the launcher's
 * apps/fleet-web/deploy/fleet-ui.plist semantics: KeepAlive=true,
 * ThrottleInterval=5, RunAtLoad=false, logs into FLEET_HOME, and the
 * PATH/HOME/FLEET_HOME/FLEET_HUB_HOST/FLEET_HUB_PORT environment. The compiled
 * binary needs no node/tsx ProgramArguments — it runs itself.
 */
export function renderLaunchdPlist(spec) {
  const { binaryPath, fleetHome, hubHost, hubPort, home, path, logFile } = spec;
  for (const [key, value] of Object.entries({ binaryPath, fleetHome, hubHost, hubPort, home, path, logFile }))
    if (!value || /[\n\r]/.test(String(value))) throw Error(`service spec.${key} is required and must be a single line`);
  const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(binaryPath)}</string>
  </array>
  <key>WorkingDirectory</key><string>${esc(fleetHome)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${esc(path)}</string>
    <key>HOME</key><string>${esc(home)}</string>
    <key>FLEET_HOME</key><string>${esc(fleetHome)}</string>
    <key>FLEET_HUB_HOST</key><string>${esc(hubHost)}</string>
    <key>FLEET_HUB_PORT</key><string>${esc(hubPort)}</string>
  </dict>
  <key>RunAtLoad</key><false/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>${esc(logFile)}</string>
  <key>StandardErrorPath</key><string>${esc(logFile)}</string>
</dict>
</plist>
`;
}

/**
 * Ownership guard (#174 parity with the launcher's ui_service_matches_root):
 * returns true when the existing service file belongs to this binary install
 * (safe to replace on update). A checkout's meall-fleet-ui service, or a
 * fleet service whose ExecStart/ProgramArguments points somewhere else, must
 * never be replaced or removed by this binary.
 */
export function serviceBelongsToThisInstall(text, binaryPath) {
  const lines = text.split("\n").map((l) => l.trim());
  const execStart = lines.find((l) => l.startsWith("ExecStart="));
  if (execStart) return execStart.slice("ExecStart=".length) === binaryPath;
  const args = lines.filter((l) => l.startsWith("<string>")).map((l) => l.slice(8, -9));
  return args.length > 0 && args.every((a, i) => a === binaryPath || i > 0);
}

/**
 * Detect service text installed by something else (a checkout's ./fleet, or a
 * different fleet binary location). Only used to give the operator a precise
 * refusal reason; the CLI refuses to touch any fleet service file at the known
 * paths that does not pass serviceBelongsToThisInstall.
 */
export function looksLikeForeignFleetService(text) {
  return /fleet/i.test(text);
}
