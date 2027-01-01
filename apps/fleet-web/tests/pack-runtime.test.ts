import { test } from "node:test";
import assert from "node:assert/strict";
import {
  devicePackError,
  devicePacks,
  devicePacksLoaded,
  loadDevicePacks,
} from "../apps/fleet-web-fe/src/client/packRuntime.js";
import { loadPackUi, packActivationBlocked, packUiAvailable, packUiUrl, type RuntimePack } from "../apps/fleet-web-fe/src/client/packRuntime.js";

test("pack cache clears stale results and reports cores without the pack API", async () => {
  const deviceId = "pack-runtime-legacy-core";
  const originalFetch = globalThis.fetch;
  const packs = [
    {
      id: "fleet-watcher",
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
    assert.equal(devicePacks(deviceId)[0]?.id, "fleet-watcher");

    response = new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
    assert.deepEqual(await loadDevicePacks(deviceId), []);
    assert.equal(devicePacksLoaded(deviceId), true);
    assert.match(devicePackError(deviceId) ?? "", /does not support packs/);
    assert.deepEqual(devicePacks(deviceId), [], "an older core must not retain another pack list");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("generic pack lifecycle blocks incompatible execution but preserves draining decision UI", async () => {
  const pack: RuntimePack = {
    id: "arbitrary-pack", title: "Arbitrary", version: "1.0.0", description: "No special pack identities",
    activation: "core", installed: true, builtIn: false, active: false, lifecycle: "draining",
    runtime: { uiEntry: "ui/index.js" },
    components: { extensions: [{ id: "one", title: "One", description: "" }, { id: "two", title: "Two", description: "" }], tools: [], jobs: [], triggers: [], ui: [] },
  };
  assert.equal(packActivationBlocked(pack), true);
  assert.equal(packUiAvailable(pack, new Set()), true);
  const incompatible = { ...pack, compatibilityDiagnostics: ["Requires SDK 2"] };
  assert.equal(packUiAvailable(incompatible, new Set()), false);
  await assert.rejects(loadPackUi("device", incompatible), /incompatible/);
  const perAgent = { ...pack, activation: "agent" as const, lifecycle: undefined };
  assert.equal(packUiAvailable(perAgent, new Set(["one"])), true, "partial member selection retains pack renderers");
  assert.equal(packUiAvailable(perAgent, new Set()), false);
  assert.equal(packActivationBlocked(perAgent), false);
});

test("pack UI imports are keyed by immutable archive bytes as well as device identity", () => {
  const pack = {
    id: "custom", version: "1.0.0", runtime: { uiEntry: "ui/index.js" }, archiveSha256: "a".repeat(64),
  } as RuntimePack;
  const first = packUiUrl("device-a", pack);
  assert.ok(first?.endsWith(`?v=${pack.archiveSha256}`));
  assert.notEqual(first, packUiUrl("device-b", pack));
  assert.notEqual(first, packUiUrl("device-a", { ...pack, archiveSha256: "b".repeat(64) }));
});

test("panel discovery fetches catalogs without importing inactive runtime assets", async () => {
  const { syncPackPanels, packPanels } = await import("../apps/fleet-web-fe/src/client/packPanels.js");
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  const pack = {
    id: "inactive", title: "Inactive", version: "1.0.0", description: "",
    activation: "core", installed: true, builtIn: false, active: false, lifecycle: "inactive",
    runtime: { uiEntry: "ui/index.js" },
    components: { extensions: [], tools: [], jobs: [], triggers: [], ui: [{ id: "overview", title: "Overview" }] },
  };
  globalThis.fetch = async (url) => { calls.push(String(url)); return new Response(JSON.stringify([pack])); };
  try {
    await new Promise<void>(resolve => syncPackPanels("inactive-catalog", resolve));
    assert.deepEqual(calls, ["/api/devices/inactive-catalog/v1/packs"]);
    assert.deepEqual(packPanels("inactive-catalog", new Set()), []);
  } finally { globalThis.fetch = originalFetch; }
});
