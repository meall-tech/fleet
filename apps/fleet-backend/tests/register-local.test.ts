import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NetworkRegistry } from "../../fleet-sdk/src/node/registry.js";
import { registerInstalledLocalCore } from "../src/cli/register-local.js";

test("first install registers local; repeat install keeps identity and credentials", () => {
  const directory = mkdtempSync(join(tmpdir(), "fleet-register-install-"));
  const registry = new NetworkRegistry(join(directory, "network.sqlite"));
  const token = "fleet-" + "x".repeat(32);
  try {
    assert.equal(registerInstalledLocalCore(registry, "http://127.0.0.1:4780", token), "local");
    assert.equal(registerInstalledLocalCore(registry, "http://127.0.0.1:4780/", token), "local");
    assert.equal(registry.list().length, 1);
    assert.throws(() => registerInstalledLocalCore(registry, "http://127.0.0.1:4780", "y".repeat(32)), /different credentials/);
    assert.throws(() => registerInstalledLocalCore(registry, "http://127.0.0.1:4782", token), /already belongs/);
    assert.equal(registry.get("local")!.token, token);
  } finally { registry.close(); rmSync(directory, { recursive: true, force: true }); }
});
test("a matching previously named endpoint is not duplicated", () => {
  const directory = mkdtempSync(join(tmpdir(), "fleet-register-install-"));
  const registry = new NetworkRegistry(join(directory, "network.sqlite"));
  const token = "fleet-" + "x".repeat(32);
  try {
    registry.upsert({ id: "workstation", url: "http://127.0.0.1:4780", token });
    assert.equal(registerInstalledLocalCore(registry, "http://127.0.0.1:4780", token), "workstation");
    assert.equal(registry.list().length, 1);
  } finally { registry.close(); rmSync(directory, { recursive: true, force: true }); }
});
