import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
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
test("reviewed same-ID replacement preserves old archive and ordinary install cannot replace", async () => {
  const t = await makeRegistry();
  try {
    const original = zip({ "fleet-pack.json": JSON.stringify(manifest("upgrade-target")) });
    const baseline = createHash("sha256").update(original).digest("hex");
    await t.registry.install(original);
    const candidate = zip({ "fleet-pack.json": JSON.stringify({ ...manifest("upgrade-target"), version: "1.1.0" }) });
    await assert.rejects(() => t.registry.install(candidate), (error: unknown) => error instanceof ApiFault && error.code === "invalid");
    await t.registry.replace(candidate, baseline);
    assert.equal(t.registry.list().find(pack => pack.id === "upgrade-target")?.version, "1.1.0");
    const backups = await readdir(join(t.packsDir, ".replaced"));
    assert.equal(backups.length, 1);
    assert.equal(await readFile(join(t.packsDir, ".replaced", backups[0], "fleet-pack.json"), "utf8"), JSON.stringify(manifest("upgrade-target")));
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

test("core pack activation rejects missing and cyclic dependencies; agent-scope packs install without core activation", async () => {
  const t = await makeRegistry();
  try {
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("missing", ["not-installed"])) }));
    await assert.rejects(() => t.registry.activate("missing"), /Required pack not-installed is not installed/);

    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("cycle-a", ["cycle-b"])) }));
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(manifest("cycle-b", ["cycle-a"])) }));
    await assert.rejects(() => t.registry.activate("cycle-a"), /dependency cycle/);

    // Agent-scope archives install as first-class packs: no core activation state, and activation routes refuse.
    const agentManifest = { ...manifest("agent-only"), activation: "agent" };
    await t.registry.install(zip({ "fleet-pack.json": JSON.stringify(agentManifest) }));
    const agentPack = t.registry.list().find((pack) => pack.id === "agent-only");
    assert.equal(agentPack?.activation, "agent");
    assert.equal(agentPack?.active, undefined, "agent packs have per-agent state, not global core state");
    assert.equal(agentPack?.lifecycle, undefined, "agent packs have per-agent state, not global core state");
    await assert.rejects(() => t.registry.activate("agent-only"), /cannot activate as a core pack/);
    await assert.rejects(() => t.registry.deactivate("agent-only"), /Agent-scope packs have no core activation/);

    // Reviewable replacement follows ordinary archive update rules for agent-scope packs too.
    const baseline = createHash("sha256").update(zip({ "fleet-pack.json": JSON.stringify(agentManifest) })).digest("hex");
    await assert.rejects(() => t.registry.install(zip({ "fleet-pack.json": JSON.stringify({ ...agentManifest, version: "1.1.0" }) })), (error: unknown) => error instanceof ApiFault && error.code === "invalid");
    await t.registry.replace(zip({ "fleet-pack.json": JSON.stringify({ ...agentManifest, version: "1.1.0" }) }), baseline);
    assert.equal(t.registry.list().find((pack) => pack.id === "agent-only")?.version, "1.1.0");
  } finally {
    await t.store.close();
    await rm(t.root, { recursive: true, force: true });
  }
});

test("interrupted directory swaps recover the old or reviewed candidate without losing the pack", async () => {
  for (const stage of ["prepared", "old-moved", "candidate-moved"]) {
    const t = await makeRegistry();
    try {
      const id = "recover-upgrade";
      const oldManifest = manifest(id);
      const nextManifest = { ...oldManifest, version: "1.1.0" };
      const original = zip({ "fleet-pack.json": JSON.stringify(oldManifest) });
      const candidate = zip({ "fleet-pack.json": JSON.stringify(nextManifest) });
      const oldSha256 = createHash("sha256").update(original).digest("hex");
      const candidateSha256 = createHash("sha256").update(candidate).digest("hex");
      await t.registry.install(original);
      await t.registry.activate(id);
      await t.store.close();
      const staged = `${id}.proof.tmp`, backup = `${id}-${oldSha256}`;
      const stagedDir = join(t.packsDir, staged), finalDir = join(t.packsDir, id);
      await mkdir(stagedDir);
      await writeFile(join(stagedDir, "fleet-pack.json"), JSON.stringify(nextManifest));
      await writeFile(join(stagedDir, ".fleet-install.json"), JSON.stringify({ archiveSha256: candidateSha256 }));
      await writeFile(join(t.packsDir, `.replacement-${id}.json`), JSON.stringify({ version: 1, id, oldSha256, candidateSha256, staged, backup, wasActive: true }));
      await writeFile(join(t.packsDir, "active.json"), "[]");
      await mkdir(join(t.packsDir, ".replaced"), { recursive: true });
      if (stage !== "prepared") await rename(finalDir, join(t.packsDir, ".replaced", backup));
      if (stage === "candidate-moved") await rename(stagedDir, finalDir);
      const recovered = new PackRegistry(t.packsDir, join(t.root, "data"), t.store);
      await recovered.open();
      await recovered.restore();
      const installed = recovered.list().find(pack => pack.id === id);
      assert.equal(installed?.version, stage === "prepared" ? "1.0.0" : "1.1.0", stage);
      assert.equal(installed?.archiveSha256, stage === "prepared" ? oldSha256 : candidateSha256, stage);
      assert.equal(recovered.isActive(id), stage === "prepared", stage);
      assert.ok(!(await readdir(t.packsDir)).includes(`.replacement-${id}.json`));
      await recovered.close();
    } finally {
      await t.store.close();
      await rm(t.root, { recursive: true, force: true });
    }
  }
});
