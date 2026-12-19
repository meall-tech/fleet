// Unit tests for the deno CLI's pure service unit/plist rendering and the
// refuse-to-replace-a-foreign-fleet-service guard (#174). The real systemd
// user unit / launchd install needs a user service-manager session, so CI and
// the binary smoke path verify the generated file contents here and via
// `fleet-cli-deno service install --dry-run` (scripts/test-backend-deno.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { join } from "node:path";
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
