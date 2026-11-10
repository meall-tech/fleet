import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readNetworkDocument, writeNetworkDocument } from "../src/node/config-file.js";
import { parseNetworkConfig } from "../src/node/config.js";

test("network document updates are validated, atomic, private, and keep a rollback copy", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-network-file-"));
  const file = join(dir, "fleet-network.yaml");
  try {
    const doc = readNetworkDocument(file);
    doc.devices!.core = { kind: "url", url: "https://core.example:4780" };
    assert.equal(writeNetworkDocument(file, doc), undefined);
    const changed = readNetworkDocument(file);
    (changed.devices!.core as Record<string, unknown>).url = "https://new.example:4780";
    const backup = writeNetworkDocument(file, changed);
    assert.ok(backup);
    assert.match(await readFile(backup!, "utf8"), /core\.example/);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const saved = await readFile(file, "utf8");
    assert.equal(parseNetworkConfig(saved).devices.core?.url, "https://new.example:4780");
    assert.throws(() => writeNetworkDocument(file, { defaults: { port: -1 }, devices: { invalid: { kind: "local" } } }), /port is invalid/);
    assert.equal(await readFile(file, "utf8"), saved);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
