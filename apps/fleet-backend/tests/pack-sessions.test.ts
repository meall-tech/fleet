import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { TaskId } from "@earendil-works/pi-durable";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import { createPackArchive } from "../src/pack-validation.js";
import { faux, tempStore, until } from "./helpers.js";

function packFixture(id: string, runtime?: string) {
  const manifest: FleetPackManifest = {
    schemaVersion: 1,
    compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.3" },
    id,
    version: "1.0.0",
    installed: true,
    title: id,
    description: "Pack session start fixture",
    activation: "core",
    runtime: { backendEntry: "backend/index.mjs" },
    components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
  };
  const files = new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest))]]);
  files.set("backend/index.mjs", Buffer.from(runtime ?? "export async function register(){return {session:async()=>({}),quiesce:async()=>{},dispose:async()=>{}}}"));
  return { manifest, archive: createPackArchive(files) };
}

test("pack session starts coalesce, freeze payloads, namespace identities and replay after restart", async () => {
  const t = await tempStore();
  let store = await t.open();
  const firstPack = packFixture("session-start-alpha");
  const secondPack = packFixture("session-start-beta");
  try {
    await store.packs.install(firstPack.archive);
    await store.packs.install(secondPack.archive);
    await store.packs.activate(firstPack.manifest.id);
    await store.packs.activate(secondPack.manifest.id);
    const firstHost = store.createPackHost(firstPack.manifest, join(t.options.dataDir, "packs", firstPack.manifest.id));
    const secondHost = store.createPackHost(secondPack.manifest, join(t.options.dataDir, "packs", secondPack.manifest.id));
    const request = { key: "shared", name: "Pack-created", cwd: t.work, model: faux, prompt: "first prompt" };

    const [first, concurrentReplay] = await Promise.all([
      firstHost.sessions.start(request, ctx),
      firstHost.sessions.start(request, ctx),
    ]);
    assert.equal(first.session.id, concurrentReplay.session.id);
    assert.equal(first.submissionId, concurrentReplay.submissionId);
    const { c } = await store.resolveAgent(first.session.id, "main");
    assert.ok((await c.agent(ctx)).tools.some((tool) => tool.name === "start_session"), "pack-created sessions include Fleet core tools");

    await assert.rejects(
      () => firstHost.sessions.start({ ...request, prompt: "different prompt" }, ctx),
      /different request/,
    );
    await assert.rejects(
      () => firstHost.sessions.start({ ...request, model: { provider: "faux", modelId: "changed" } }, ctx),
      /different request/,
    );
    await assert.rejects(
      () => firstHost.sessions.start({ ...request, cwd: join(t.work, "project") }, ctx),
      /different request/,
    );

    const otherPackSession = await secondHost.sessions.start({ ...request, name: "Other pack" }, ctx);
    assert.notEqual(first.session.id, otherPackSession.session.id, "the same caller key is isolated by pack ID");
    const coreSession = await store.spawnSession({ key: "shared", name: "Core-created", cwd: t.work, model: faux });
    assert.notEqual(first.session.id, coreSession.session.id, "pack-scoped keys do not collide with core start_session keys");

    await store.close();
    store = await t.open();
    const restoredHost = store.createPackHost(firstPack.manifest, join(t.options.dataDir, "packs", firstPack.manifest.id));
    const replay = await restoredHost.sessions.start(request, ctx);
    assert.equal(replay.session.id, first.session.id);
    assert.equal(replay.submissionId, first.submissionId);
    assert.equal(store.list().length, 3, "restart replay does not create another session");
    const movedWorkspace = join(t.root, "moved-workspace");
    await rename(t.work, movedWorkspace);
    try {
      assert.equal((await restoredHost.sessions.start(request, ctx)).session.id, first.session.id,
        "a completed start replays without revalidating a workspace that may have moved");
    } finally { await rename(movedWorkspace, t.work); }

    await store.archive(store.list().find((row) => row.id === first.session.id)!);
    await assert.rejects(() => restoredHost.sessions.start(request, ctx), /archived; refusing to recreate/);
    assert.equal(store.list().length, 2, "an archived session is not silently replaced");
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("pack session start rejects inactive and draining lifecycle states", async () => {
  const t = await tempStore();
  const id = "session-start-drain";
  const runtime = `
import { defineTask } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
export async function register(host) {
  const Hold = defineTask({
    name: 'session-start-drain.hold', version: 1, initial: () => ({ phase: 'wait' }),
    phases: { wait: async (task, runtime, ctx) => {
      try {
        await readFile(join(host.dataDir, 'release'));
        await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'completed', result: { ok: true } } }), ctx);
        return;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await runtime.sleepUntil(runtime.now() + 25, task.state.checkpoint, ctx);
        return;
      }
    } },
  });
  return {
    session: async () => ({ tasks: [Hold] }),
    ready: async (session, ctx) => {
      const root = await session.harness.root(ctx);
      await root.commit((tx) => tx.createTask(Hold, {}, { ownership: { kind: 'conversation' }, background: true }), ctx);
    },
    quiesce: async () => {}, dispose: async () => {},
  };
}
`;
  const fixture = packFixture(id, runtime);
  let store = await t.open();
  try {
    await store.packs.install(fixture.archive);
    const host = store.createPackHost(fixture.manifest, join(t.options.dataDir, "packs", id));
    const request = { key: "one", name: "Drain probe", cwd: t.work, model: faux };
    await assert.rejects(() => host.sessions.start(request, ctx), /not accepting new sessions/);

    await store.packs.activate(id);
    const started = await host.sessions.start(request, ctx);
    let heldTask!: TaskId;
    const activeHarness = store.opened.get(started.session.id)!.harness;
    await until(async () => {
      const held = (await activeHarness.inspect(ctx)).tasks.find(({ record }) => record.kind === `${id}.hold`);
      if (!held) return false;
      heldTask = held.record.id;
      return true;
    }, 5000, "pack task admission before drain");
    await store.packs.deactivate(id);
    assert.equal(store.packs.list().find((pack) => pack.id === id)?.lifecycle, "draining");
    await assert.rejects(() => host.sessions.start({ ...request, key: "during-drain" }, ctx), /draining/);

    await mkdir(host.dataDir, { recursive: true });
    await writeFile(join(host.dataDir, "release"), "release");
    assert.equal((await activeHarness.waitForTask(heldTask, ctx)).state.outcome.status, "completed");
    await until(async () => store.packs.list().find((pack) => pack.id === id)?.lifecycle === "inactive", 5000, "pack drain completion");
    await assert.rejects(() => host.sessions.start({ ...request, key: "after-drain" }, ctx), /not accepting new sessions/);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("legacy session-spawn receipts keep their identities after the catalog migration", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const input = { key: "legacy:tool:1", name: "Existing session", cwd: t.work, model: faux };
    const original = await store.spawnSession(input);
    const path = (store.catalog.prepare("PRAGMA database_list").get() as { file: string }).file;
    await store.close();
    const legacy = new DatabaseSync(path);
    try {
      legacy.exec(`BEGIN;
        ALTER TABLE session_spawns RENAME TO session_spawns_new;
        CREATE TABLE session_spawns(key TEXT PRIMARY KEY,sessionId TEXT NOT NULL);
        INSERT INTO session_spawns SELECT key,sessionId FROM session_spawns_new WHERE namespace='core';
        DROP TABLE session_spawns_new;
        COMMIT;`);
    } finally { legacy.close(); }
    store = await t.open();
    assert.equal((await store.spawnSession(input)).session.id, original.session.id);
    assert.equal(store.list().length, 1);
  } finally { await store.close(); await t.cleanup(); }
});

test("a ready hook cannot recursively provision more sessions", async () => {
  const t = await tempStore();
  const store = await t.open();
  const fixture = packFixture("session-recursion", `
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
export async function register(host) {
  return {
    session: async () => ({}),
    ready: async (session, context) => {
      try {
        await host.sessions.start({key:'recursive',name:'Recursive',cwd:session.cwd}, context);
        throw Error('Recursive session creation was allowed');
      } catch (error) {
        if (!error.message.includes('initialized')) throw error;
        await writeFile(join(host.dataDir,'blocked'), error.message);
      }
    },
    quiesce: async () => {}, dispose: async () => {}
  };
}`);
  try {
    await store.packs.install(fixture.archive);
    await store.packs.activate(fixture.manifest.id);
    const host = store.createPackHost(fixture.manifest, join(t.options.dataDir, "packs", fixture.manifest.id));
    const result = await host.sessions.start({ key: "outer", name: "Outer", cwd: t.work }, ctx);
    assert.equal(store.list().length, 1);
    assert.equal(result.session.name, "Outer");
    assert.match(await readFile(join(host.dataDir, "blocked"), "utf8"), /initialized/);
  } finally { await store.close(); await t.cleanup(); }
});
