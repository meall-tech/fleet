import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("root sandbox context excludes backend runtime credentials after source inclusion", () => {
  const rules = readFileSync(new URL("../../../.dockerignore", import.meta.url), "utf8")
    .split(/\r?\n/).map((line) => line.trim());
  const include = rules.indexOf("!apps/fleet-backend/**");
  assert.ok(include >= 0);
  for (const directory of ["auth", "packs", "pack-reviews"]) {
    assert.ok(rules.lastIndexOf(`apps/fleet-backend/${directory}`) > include,
      `${directory} must be excluded after the backend source allowlist`);
  }
});
