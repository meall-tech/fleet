import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { buildPack } from "../scripts/build-pack.js";
import { readPackArchive } from "../src/pack-validation.js";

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
    assert.deepEqual([...files.keys()].sort(), ["assets/guide.txt", "backend/index.mjs", "fleet-pack.json", "ui/index.js"]);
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
