import { test } from "node:test";
import assert from "node:assert/strict";
import {
  devicePackError,
  devicePacks,
  devicePacksLoaded,
  loadDevicePacks,
} from "../apps/fleet-web-fe/src/client/packRuntime.js";

test("pack cache clears stale results and reports cores without the pack API", async () => {
  const deviceId = "pack-runtime-legacy-core";
  const originalFetch = globalThis.fetch;
  const packs = [
    {
      id: "fleet-proactive-ops",
      version: "1.0.0",
      title: "Fleet Proactive Ops",
      description: "Test pack",
      activation: "core",
      installed: true,
      builtIn: false,
      components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
    },
  ];
  let response = new Response(JSON.stringify(packs), { status: 200 });
  globalThis.fetch = async () => response;
  try {
    assert.deepEqual(await loadDevicePacks(deviceId), packs);
    assert.equal(devicePacksLoaded(deviceId), true);
    assert.equal(devicePackError(deviceId), undefined);
    assert.equal(devicePacks(deviceId)[0]?.id, "fleet-proactive-ops");

    response = new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
    assert.deepEqual(await loadDevicePacks(deviceId), []);
    assert.equal(devicePacksLoaded(deviceId), true);
    assert.match(devicePackError(deviceId) ?? "", /does not support packs/);
    assert.deepEqual(devicePacks(deviceId), [], "an older core must not retain another pack list");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
