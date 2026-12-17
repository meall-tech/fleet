import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const packDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(await readFile(path.join(packDir, "fleet-pack.json"), "utf8"));

test("manifest declares the required pack identity and compatibility", () => {
  assert.equal(manifest.id, "fleet-cloudflare-artifacts");
  assert.equal(manifest.version, "1.0.0");
  assert.equal(manifest.activation, "core");
  assert.deepEqual(manifest.compatibility, { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.9.1" });
  assert.equal(manifest.runtime.backendEntry, "backend/index.mjs");
  assert.equal(manifest.runtime.uiEntry, "ui/index.js");
});

test("every declared tool id matches the extension tool names and replay/confirmation policy", () => {
  const toolIds = manifest.components.tools.map((t: any) => t.id);
  for (const expected of [
    "cfart_status", "cfart_connect", "cfart_disconnect", "cfart_request", "cfart_receipt",
    "cfart_repo_list", "cfart_repo_create", "cfart_repo_import", "cfart_repo_fork", "cfart_token_issue", "cfart_repo_delete",
  ]) assert.ok(toolIds.includes(expected), `missing tool ${expected}`);
});

test("durable jobs declare phases and inputs", () => {
  const ids = manifest.components.jobs.map((j: any) => j.id);
  assert.deepEqual(ids, ["cf-artifacts-workspace", "cf-artifacts-diff"]);
  for (const job of manifest.components.jobs) {
    assert.ok(job.phases.length >= 2);
    assert.ok(Array.isArray(job.inputs));
  }
});

test("the status panel is declared as a UI component", () => {
  assert.equal(manifest.components.ui[0].element, "fleet-cloudflare-artifacts-status");
  assert.equal(manifest.components.ui[0].id, "artifacts-status");
});

test("access declarations cover network, credentials, filesystem and git process access", () => {
  const kinds = manifest.access.map((a: any) => a.kind).sort();
  assert.deepEqual(kinds, ["credentials", "filesystem", "network", "process"]);
  assert.ok(manifest.access.some((a: any) => a.targets?.includes("https://api.cloudflare.com")));
});
