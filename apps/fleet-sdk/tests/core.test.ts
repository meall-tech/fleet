import assert from "node:assert/strict";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { coreInvocation, resolveCoreTarget } from "../scripts/core.js";
import { parseNetworkConfig } from "../src/node/config.js";

const config = parseNetworkConfig(`devices:
  workstation:
    kind: local
    home_dir: ~/private core
    service: systemd
  sandbox:
    kind: docker
  builder:
    kind: exe-dev
    vm: build-vm
  external:
    kind: url
    url: https://external.example
`, "/checkout/fleet-network.yaml");

test("core targets use the unique local alias and reject unknown or externally managed hosts", () => {
  assert.equal(resolveCoreTarget(config, "local"), config.devices.workstation);
  assert.equal(resolveCoreTarget(config, "sandbox"), config.devices.sandbox);
  assert.throws(() => resolveCoreTarget(config, "external"), /URL-managed/);
  assert.throws(() => resolveCoreTarget(config, "not-an-ssh-fallback"), /Unknown core/);
});

test("core invocation uses configured local home and deployment source", () => {
  const invocation = coreInvocation(config, config.devices.workstation!, "npm run provider:status", false);
  assert.equal(invocation.cmd, "sh");
  assert.ok(invocation.args[1]!.includes("'/checkout/apps/fleet-backend'"));
  assert.ok(invocation.args[1]!.includes(resolve(homedir(), "private core")));
});

test("Docker core invocation targets the configured ID with terminal only for login", () => {
  const plain = coreInvocation(config, config.devices.sandbox!, "npm run provider:status", false);
  assert.equal(plain.cmd, "docker");
  assert.ok(plain.args.includes("meall-fleet-sandbox"));
  assert.ok(plain.args.includes("FLEET_HOME=/var/lib/meall-fleet"));
  assert.ok(!plain.args.includes("-it"));
  assert.ok(coreInvocation(config, config.devices.sandbox!, "npm run provider:login", true).args.includes("-it"));
});

test("exe.dev core invocation derives its SSH host from the configured VM", () => {
  const invocation = coreInvocation(config, config.devices.builder!, "npm run provider:status", false);
  assert.equal(invocation.cmd, "ssh");
  assert.ok(invocation.args.includes("build-vm.exe.xyz"));
  assert.ok(!invocation.args.includes("builder"));
});

test("binary local core invocation does not require the deployment checkout", () => {
  const invocation = coreInvocation(config, config.devices.workstation!, "'/opt/fleet' provider status", false, "/opt/fleet");
  assert.equal(invocation.cmd, "sh");
  assert.ok(!invocation.args[1]!.includes("/checkout"));
  assert.ok(invocation.args[1]!.includes(resolve(homedir(), "private core")));
  assert.ok(invocation.args[1]!.endsWith("'/opt/fleet' provider status"));
});
