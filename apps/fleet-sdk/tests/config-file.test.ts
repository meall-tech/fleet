import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { parse } from "yaml";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { networkConfigParseMessage, readNetworkDocument, writeNetworkDocument } from "../src/node/config-file.js";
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

test("read → mutate → write → read round-trips never produce duplicate keys (#144)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-network-file-"));
  const file = join(dir, "fleet-network.yaml");
  try {
    const doc = readNetworkDocument(file);
    for (const id of ["alpha", "beta", "gamma"])
      doc.devices![id] = { kind: "url", url: `https://${id}.example:4780` };
    writeNetworkDocument(file, doc);
    // yaml.parse rejects duplicate keys, so parsing the written text proves uniqueness.
    const roundOne = parse(await readFile(file, "utf8")) as { devices: Record<string, unknown> };
    assert.deepEqual(Object.keys(roundOne.devices).sort(), ["alpha", "beta", "gamma"]);
    const reread = readNetworkDocument(file);
    (reread.devices!.beta as Record<string, unknown>).icon = "server";
    writeNetworkDocument(file, reread, false);
    const roundTwo = parse(await readFile(file, "utf8")) as { devices: Record<string, unknown> };
    assert.deepEqual(Object.keys(roundTwo.devices).sort(), ["alpha", "beta", "gamma"]);
    assert.equal(parseNetworkConfig(await readFile(file, "utf8")).devices.beta?.icon, "server");
    // And the reader reports a manually broken duplicate-key document as a parse error.
    await writeFile(join(dir, "broken.yaml"), "devices:\n  alpha:\n    host: 127.0.0.1\n    host: 0.0.0.0\n");
    let cause: unknown;
    try { readNetworkDocument(join(dir, "broken.yaml")); }
    catch (error) { cause = error; }
    assert.throws(() => readNetworkDocument(join(dir, "broken.yaml")), /Map keys must be unique/);
    assert.match(networkConfigParseMessage(cause) ?? "", /Map keys must be unique/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
