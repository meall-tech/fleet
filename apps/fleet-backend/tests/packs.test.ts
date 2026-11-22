import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { ApiFault } from "../src/errors.js";
import { PackRegistry } from "../src/packs.js";
import { tempStore } from "./helpers.js";

function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files: Record<string, string>) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  let centralSize = 0;
  const names = Object.keys(files);
  for (const path of names) {
    const name = Buffer.from(path);
    const body = Buffer.from(files[path]);
    const crc = crc32(body);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(body.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, body);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(body.length, 20);
    directory.writeUInt32LE(body.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);
    offset += header.length + name.length + body.length;
    centralSize += directory.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

const manifest = (id: string, requires: string[] = [], runtime?: { backendEntry: string }) => ({
  schemaVersion: 1,
  compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.3" },
  id,
  version: "1.0.0",
  title: id,
  description: `Test pack ${id}`,
  activation: "core",
  installed: true,
  ...(requires.length ? { requires } : {}),
  ...(runtime ? { runtime } : {}),
  components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
});

async function makeRegistry() {
  const fixture = await tempStore();
  const store = await fixture.open();
  return { root: fixture.root, packsDir: join(fixture.options.dataDir, "packs"), registry: store.packs, store };
}

test("core pack dependencies activate transitively, protect required packs, and restore from explicit roots", async () => {
  const t = await makeRegistry();
  try {
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("shared")) }));
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("proactive", ["shared"])) }));
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("other", ["shared"])) }));

    await t.registry.activate("proactive");
    assert.deepEqual(t.registry.list().map(({ id, active }) => [id, active]).sort(), [
      ["other", false], ["proactive", true], ["shared", true],
    ]);
    assert.deepEqual(JSON.parse(await readFile(join(t.packsDir, "active.json"), "utf8")), ["proactive"]);
    await assert.rejects(() => t.registry.deactivate("shared"), (error) =>
      error instanceof ApiFault && error.code === "conflict" && /proactive/.test(error.message));

    const restored = new PackRegistry(t.packsDir, t.store.options.dataDir, t.store);
    await restored.open();
    await restored.restore();
    assert.equal(restored.isActive("proactive"), true);
    assert.equal(restored.isActive("shared"), true);
    await restored.deactivate("proactive");
    assert.equal(restored.isActive("proactive"), false);
    assert.equal(restored.isActive("shared"), false);

    await restored.activate("shared");
    await restored.activate("other");
    await restored.deactivate("other");
    assert.equal(restored.isActive("shared"), true, "an explicitly activated dependency stays active");
    await restored.deactivate("shared");
    assert.equal(restored.isActive("shared"), false);
    await restored.close();
  } finally {
    await t.store.close();
    await rm(t.root, { recursive: true, force: true });
  }
});

test("failed dependency activation retains recovery metadata and closes resources on shutdown", async () => {
  const t = await makeRegistry();
  try {
    await t.registry.install(zip({
      "fleet-pack.json": JSON.stringify(manifest("dependency", [], { backendEntry: "backend/index.mjs" })),
      "backend/index.mjs": "import { writeFile } from 'node:fs/promises'; export function register({ packDir }) { return { session: async () => ({}), quiesce: async () => {}, dispose: () => writeFile(`${packDir}/closed`, 'yes') }; }",
    }));
    await t.registry.install(zip({
      "fleet-pack.json": JSON.stringify(manifest("broken", ["dependency"], { backendEntry: "backend/index.mjs" })),
      "backend/index.mjs": "export function register() { throw new Error('fixture failure'); }",
    }));

    await assert.rejects(() => t.registry.activate("broken"), /fixture failure/);
    assert.equal(t.registry.isActive("dependency"), true);
    assert.equal(t.registry.isActive("broken"), false);
    assert.deepEqual(JSON.parse(await readFile(join(t.packsDir, "active.json"), "utf8")), ["broken"]);
    await t.registry.close();
    assert.equal(await readFile(join(t.packsDir, "dependency", "closed"), "utf8"), "yes");
  } finally {
    await t.store.close();
    await rm(t.root, { recursive: true, force: true });
  }
});

test("core pack activation rejects missing and cyclic dependencies; archive packs must be core-scoped", async () => {
  const t = await makeRegistry();
  try {
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("missing", ["not-installed"])) }));
    await assert.rejects(() => t.registry.activate("missing"), /Required pack not-installed is not installed/);

    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("cycle-a", ["cycle-b"])) }));
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("cycle-b", ["cycle-a"])) }));
    await assert.rejects(() => t.registry.activate("cycle-a"), /dependency cycle/);

    const agentManifest = { ...manifest("agent-only"), activation: "agent" };
    await assert.rejects(
      () => t.registry.install(zip({ "fleet-pack.json": JSON.stringify(agentManifest) })),
      /core-scoped/,
    );
    assert.equal(t.registry.list().some((pack) => pack.id === "agent-only"), false);
  } finally {
    await t.store.close();
    await rm(t.root, { recursive: true, force: true });
  }
});
