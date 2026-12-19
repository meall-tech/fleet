// Unit tests for the deno CLI's pure service unit/plist rendering and the
// refuse-to-replace-a-foreign-fleet-service guard (#174). The real systemd
// user unit / launchd install needs a user service-manager session, so CI and
// the binary smoke path verify the generated file contents here and via
// `fleet-cli-deno service install --dry-run` (scripts/test-backend-deno.mjs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { embeddedAssetContentType, targetOutName } from "../backend-deno-shared.mjs";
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

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const spec = { binaryPath: "/opt/fleet/bin/fleet-backend-deno", fleetHome: "/home/u/.local/share/meall-fleet", hubHost: "127.0.0.1", hubPort: "14781", workDir: "/home/u/.local/share/meall-fleet" };

test("systemd unit mirrors the ./fleet service template with the binary as ExecStart", () => {
  const unit = renderSystemdUnit(spec);
  const lines = unit.split("\n");
  assert.equal(lines[0], "[Unit]");
  assert.match(unit, /Description=MeAll Fleet/);
  assert.match(unit, /After=network\.target/);
  assert.ok(lines.includes("[Service]"));
  assert.ok(lines.includes("Type=simple"));
  assert.ok(lines.includes(`WorkingDirectory=${spec.fleetHome}`));
  assert.ok(lines.includes(`Environment=FLEET_HOME=${spec.fleetHome}`));
  assert.ok(lines.includes("Environment=FLEET_HUB_HOST=127.0.0.1"));
  assert.ok(lines.includes("Environment=FLEET_HUB_PORT=14781"));
  assert.ok(lines.includes(`ExecStart=${spec.binaryPath}`), "the service must run the backend binary");
  assert.ok(lines.includes("Restart=on-failure"));
  assert.ok(lines.includes("RestartSec=3"));
  assert.ok(lines.includes("[Install]"));
  assert.ok(lines.includes("WantedBy=default.target"));
  // no secrets: the backend loads FLEET_TOKEN from backend.env itself
  assert.ok(!unit.includes("FLEET_TOKEN"));
});

test("systemd unit rendering rejects malformed spec values", () => {
  assert.throws(() => renderSystemdUnit({ ...spec, binaryPath: "" }));
  assert.throws(() => renderSystemdUnit({ ...spec, hubPort: "14781\n" }));
});

test("launchd plist mirrors the fleet-ui.plist semantics with the binary as ProgramArguments", () => {
  const plist = renderLaunchdPlist({
    binaryPath: spec.binaryPath,
    fleetHome: spec.fleetHome,
    hubHost: "127.0.0.1",
    hubPort: "14781",
    home: "/home/u",
    path: "/usr/bin:/bin",
    logFile: "/home/u/.local/share/meall-fleet/fleet.log",
  });
  assert.match(plist, /<!DOCTYPE plist/);
  assert.match(plist, new RegExp(`<string>${LAUNCHD_LABEL}</string>`));
  assert.match(plist, new RegExp(`<string>${spec.binaryPath}</string>`), "binary-only ProgramArguments");
  assert.match(plist, /<key>KeepAlive<\/key><true\/>/);
  assert.match(plist, /<key>RunAtLoad<\/key><false\/>/);
  assert.match(plist, /<key>ThrottleInterval<\/key><integer>5<\/integer>/);
  assert.match(plist, /<key>PATH<\/key><string>\/usr\/bin:\/bin<\/string>/);
  assert.match(plist, /<key>FLEET_HOME<\/key>/);
  assert.match(plist, /<key>FLEET_HUB_PORT<\/key><string>14781<\/string>/);
  assert.match(plist, /fleet\.log/);
  // XML escaping of a path with an ampersand
  assert.match(renderLaunchdPlist({ binaryPath: spec.binaryPath, fleetHome: spec.fleetHome, hubHost: "127.0.0.1", hubPort: "14781", home: "/home/u", path: "/usr/bin:/bin", logFile: "/a&b/fleet.log" }), /\/a&amp;b\/fleet\.log/);
});

test("ownership guard: our own unit/plist is replaceable, foreign fleet services are not", () => {
  const ours = renderSystemdUnit(spec);
  assert.equal(serviceBelongsToThisInstall(ours, spec.binaryPath), true);
  assert.equal(serviceBelongsToThisInstall(ours, "/other/path/fleet-backend-deno"), false);

  // the checkout launcher's unit: ExecStart=<checkout>/fleet ui — never ours
  const checkoutUnit = "[Unit]\nDescription=MeAll Fleet local UI hub\n\n[Service]\nExecStart=/home/u/fleet/fleet ui\n";
  assert.equal(serviceBelongsToThisInstall(checkoutUnit, spec.binaryPath), false);
  assert.equal(looksLikeForeignFleetService(checkoutUnit), true);

  // foreign launchd plist (tsx + node arguments) is not ours
  const foreignPlist = renderLaunchdPlist({ binaryPath: "/usr/local/bin/node", fleetHome: spec.fleetHome, hubHost: "127.0.0.1", hubPort: "14781", home: "/home/u", path: "/usr/bin:/bin", logFile: "/l" });
  assert.equal(serviceBelongsToThisInstall(foreignPlist, spec.binaryPath), false);
  assert.equal(looksLikeForeignFleetService(foreignPlist), true);

  // our plist matches
  const oursPlist = renderLaunchdPlist({ binaryPath: spec.binaryPath, fleetHome: spec.fleetHome, hubHost: "127.0.0.1", hubPort: "14781", home: "/home/u", path: "/usr/bin:/bin", logFile: "/l" });
  assert.equal(serviceBelongsToThisInstall(oursPlist, spec.binaryPath), true);
});

test("labels and default file paths match the launcher conventions", () => {
  assert.equal(UNIT_LABEL, "meall-fleet.service");
  assert.equal(CHECKOUT_UI_UNIT_LABEL, "meall-fleet-ui.service");
  assert.equal(LAUNCHD_LABEL, "meall-fleet");
  assert.match(unitFilePath("/cfg/systemd/user"), /\/cfg\/systemd\/user\/meall-fleet\.service$/);
  assert.match(launchdPlistPath("/home/u"), /\/home\/u\/Library\/LaunchAgents\/meall-fleet\.plist$/);
});

test("build scripts reference the compiled CLI entry and dry-run flag", () => {
  const cli = readFileSync(join(repoRoot, "scripts/deno-cli/fleet-cli.mjs"), "utf8");
  assert.match(cli, /service install --dry-run/);
  assert.match(cli, /meall-fleet\.service|UNIT_LABEL/);
  assert.match(cli, /backendBinaryPath/);
  const build = readFileSync(join(repoRoot, "scripts/build-deno-distribution.mjs"), "utf8");
  assert.match(build, /build-backend-deno\.mjs/);
  assert.match(build, /build-tui-deno\.mjs/);
  assert.match(build, /build-deno-cli\.mjs/);
});

test("embeddedAssetContentType and targetOutName (re-exported shared helpers)", () => {
  assert.equal(embeddedAssetContentType(".html"), "text/html; charset=utf-8");
  assert.equal(targetOutName("fleet-cli-deno", "aarch64-unknown-linux-gnu"), "fleet-cli-deno-aarch64-linux");
});

// --- CLI end-to-end smoke (regression for the pre-existing-unit crash) ------
// These spawn scripts/deno-cli/fleet-cli.mjs with a disposable HOME and a
// pre-existing meall-fleet.service, covering the readServiceFile ownership
// path: install-over, uninstall and the refuse-to-replace-foreign guard.
// Only --dry-run installs run (no service manager touched); uninstall just
// removes the unit file from the disposable HOME.
function runCli(args, home, backendBin) {
  return spawnSync("node", [join(repoRoot, "scripts/deno-cli/fleet-cli.mjs"), ...args], {
    encoding: "utf8",
    cwd: repoRoot,
    env: { ...process.env, HOME: home, FLEET_BACKEND_BIN: backendBin },
  });
}

function tempHome() {
  const home = join(tmpdir(), `fleet-cli-test-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  mkdirSync(dirname(fakeBackend), { recursive: true });
  writeFileSync(fakeBackend, "", { mode: 0o755 });
  return home;
}

function outDir(home) {
  return resolve(home, "dryrun-out");
}

const fakeBackend = join(repoRoot, "dist", "fleet-cli-test-fake-backend");

test("CLI service install --dry-run replaces a self-owned existing unit (was a ReferenceError crash)", () => {
  const home = tempHome();
  const out = outDir(home);
  writeFileSync(join(home, ".config", "systemd", "user", UNIT_LABEL), renderSystemdUnit({ ...spec, binaryPath: fakeBackend, workDir: spec.fleetHome }));
  const result = runCli(["service", "install", "--dry-run", out], home, fakeBackend);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /dry-run: wrote/);
  assert.match(readFileSync(join(out, UNIT_LABEL), "utf8"), new RegExp(`ExecStart=${fakeBackend}`));
  rmSync(home, { recursive: true, force: true });
});

test("CLI service uninstall removes a self-owned existing unit", () => {
  const home = tempHome();
  const unitPath = join(home, ".config", "systemd", "user", UNIT_LABEL);
  writeFileSync(unitPath, renderSystemdUnit({ ...spec, binaryPath: fakeBackend, workDir: spec.fleetHome }));
  const result = runCli(["service", "uninstall"], home, fakeBackend);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /was kept/);
  assert.equal(existsSync(unitPath), false);
  rmSync(home, { recursive: true, force: true });
});

test("CLI refuses to replace or remove a foreign fleet service unit", () => {
  const home = tempHome();
  const unitPath = join(home, ".config", "systemd", "user", UNIT_LABEL);
  writeFileSync(unitPath, "[Unit]\nDescription=MeAll Fleet local UI hub\n\n[Service]\nExecStart=/home/u/fleet/fleet ui\n");
  const out = outDir(home);
  const install = runCli(["service", "install", "--dry-run", out], home, fakeBackend);
  assert.notEqual(install.status, 0);
  assert.match(install.stderr, /refusing to replace/);
  assert.match(install.stderr, /\.\/fleet service uninstall/);
  const uninstall = runCli(["service", "uninstall"], home, fakeBackend);
  assert.notEqual(uninstall.status, 0);
  assert.match(uninstall.stderr, /refusing to remove/);
  assert.equal(existsSync(unitPath), true, "the foreign unit must not be touched");
  rmSync(home, { recursive: true, force: true });
});

test("CLI dry-run install over an unrecognized non-fleet unit refuses with a distinct reason", () => {
  const home = tempHome();
  const out = outDir(home);
  writeFileSync(join(home, ".config", "systemd", "user", UNIT_LABEL), "[Unit]\nDescription=Something else\n[Service]\nExecStart=/bin/true\n");
  const result = runCli(["service", "install", "--dry-run", out], home, fakeBackend);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /An unrecognized service exists/);
  rmSync(home, { recursive: true, force: true });
});

test("CLI service install refuses when the backend binary cannot be located (no FLEET_BACKEND_BIN)", () => {
  const home = tempHome();
  const out = outDir(home);
  const result = spawnSync("node", [join(repoRoot, "scripts/deno-cli/fleet-cli.mjs"), "service", "install", "--dry-run", out], {
    encoding: "utf8",
    cwd: repoRoot,
    env: { ...process.env, HOME: home, FLEET_BACKEND_BIN: "" },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /fleet backend binary next to the CLI/);
  rmSync(home, { recursive: true, force: true });
});

test("CLI service install refuses without systemctl on Linux (launcher parity)", () => {
  const home = tempHome();
  const result = spawnSync(process.execPath, [join(repoRoot, "scripts/deno-cli/fleet-cli.mjs"), "service", "install"], {
    encoding: "utf8",
    cwd: repoRoot,
    env: { ...process.env, HOME: home, FLEET_BACKEND_BIN: fakeBackend, PATH: join(home, "empty-path") },
  });
  assert.equal(result.status, 1, result.stderr + result.stdout);
  assert.match(result.stderr, /systemctl not found/);
  rmSync(home, { recursive: true, force: true });
});
