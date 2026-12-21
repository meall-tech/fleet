// #193: the Web UI About/Settings modal shows the *deployed* Fleet version,
// fetched at runtime from the hub's /healthz, never a stale build-time
// constant. Non-browser tests: the fetch wrapper/parse helper plus source
// assertions (no browser, no rendered geometry).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  fetchRuntimeVersion,
  runtimeVersionFromHealthz,
  appVersionInfo,
} from "../apps/fleet-web-fe/src/version";
import { versionLabel } from "../apps/fleet-web-fe/src/pwa/settingsModel";

const feRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", "fleet-web-fe");
const read = (f: string) => readFileSync(join(feRoot, f), "utf8");

// ------------------------------------------------------------------ parse helper

test("runtimeVersionFromHealthz extracts the version from a /healthz payload", () => {
  assert.equal(runtimeVersionFromHealthz({ ok: true, version: "1.2.1" }), "1.2.1");
  assert.equal(runtimeVersionFromHealthz({ version: "" }), undefined, "empty version is not trusted");
  assert.equal(runtimeVersionFromHealthz({ version: "  " }), undefined, "whitespace-only is not trusted");
  assert.equal(runtimeVersionFromHealthz({}), undefined);
  assert.equal(runtimeVersionFromHealthz(null), undefined);
  assert.equal(runtimeVersionFromHealthz("garbage"), undefined);
  assert.equal(runtimeVersionFromHealthz({ version: 5 }), undefined);
});

// ------------------------------------------------------------------ fetch wrapper

const jsonResponse = (body: unknown, ok = true) =>
  ({ ok, json: async () => body }) as unknown as Response;

test("fetchRuntimeVersion reads the deployed version from /healthz", async () => {
  const urls: string[] = [];
  const version = await fetchRuntimeVersion(async (input) => {
    urls.push(String(input));
    return jsonResponse({ ok: true, version: "1.2.1" });
  });
  assert.equal(version, "1.2.1");
  assert.deepEqual(urls, ["/healthz"]);
});

test("fetchRuntimeVersion falls back (undefined) on unreachable API, bad status and malformed payloads", async () => {
  assert.equal(await fetchRuntimeVersion(async () => { throw Error("offline"); }), undefined);
  assert.equal(await fetchRuntimeVersion(async () => jsonResponse({}, false)), undefined);
  assert.equal(await fetchRuntimeVersion(async () => jsonResponse({ ok: true })), undefined);
});

// ------------------------------------------------------------------ About label

test("the About label prefers the runtime version and keeps the build fallback", () => {
  assert.equal(versionLabel("1.2.1", "abc1234"), "Version 1.2.1 · Build abc1234");
  assert.equal(versionLabel("unknown", "dev"), "Version unknown · Build dev");
  assert.equal(appVersionInfo().version.length > 0, true, "the build-time identity stays a graceful fallback");
});

// ------------------------------------------------------------------ source drift

test("the modal fetches the runtime version instead of trusting the build constant", () => {
  const modal = read("src/components/SettingsModal.vue");
  assert.match(modal, /fetchRuntimeVersion/, "SettingsModal must fetch the runtime version");
  const vite = read("vite.config.ts");
  assert.match(vite, /fleet-backend/, "vite must read the release-driven backend manifest, not the FE package.json");
  assert.doesNotMatch(vite, /new URL\("\.", import\.meta\.url\), "package\.json"/, "the FE manifest must no longer be the version source");
});

// CI drift check: the runtime source, the value the API serves and the FE
// build fallback must all come from the single release-synced manifest.
test("fleet-backend/package.json is the single release-driven version source", () => {
  const backendRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "fleet-backend");
  const manifest = JSON.parse(readFileSync(join(backendRoot, "package.json"), "utf8"));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  const versionModule = readFileSync(join(backendRoot, "src", "version.ts"), "utf8");
  assert.match(versionModule, /import fleetPackageJson from "\.\.\/package\.json" with \{ type: "json" \}/, "src/version.ts must read the synced backend manifest");
  const vite = read("vite.config.ts");
  assert.match(vite, /fleet-backend\/", import\.meta\.url/, "the FE build fallback reads the same manifest");
});
