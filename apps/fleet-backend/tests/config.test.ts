import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";

test("backend config accepts Codex OAuth and rejects unknown providers", () => {
  const env = {
    FLEET_HOME: "/tmp/fleet-codex-test",
    FLEET_ENV_FILE: "/tmp/fleet-codex-test/missing.env",
    FLEET_TOKEN: "t".repeat(32),
    FLEET_PROVIDER: "openai-codex",
    FLEET_START_DIRS: "/tmp",
  };
  assert.equal(loadConfig([], env).provider, "openai-codex");
  assert.throws(() => loadConfig([], { ...env, FLEET_PROVIDER: "codex" }), /Unsupported FLEET_PROVIDER: codex/);
});
