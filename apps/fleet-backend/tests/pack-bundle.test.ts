import assert from "node:assert/strict";
import { readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { installBundlePacks, loadBundle, parseBundleManifest } from "../src/pack-bundle.js";
import { Store } from "../src/store.js";
import { tempStore, bootServer, newToken, delay } from "./helpers.js";

function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal stored (method 0) ZIP with one file, matching the strict archive reader. */
function zip(files: Record<string, string>) {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0, centralSize = 0;
  const names = Object.keys(files);
  for (const path of names) {
    const name = Buffer.from(path), body = Buffer.from(files[path]), crc = crc32(body);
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

const archiveManifest = (id: string) => JSON.stringify({
  schemaVersion: 1,
  compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.3" },
  id, version: "1.0.0", title: id, description: `Bundle test pack ${id}`, activation: "core",
  components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
});

/** Fixture bundle directory: packs/bundle.json + dist/<id>.zip for five archive packs. */
async function bundleFixture(packs: string[]) {
  const dir = join(await tmpdir(), `fleet-bundle-${createHash("sha256").update(String(Math.random())).digest("hex").slice(0, 12)}`);
  await mkdir(join(dir, "packs"), { recursive: true });
  await mkdir(join(dir, "dist"), { recursive: true });
  const all = [...new Set(["fleet-agent-safety", ...packs])];
  const manifest = { version: 1, packs: all.map((id) => ({ id, source: `packs/${id}`, archive: `dist/${id}.zip` })) };
  await writeFile(join(dir, "packs", "bundle.json"), JSON.stringify(manifest, null, 2));
  for (const id of all) await writeFile(join(dir, "dist", `${id}.zip`), zip({ "fleet-pack.json": archiveManifest(id) }));
  return dir;
}

test("parseBundleManifest validates entries and rejects malformed manifests", () => {
  assert.equal(parseBundleManifest({ version: 1, packs: [{ id: "a", archive: "dist/a.zip" }, { id: "b", archive: "dist/b.zip" }] }).packs.length, 2);
  assert.throws(() => parseBundleManifest(null), /Invalid pack bundle manifest/);
  assert.throws(() => parseBundleManifest({ version: 2, packs: [{ id: "a", archive: "dist/a.zip" }] }), /expected \{ version: 1/);
  assert.throws(() => parseBundleManifest({ version: 1, packs: [] }), /expected \{ version: 1/);
  assert.throws(() => parseBundleManifest({ version: 1, packs: [{ id: "Bad Id", archive: "dist/a.zip" }] }), /Invalid pack bundle id/);
  assert.throws(() => parseBundleManifest({ version: 1, packs: [{ id: "a", archive: "dist/a.zip" }, { id: "a", archive: "dist/a.zip" }] }), /Duplicate pack bundle entry/);
  assert.throws(() => parseBundleManifest({ version: 1, packs: [{ id: "a", archive: "dist/../a.zip" }] }), /needs an archive file name/);
  assert.throws(() => parseBundleManifest({ version: 1, packs: [{ id: "a", source: "/abs" }] }), /needs an archive file name/);
});

test("the shipped bundle manifest lists exactly the five core packs", async () => {
  const { manifest } = await loadBundle(join(process.cwd(), "..", ".."));
  assert.deepEqual([...manifest.packs.map((pack) => pack.id)].sort(), [
    "fleet-agent-safety", "fleet-browser", "fleet-kanban", "fleet-project-github-issues", "fleet-watcher",
  ]);
  for (const pack of manifest.packs) {
    assert.ok(pack.archive && pack.source, `every bundle pack is an archive pack: ${pack.id}`);
    assert.ok(existsSync(join(process.cwd(), "..", "..", pack.archive!)), `bundle archive missing: ${pack.archive} (run: npm --prefix apps/fleet-backend run pack:bundle)`);
  }
});

test("bundle install on a fresh data dir installs every archive pack inactive; restart keeps them inactive", async () => {
  const fixture = await tempStore();
  const dir = await bundleFixture(["fleet-kanban", "fleet-browser"]);
  try {
    const options = { ...fixture.options, packBundleDir: dir };
    const first = await Store.open(options);
    const listed = () => first.packs.list().map((pack) => ({ id: pack.id, lifecycle: pack.lifecycle }));
    const states = listed();
    assert.deepEqual(states.map((pack) => pack.id).sort(), ["fleet-agent-safety", "fleet-browser", "fleet-kanban"]);
    assert.ok(states.every((pack) => pack.lifecycle === "inactive"), "bundle packs must install inactive");
    await first.close();
    // Reopen the same data dir with the bundle configured: nothing auto-activates.
    const second = await Store.open(options);
    assert.ok(second.packs.list().every((pack) => pack.lifecycle === "inactive"), "no bundle pack auto-activates on core boot");
    assert.ok(second.packs.list().every((pack) => pack.archiveSha256 && /^[a-f0-9]{64}$/.test(pack.archiveSha256)));
    // Activation round-trip exactly as for manually installed packs.
    await second.packs.activate("fleet-kanban");
    assert.equal(second.packs.isActive("fleet-kanban"), true);
    assert.equal(second.packs.list().find((pack) => pack.id === "fleet-kanban")?.lifecycle, "active");
    await second.packs.deactivate("fleet-kanban");
    await second.packs.finishDraining();
    assert.equal(second.packs.list().find((pack) => pack.id === "fleet-kanban")?.lifecycle, "inactive");
    // Re-running the bundle install is a no-op for present packs.
    const again = await installBundlePacks(dir, (await loadBundle(dir)).manifest, (archive) => second.packs.install(archive),
      (id) => second.packs.list().some((pack) => pack.id === id));
    assert.deepEqual(again, { installed: [], present: ["fleet-agent-safety", "fleet-kanban", "fleet-browser"], skipped: [], upgraded: [] });
    await second.close();
  } finally {
    await fixture.cleanup();
    await rm(dir, { recursive: true, force: true });
  }
});

test("missing bundle archives are skipped with a warning; corrupt bytes fail the boot precisely", async () => {
  const fixture = await tempStore();
  try {
    const dir = await bundleFixture(["fleet-kanban", "fleet-browser"]);
    await rm(join(dir, "dist", "fleet-browser.zip"));
    const partial = await Store.open({ ...fixture.options, packBundleDir: dir });
    assert.deepEqual(partial.packs.list().map((pack) => pack.id).sort(), ["fleet-agent-safety", "fleet-kanban"], "missing archives skip instead of failing the core");
    await partial.close();
  } finally {
    await fixture.cleanup();
  }
  const corruptFixture = await tempStore();
  try {
    const corrupt = await bundleFixture(["fleet-kanban"]);
    await writeFile(join(corrupt, "dist", "fleet-kanban.zip"), Buffer.from("this is not a zip file"));
    await assert.rejects(() => Store.open({ ...corruptFixture.options, packBundleDir: corrupt }), /Invalid ZIP|archive/, "invalid bundle bytes must fail with a precise error");
    await rm(corrupt, { recursive: true, force: true });
  } finally {
    await corruptFixture.cleanup();
  }
});

test("bundle install never replaces existing archive bytes", async () => {
  const dir = await bundleFixture(["fleet-kanban"]);
  try {
    const { manifest } = await loadBundle(dir);
    const existing = new Set(["fleet-agent-safety", "fleet-kanban"]);
    const result = await installBundlePacks(dir, manifest, () => { throw new Error("must not install over existing bytes"); },
      (id) => existing.has(id));
    assert.deepEqual(result.installed, []);
    assert.deepEqual(result.present.sort(), ["fleet-agent-safety", "fleet-kanban"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("provisioned core: bundle packs listed with bundled flag, inactive across restart, activate round-trip over HTTP", async () => {
  const home = join(await tmpdir(), `fleet-bundle-server-${Date.now()}`);
  const token = newToken();
  const dir = await bundleFixture(["fleet-kanban", "fleet-project-github-issues"]);
  const server = await bootServer({ home, startDirs: join(home, "work"), token, bundleDir: dir });
  try {
    const base = server.base;
    const headers = { authorization: `Bearer ${token}` };
    const list = async (): Promise<Array<{ id: string; active?: boolean; bundled?: boolean; lifecycle?: string; archiveSha256?: string }>> =>
      (await fetch(`${base}/v1/packs`, { headers })).json();
    let packs = await list();
    for (const id of ["fleet-kanban", "fleet-project-github-issues"]) {
      const pack = packs.find((item) => item.id === id);
      assert.ok(pack, `${id} missing from /v1/packs`);
      assert.equal(pack.active, false, `${id} must not auto-activate`);
      assert.equal(pack.bundled, true, `${id} must be marked bundled`);
      assert.equal(pack.lifecycle, "inactive");
    }
    assert.equal(packs.find((item) => item.id === "fleet-agent-safety")?.bundled, true);
    assert.equal(packs.find((item) => item.id === "fleet-agent-safety")?.lifecycle, "inactive", "agent-safety installs inactive like every bundle pack");
    // Activate and deactivate over the normal API, exactly as for manual installs.
    const activate = await (await fetch(`${base}/v1/packs/fleet-kanban/activate`, { method: "POST", headers, body: "{}" })).json();
    assert.equal(activate.active, true);
    assert.equal((await list()).find((item) => item.id === "fleet-kanban")?.active, true);
    const deactivate = await (await fetch(`${base}/v1/packs/fleet-kanban/deactivate`, { method: "POST", headers, body: "{}" })).json();
    assert.equal(deactivate.active, false);
    await server.stop();
    await delay(200);
    // Restart with the same data dir: still installed, still inactive.
    await server.start();
    packs = await list();
    assert.equal(packs.find((item) => item.id === "fleet-kanban")?.lifecycle, "inactive", "no bundle pack auto-activates across restart");
    assert.equal(packs.find((item) => item.id === "fleet-project-github-issues")?.archiveSha256?.length, 64);
    await server.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true }).catch(() => {});
  }
});