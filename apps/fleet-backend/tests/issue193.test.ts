// #193: one Fleet release version everywhere. The value in
// apps/fleet-backend/package.json (written only by scripts/fleet-release-version.mjs)
// is what `fleet --version` prints, what /healthz serves, and what the device
// info payload carries — a drift between any of them fails here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { bootServer, newToken, tempStore } from "./helpers.js";

const backendRoot = resolveRoot();
function resolveRoot() {
  // tests/ sits directly under apps/fleet-backend
  return join(dirname(fileURLToPath(import.meta.url)), "..");
}

test("healthz serves the same version the binary reports (#193)", async () => {
  const t = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(t.root, "home"), startDirs: t.work, token, name: "version-box" });
  try {
    const health = await (await fetch(`${server.base}/healthz`)).json();
    const { FLEET_VERSION } = await import("../src/version.js");
    assert.equal(typeof FLEET_VERSION, "string");
    assert.match(FLEET_VERSION, /^\d+\.\d+\.\d+$/);
    assert.equal(health.ok, true);
    assert.equal(health.version, FLEET_VERSION, "/healthz version must match `fleet --version`");
    assert.equal(FLEET_VERSION, JSON.parse(readFileSync(join(backendRoot, "package.json"), "utf8")).version, "the runtime constant must be the synced package.json version");
  } finally {
    await server.stop();
    await t.cleanup();
  }
});

test("the device info payload carries the same Fleet version (#193)", async () => {
  const t = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(t.root, "home"), startDirs: t.work, token, name: "version-box" });
  try {
    const health = await (await fetch(`${server.base}/healthz`)).json();
    const device = await (await fetch(`${server.base}/v1/device`, { headers: { "x-fleet-token": token } })).json();
    assert.equal(typeof device.fleetVersion, "string");
    assert.match(device.fleetVersion, /^\d+\.\d+\.\d+$/);
    assert.equal(device.fleetVersion, health.version, "device payload and /healthz must agree");
    assert.equal(device.durableVersion && device.fleetVersion, device.fleetVersion);
  } finally {
    await server.stop();
    await t.cleanup();
  }
});
