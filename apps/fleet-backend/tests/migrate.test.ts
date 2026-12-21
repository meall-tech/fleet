// Regression tests for cli/migrate.ts — the checkout→binary adoption command.
// Pure detection/plan logic only; never touches real services or runs sudo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectCheckoutArtifacts, migrationPlan } from "../src/cli/migrate.js";

const CHECKOUT_UNIT = `[Unit]
Description=MeAll Fleet local UI hub

[Service]
WorkingDirectory=/srv/checkout/apps/fleet-web
ExecStart=/srv/checkout/fleet ui
`;

const BINARY_UNIT = `[Service]
WorkingDirectory=/home/operator
ExecStart=~/.local/bin/fleet ui
`;

test("detect: linux system core unit is reported", () => {
  const artifacts = detectCheckoutArtifacts("linux", "/x/unit", "/etc/systemd/system/meall-fleet-backend.service", "/x/plist", "/x/core",
    (p: string) => p === "/etc/systemd/system/meall-fleet-backend.service",
    () => { throw new Error("unused"); });
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, "system-core-unit");
});

test("detect: checkout-owned user UI unit (fleet ui ExecStart) is reported", () => {
  const artifacts = detectCheckoutArtifacts("linux", "/x/unit", "/etc/systemd/system/meall-fleet-backend.service", "/x/plist", "/x/core",
    (p: string) => p === "/x/unit",
    (p: string) => (p === "/x/unit" ? CHECKOUT_UNIT : ""));
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, "user-ui-unit");
});

test("detect: binary-owned user UI unit is NOT reported", () => {
  const artifacts = detectCheckoutArtifacts("linux", "/x/unit", "/etc/systemd/system/meall-fleet-backend.service", "/x/plist", "/x/core",
    (p: string) => p === "/x/unit",
    (p: string) => (p === "/x/unit" ? BINARY_UNIT : ""));
  assert.deepEqual(artifacts, []);
});

test("detect: darwin core plist pointing into a checkout is reported", () => {
  const plist = "<string>/Users/jpt/fleet/apps/fleet-backend/node_modules/tsx/dist/cli.mjs</string>";
  const artifacts = detectCheckoutArtifacts("darwin", "/x/unit", "/x/system", "/x/plist", "/x/core",
    (p: string) => p === "/x/plist",
    () => plist);
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, "core-launchd-plist");
});

test("detect: checkout user core unit (tsx ExecStart) is reported", () => {
  const unit = `[Service]
WorkingDirectory=/srv/checkout/apps/fleet-backend
ExecStart=/usr/bin/node /srv/checkout/apps/fleet-backend/node_modules/tsx/dist/cli.mjs src/main.ts
`;
  const artifacts = detectCheckoutArtifacts("linux", "/x/ui", "/x/system", "/x/plist", "/x/core",
    (p: string) => p === "/x/core",
    (p: string) => (p === "/x/core" ? unit : ""));
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, "user-core-unit");
});

test("detect: binary user core unit is NOT reported", () => {
  const unit = "[Service]\nExecStart=/home/operator/.local/bin/fleet serve\n";
  const artifacts = detectCheckoutArtifacts("linux", "/x/ui", "/x/system", "/x/plist", "/x/core",
    (p: string) => p === "/x/core",
    (p: string) => (p === "/x/core" ? unit : ""));
  assert.deepEqual(artifacts, []);
});

test("plan: a system core unit blocks and prescribes the exact sudo commands", () => {
  const plan = migrationPlan([{ kind: "system-core-unit", path: "/etc/systemd/system/meall-fleet-backend.service", detail: "x" }]);
  assert.equal(plan.blocked, true);
  assert.ok(plan.sudoCommands.some((c: string) => c.includes("systemctl disable --now meall-fleet-backend.service")));
  assert.ok(plan.sudoCommands.some((c: string) => c.includes("sudo rm /etc/systemd/system/meall-fleet-backend.service")));
  assert.ok(plan.sudoCommands.some((c: string) => c.includes("daemon-reload")));
  assert.ok(plan.steps.every((s: string) => !s.includes("sudo systemctl") && !s.includes("sudo rm")), "migrate itself never runs sudo commands");
});

test("plan: user-ui-unit removal is unblocked and sudo-free", () => {
  const plan = migrationPlan([{ kind: "user-ui-unit", path: "~/.config/systemd/user/meall-fleet-ui.service", detail: "x" }]);
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.sudoCommands, []);
  assert.equal(plan.steps.length, 1);
  assert.ok(plan.steps[0].includes("meall-fleet-ui.service"));
});

test("plan: nothing detected → install-only step", () => {
  const plan = migrationPlan([]);
  assert.equal(plan.blocked, false);
  assert.equal(plan.steps.length, 1);
  assert.ok(plan.steps[0].includes("binary install"));
});
