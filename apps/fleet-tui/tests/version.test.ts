// #193: the TUI shows the Fleet version of the device it talks to, via a
// /version slash command backed by the device info payload (fleetVersion),
// the same value /healthz and `fleet --version` report. Stub-app tests only,
// no browser/TUI process.
import test from "node:test";
import assert from "node:assert/strict";
import { COMMANDS, runCommand } from "../src/commands.ts";
import type { App } from "../src/app.ts";
import type { DeviceInfo } from "../../fleet-sdk/src/api.ts";

function stubApp(info?: Partial<DeviceInfo>) {
  const flashes: { text: string; error: boolean }[] = [];
  const app = {
    info: {
      uid: "u",
      name: "dev",
      hostname: "h",
      platform: "test",
      apiVersion: 1,
      durableVersion: "9.9.9",
      startedAt: 0,
      startDirs: [],
      models: [],
      defaultModel: "m",
      storage: { dataDir: "", catalogPath: "", appStatePath: "" },
      capabilities: [],
      ...info,
    } as DeviceInfo,
    flash(text: string, error = false) {
      flashes.push({ text, error });
    },
  };
  return { app: app as unknown as App, flashes };
}

test("the TUI registers a /version command", () => {
  assert.ok(COMMANDS.some((c) => c.name === "version"));
});

test("/version reports the device's Fleet version from the runtime payload", async () => {
  const { app, flashes } = stubApp({ fleetVersion: "1.2.1" });
  assert.equal(await runCommand(app, "/version"), true);
  assert.equal(flashes.length, 1);
  assert.match(flashes[0].text, /Fleet 1\.2\.1/);
  assert.match(flashes[0].text, /durable 9\.9\.9/);
  assert.equal(flashes[0].error, false);
});

test("/version falls back to 'unknown' when the device predates fleetVersion (#193)", async () => {
  const { app, flashes } = stubApp({ fleetVersion: undefined });
  assert.equal(await runCommand(app, "/version"), true);
  assert.match(flashes[0].text, /Fleet unknown/);
});

test("the version command goes to the agent for text, not the network: unknown slashes still pass through", async () => {
  const { app, flashes } = stubApp();
  assert.equal(await runCommand(app, "/versions-typo"), false);
  assert.equal(flashes.length, 0);
});
