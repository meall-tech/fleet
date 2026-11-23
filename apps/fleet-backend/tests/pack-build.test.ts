import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { buildPack } from "../scripts/build-pack.js";
import { readPackArchive } from "../src/pack-validation.js";
import { tempStore } from "./helpers.js";

async function sourceFixture() {
  const root = await mkdtemp(join(tmpdir(), "fleet-pack-build-")), source = join(root, "source");
  await mkdir(join(source, "backend"), { recursive: true });
  await mkdir(join(source, "ui")); await mkdir(join(source, "assets"));
  await writeFile(join(source, "fleet-pack.json"), JSON.stringify({ schemaVersion: 1, id: "builder-test", version: "1.0.0", title: "Builder test", description: "Builder integration test", activation: "core", compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.0" }, runtime: { backendEntry: "backend/index.mjs", uiEntry: "ui/index.js" }, components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] } }));
  // The dependency is deliberately absent from the source directory: resolve the core's shipped dependency.
  await writeFile(join(source, "backend/index.ts"), 'import { satisfies } from "semver"; import { basename } from "node:path"; export const bundled = satisfies("1.0.3", "^1.0.0"); export const name = basename("/a/b"); export async function register(){return {session:async()=>({}),quiesce:async()=>{},dispose:async()=>{}}}');
  await writeFile(join(source, "ui/index.js"), "export const title = 'test';");
  await writeFile(join(source, "assets/guide.txt"), "Deliberately shipped asset");
  await writeFile(join(source, ".env"), "SECRET=must-not-ship");
  await writeFile(join(source, "unrelated.txt"), "Not a build output");
  return { root, source, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test("generic builder bundles dependencies and ships only deliberate outputs", async () => {
  const f = await sourceFixture();
  try {
    const out = join(f.root, "built.zip"), result = await buildPack(f.source, out);
    assert.equal(result.path, out); assert.equal(result.validation.static.status, "passed"); assert.equal(result.validation.runtime.status, "not-run");
    const files = readPackArchive(await readFile(out));
    assert.ok(files.has("backend/index.mjs"));
    assert.ok(![...files.keys()].some(name => /(?:^|\/)(?:\.env|unrelated\.txt)$/.test(name)));
    const modulePath = join(f.root, "isolated.mjs"); await writeFile(modulePath, files.get("backend/index.mjs")!);
    await rm(f.source, { recursive: true });
    // This generated module exists only at test runtime, so a static import cannot exercise the boundary.
    const loaded = await import(pathToFileURL(modulePath).href);
    assert.equal(loaded.bundled, true); assert.equal(loaded.name, "b"); assert.equal(typeof loaded.register, "function");
  } finally { await f.cleanup(); }
});

test("generic builder rejects private assets and links instead of shipping them", async () => {
  const f = await sourceFixture();
  try {
    await writeFile(join(f.source, "assets/credentials.json"), "secret");
    await assert.rejects(buildPack(f.source), /Private file/);
    await rm(join(f.source, "assets/credentials.json"));
    await symlink(join(f.source, "unrelated.txt"), join(f.source, "assets/link.txt"));
    await assert.rejects(buildPack(f.source), /Links and special/);
  } finally { await f.cleanup(); }
});

test("an installed archive retains editable code that rebuilds without its original workspace", async () => {
  const f = await sourceFixture(), t = await tempStore();
  const store = await t.open();
  try {
    await writeFile(join(f.source, "backend/private-note.env"), "DO_NOT_DISTRIBUTE");
    await writeFile(join(f.source, "backend/.env"), "SECRET=do-not-copy");
    await writeFile(join(f.source, "backend/credentials.json"), '{"secret":true}');
    await writeFile(join(f.source, "backend/check.test.mts"), "export const authorTest = true;");
    await mkdir(join(f.source, "tests"));
    await writeFile(join(f.source, "tests/report.test.mts"), 'import { test } from "node:test"; import assert from "node:assert/strict"; import { name } from "../backend/index.js"; test("report name", () => assert.equal(name, "b"));');
    const built = await buildPack(f.source, join(f.root, "original.zip"));
    const files = readPackArchive(await readFile(built.path));
    const prefix = "assets/fleet-source/";
    assert.ok(files.has(`${prefix}backend/check.test.mts`));
    assert.ok(files.has(`${prefix}tests/report.test.mts`));
    assert.ok(![...files.keys()].some(name => name.endsWith("/.env") || name.endsWith("/credentials.json") || name.endsWith("/private-note.env")));
    await store.packs.install(await readFile(built.path));
    const line = (await store.packWorkflow.guide()).split("\n").find(line => line.startsWith("Installed packs (authoritative): "));
    assert.ok(line);
    const inventory = JSON.parse(line.slice("Installed packs (authoritative): ".length));
    const source = inventory.find((pack: { id: string }) => pack.id === "builder-test");
    assert.equal(source.editableSourceDirectory, join(t.options.dataDir, "packs/builder-test/assets/fleet-source"));
    assert.equal(await readFile(join(source.editableSourceDirectory, "backend/index.ts"), "utf8"), await readFile(join(f.source, "backend/index.ts"), "utf8"));
    const editable = join(f.root, "editable");
    // Simulate the agent copying the package, then overlaying its authoring snapshot.
    for (const [name, bytes] of files) {
      for (const destination of [join(editable, name), ...(name.startsWith(prefix) ? [join(editable, name.slice(prefix.length))] : [])]) {
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, bytes);
      }
    }
    await rm(f.source, { recursive: true });
    const sourceFile = join(editable, "backend/index.ts");
    await writeFile(sourceFile, (await readFile(sourceFile, "utf8")).replace('basename("/a/b")', 'basename("/changed/report")'));
    const manifestFile = join(editable, "fleet-pack.json"), manifest = JSON.parse(await readFile(manifestFile, "utf8"));
    manifest.version = "1.0.1";
    await writeFile(manifestFile, JSON.stringify(manifest));
    const updated = await buildPack(editable, join(f.root, "updated.zip"));
    const updatedFiles = readPackArchive(await readFile(updated.path));
    assert.ok(![...updatedFiles.keys()].some(name => name.includes(`${prefix}${prefix}`)));
    assert.equal(JSON.parse(updatedFiles.get(`${prefix}fleet-pack.json`)!.toString()).version, "1.0.1");
    const modulePath = join(f.root, "updated.mjs");
    await writeFile(modulePath, updatedFiles.get("backend/index.mjs")!);
    // The rebuilt module is generated inside this test; no static import target exists.
    const loaded = await import(pathToFileURL(modulePath).href);
    assert.equal(loaded.name, "report");
    assert.equal(loaded.bundled, true);
  } finally { await store.close(); await t.cleanup(); await f.cleanup(); }
});

test("editable source collection refuses symlinked source files", async () => {
  const f = await sourceFixture();
  try {
    await symlink(join(f.source, "unrelated.txt"), join(f.source, "backend/linked.ts"));
    await assert.rejects(buildPack(f.source), /Links and special files/);
  } finally { await f.cleanup(); }
});
