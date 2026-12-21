// Issue #166: pack failure isolation and upgrade-over-installed semantics.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Conversation, ConversationId } from "@earendil-works/pi-durable";
import type { Harness } from "@earendil-works/pi-durable";
import { ApiFault } from "../src/errors.js";
import { PackRegistry } from "../src/packs.js";
import { createPackArchive } from "../src/pack-validation.js";
import { installStoreBundle } from "../src/pack-bundle.js";
import { Store, type SessionRow } from "../src/store.js";
import { faux, tempStore, until } from "./helpers.js";

type ConversationTarget = { row: SessionRow; h: Harness; c: Conversation };

const manifest = (id: string, version = "1.0.0", overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.3" },
  id,
  version,
  title: id,
  description: `Test pack ${id}`,
  activation: "core",
  installed: true,
  components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
  ...overrides,
});

const sha256 = (archive: Buffer) => createHash("sha256").update(archive).digest("hex");

/** A working agent-scope pack runtime; `entry` replaces the backend entry source. */
const agentPack = (id: string, version = "1.0.0", entry = "export function register() { return { session: async () => ({}), quiesce: async () => {}, dispose: async () => {} }; }") =>
  createPackArchive(new Map([
    ["fleet-pack.json", Buffer.from(JSON.stringify(manifest(id, version, { activation: "agent", runtime: { backendEntry: "backend/index.mjs" } })))],
    ["backend/index.mjs", Buffer.from(entry)],
  ]));

/** A pack whose backend entry fails at import time, exactly like the fleet-kanban fixture (#165). */
const brokenPack = (id: string, version = "1.0.0", activation = "agent") =>
  createPackArchive(new Map([
    ["fleet-pack.json", Buffer.from(JSON.stringify(manifest(id, version, { activation, runtime: { backendEntry: "backend/index.mjs" } })))],
    ["backend/index.mjs", Buffer.from("import { randomUUID } from 'node:fs/promises'; export function register() { return {}; }")],
  ]));

/** A core pack with a hold job that waits for `release` in the pack data dir, so live work is observable. */
function holdPack(id: string, version = "1.0.0") {
  const code = `
import { defineTask } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
import { startJobRun } from ${JSON.stringify(new URL("../../fleet-sdk/src/node/job-runtime.ts", import.meta.url).href)};
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
export async function register(host) {
  const release = join(host.dataDir, 'release');
  const Hold = defineTask({ name: ${JSON.stringify(`${id}.hold`)}, version: 1, initial: () => ({ phase: 'wait' }),
    phases: { wait: async (task, runtime, ctx) => {
      try { await readFile(release); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // A fresh checkpoint per sleep, so every wake counts as durable progress.
        await runtime.sleepUntil(runtime.now() + 25, { phase: 'wait', at: runtime.now() }, ctx);
        return;
      }
      return { status: 'terminal', outcome: { status: 'completed', result: { ok: true } } };
    } }, abort: async (task, runtime, ctx) => runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx) });
  const tool = { name: ${JSON.stringify(`${id.replaceAll("-", "_")}_tool`)}, description: 'probe',
    parameters: { type: 'object', properties: {}, additionalProperties: false }, replay: 'safe', execute: async () => ({ output: [{ type: 'text', text: 'ok' }] }) };
  const definition = { id: ${JSON.stringify(`${id}-job`)}, version: 1, title: 'Hold', summary: 'Hold', phases: [{ id: 'wait', label: 'Wait', summary: 'Wait' }], inputs: [], approval: false, resultPath: 'fixture', seconds: 1 };
  return {
    session: async () => ({ extensions: [{ extension: { name: ${JSON.stringify(`${id}.ext`)}, tools: [tool] }, selection: 'optional', title: 'Ext', description: 'Ext' }],
      tasks: [Hold], readOnlyTools: [],
      jobs: [{ definition, task: Hold, start: (tx, input) => startJobRun(tx, { ...input, definition, task: Hold }) }] }),
    quiesce: async () => {}, dispose: async () => {},
  };
}`;
  return createPackArchive(new Map([
    ["fleet-pack.json", Buffer.from(JSON.stringify(manifest(id, version, { runtime: { backendEntry: "backend/index.mjs" } })))],
    ["backend/index.mjs", Buffer.from(code)],
  ]));
}

test("a failing agent pack stays isolated: recovery continues and the failure is surfaced per pack", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Before", cwd: t.work, model: faux });
    await store.packs.install(agentPack("good-agent"));
    assert.equal(store.packs.isActive("good-agent"), true, "agent packs activate on install");
    await assert.rejects(() => store.packs.install(brokenPack("broken-agent")), /Could not activate pack broken-agent/);
    const broken = store.packs.list().find((pack) => pack.id === "broken-agent")!;
    assert.equal(broken.activationState, "inactive due to error");
    assert.match(broken.error!, /broken-agent/);
    assert.equal(store.packs.recoveryProblems().length, 0, "an isolated failure never holds recovery");
    const after = await store.create({ name: "After", cwd: t.work, model: faux });
    assert.ok(after.id, "session creation still works with a broken pack installed");
    await store.close();
    store = await t.open();
    // Recovery with the broken pack installed: other packs and every session recover normally.
    assert.equal(store.packs.recoveryProblems().length, 0);
    assert.equal(store.packs.isActive("good-agent"), true);
    for (const row of store.list()) {
      const summary = await store.sessionSummary(row);
      assert.equal((summary as { error?: string }).error, undefined, `session ${row.name} opened without a recovery error`);
    }
    assert.ok((store.deviceInfo().packs ?? []).some((pack) => pack.id === "broken-agent" && pack.error));
    assert.ok((await store.create({ name: "Third", cwd: t.work, model: faux })).id);
    assert.ok(store.opened.has(session.id));
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("a failing dependency of an activated core pack still holds recovery (fail closed)", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    // The dependency fails only on the second activation, so the first boot installs and activates cleanly.
    const depEntry = `import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
export async function register(host) {
  try { await stat(join(host.packDir, 'started')); throw new Error('second activation failure'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await writeFile(join(host.packDir, 'started'), '1');
  return { session: async () => ({}), quiesce: async () => {}, dispose: async () => {} };
}`;
    const depArchive = createPackArchive(new Map([
      ["fleet-pack.json", Buffer.from(JSON.stringify(manifest("held-dep", "1.0.0", { runtime: { backendEntry: "backend/index.mjs" } })))],
      ["backend/index.mjs", Buffer.from(depEntry)],
    ]));
    const neededArchive = createPackArchive(new Map([
      ["fleet-pack.json", Buffer.from(JSON.stringify(manifest("needed", "1.0.0", { requires: ["held-dep"] })))],
    ]));
    const session = await store.create({ name: "Work", cwd: t.work, model: faux });
    await store.packs.install(depArchive);
    await store.packs.install(neededArchive);
    await store.packs.activate("needed");
    assert.equal(store.packs.isActive("held-dep"), true);

    await store.close();
    store = await t.open();
    assert.match(store.packs.recoveryProblems().join("; "), /held-dep.*second activation failure/);
    for (const row of store.list()) {
      const summary = await store.sessionSummary(row);
      assert.match((summary as { error?: string }).error ?? "", /Recovery paused/, "the hold is preserved for the required dependency");
    }
    await assert.rejects(() => store.create({ name: "Blocked", cwd: t.work, model: faux }), /recovery is paused/i);
    assert.equal(store.packs.isActive("needed"), true, "the dependent pack stays activated");
    const dep = store.packs.list().find((pack) => pack.id === "held-dep")!;
    assert.match(dep.error!, /second activation failure/);
    void session;
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("session errors unrelated to a pack do not make its live work or references positive", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    await store.packs.install(createPackArchive(new Map([
      ["fleet-pack.json", Buffer.from(JSON.stringify(manifest("scoped-pack")))],
    ])));
    const session = await store.create({ name: "Broken later", cwd: t.work, model: faux });
    assert.ok(await store.packHasLiveWork("scoped-pack") === false);
    await store.close();
    // Corrupt the session's own storage: an open failure unrelated to any pack.
    await rm(join(t.options.dataDir, "sessions", session.id, "agent.sqlite"), { force: true });
    store = await t.open();
    const row = store.list().find((item) => item.id === session.id)!;
    const summary = await store.sessionSummary(row);
    assert.match((summary as { error?: string }).error ?? "", /unavailable|ENOENT|sqlite|Cannot|Session/i, "the session fails to open");    assert.equal(await store.packHasLiveWork("scoped-pack"), false, "an unrelated session error is not live work for the pack");
    assert.equal(await store.packHasReferences("scoped-pack"), false);
    // And the pack can still be upgraded/replaced without being blocked by that error.
    await store.packs.upgrade(createPackArchive(new Map([
      ["fleet-pack.json", Buffer.from(JSON.stringify(manifest("scoped-pack", "1.1.0")))],
    ])));
    assert.equal(store.packs.list().find((pack) => pack.id === "scoped-pack")?.version, "1.1.0");
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("disabled or inherited-disabled extension selections do not block uninstall (#cleanup)", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    await store.packs.install(holdPack("ref-pack"));
    await store.packs.activate("ref-pack");
    const session = await store.create({ name: "Refs", cwd: t.work, model: faux });
    const target = await store.resolveAgent(session.id, "main") as ConversationTarget;
    const { row, c } = target;
    // Enabled selection: uninstall must be blocked.
    await store.selectPackExtensions(row, c, "ref-pack", ["ref-pack.ext"]);
    assert.equal(await store.packHasReferences("ref-pack"), true, "an enabled selection blocks uninstall");
    // Disabled selection: the pack must be uninstallable again.
    await store.selectPackExtensions(row, c, "ref-pack", []);
    assert.equal(await store.packHasReferences("ref-pack"), false, "a disabled selection does not block uninstall");
    // Enabled selection blocks — but the operator can force an uninstall
    // explicitly; stale selections on agents are tolerated at runtime.
    await store.selectPackExtensions(row, c, "ref-pack", ["ref-pack.ext"]);
    await assert.rejects(() => store.packs.uninstall("ref-pack"), /references it/);
    await store.packs.uninstall("ref-pack", true);
    assert.ok(!store.packs.list().some((pack) => pack.id === "ref-pack"));
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("upgrade replaces an active pack over live work: drains, preserves durable state, restarts references", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const id = "upgr-demo", packData = join(t.options.dataDir, "pack-data", id);
    const original = holdPack(id), candidate = holdPack(id, "1.1.0");
    await store.packs.install(original);
    await store.packs.activate(id);
    const session = await store.create({ name: "Upgrade", cwd: t.work, model: faux });
    let target = await store.resolveAgent(session.id, "main") as ConversationTarget;
    await store.selectPackExtensions(target.row, target.c, id, ["upgr-demo.ext"]);
    const { taskId } = await store.startJob(target.row, target.h, target.c, { job: "upgr-demo-job" });
    await until(async () => (await target.h.inspect(ctx)).tasks.some(({ record }) => record.id === taskId), 5000, "hold job admission");
    assert.equal(await store.packHasLiveWork(id), true, "the running job is live work");

    const pending = store.packs.replace(candidate, sha256(original));
    await until(async () => store.packs.list().find((pack) => pack.id === id)?.lifecycle === "draining", 5000, "draining");
    // Live work settles while the upgrade waits; nothing is abandoned.
    await writeFile(join(packData, "release"), "go");
    const updated = await pending;
    assert.equal(updated.version, "1.1.0");
    assert.equal(updated.archiveSha256, sha256(candidate));
    await until(async () => store.packs.isActive(id), 5000, "reactivation after upgrade");
    target = await store.resolveAgent(session.id, "main");
    await until(async () => (await target.h.getTask(taskId as never, ctx))?.state.status === "terminal", 5000, "settled job outcome");
    // Durable pack data survived the replacement.
    assert.ok(await readFile(join(packData, "release")).then(() => true, () => false));
    assert.equal(store.packs.recoveryProblems().length, 0);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("a candidate that fails activation-level validation leaves the previous archive byte-identical", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const id = "rollback-core";
    const original = holdPack(id), bad = brokenPack(id, "1.1.0", "core");
    await store.packs.install(original);
    await store.packs.activate(id);
    await store.create({ name: "Rollback", cwd: t.work, model: faux });
    const baseline = sha256(original);
    await assert.rejects(() => store.packs.replace(bad, baseline), /Could not activate pack|randomUUID|SyntaxError|does not provide/i);
    const pack = store.packs.list().find((item) => item.id === id)!;
    assert.equal(pack.version, "1.0.0");
    assert.equal(pack.archiveSha256, baseline, "archive bytes unchanged");
    assert.equal(store.packs.isActive(id), true, "previous version still active");
    assert.equal((await readdir(join(t.options.dataDir, "packs"))).filter((name) => name.startsWith(".replacement")).length, 0, "no dangling journal");
    // The device is not worse: sessions and the pack work as before the failed upgrade.
    assert.ok((await store.create({ name: "After rollback", cwd: t.work, model: faux })).id);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("a candidate whose register fails after the swap rolls back and reloads the previous agent pack", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const id = "rollback-agent";
    const good = agentPack(id);
    const bad = agentPack(id, "1.1.0", "export function register() { throw new Error('candidate runtime failure'); }");
    await store.packs.install(good);
    assert.equal(store.packs.isActive(id), true);
    const pending = store.packs.replace(bad, sha256(good));
    await assert.rejects(() => pending, /candidate runtime failure/);
    const pack = store.packs.list().find((item) => item.id === id)!;
    assert.equal(pack.version, "1.0.0");
    assert.equal(pack.archiveSha256, sha256(good));
    assert.equal(store.packs.isActive(id), true, "the previous working archive is active again");
    assert.equal(pack.error, undefined, "a restored working pack is not flagged as failed");
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("upgrade drain semantics: live work that settles proceeds; work that never settles fails with a bounded conflict", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const id = "drain-fake";
    const v1 = createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest(id)))]]));
    const v2 = createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest(id, "1.1.0")))]]));
    const v3 = createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest(id, "1.2.0")))]]));
    await store.packs.install(v1);
    const registry = new PackRegistry(join(t.options.dataDir, "packs"), t.options.dataDir, store, 300);
    await registry.open();
    let live = 0;
    registry["store"].packHasLiveWork = async () => --live >= 0;

    // Settle path: two live observations, then clear.
    live = 2;
    const settled = await registry.replace(v2, sha256(v1));
    assert.equal(settled.version, "1.1.0");

    // Timeout path: live work never settles; the conflict leaves the installed version untouched.
    live = Number.POSITIVE_INFINITY;
    await assert.rejects(() => registry.replace(v3, sha256(v2)), (error) =>
      error instanceof ApiFault && error.code === "conflict" && /did not settle within 300ms/.test(error.message));
    assert.equal(registry.list().find((pack) => pack.id === id)?.version, "1.1.0");
    delete (store as { packHasLiveWork?: unknown }).packHasLiveWork;
    await registry.close();
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("explicit bundle refresh upgrades differing installed bytes and refuses downgrades", async () => {
  const t = await tempStore();
  const bundleDir = join(t.root, "bundle");
  await mkdir(join(bundleDir, "packs"), { recursive: true });
  const options = { ...t.options, packBundleDir: bundleDir };
  const write = async (version: string) => {
    const archive = createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest("bundled-up", version)))]]));
    await writeFile(join(bundleDir, "bundled-up.zip"), archive);
  };
  try {
    await write("1.0.0");
    await writeFile(join(bundleDir, "packs", "bundle.json"), JSON.stringify({ version: 1, packs: [{ id: "bundled-up", archive: "bundled-up.zip" }] }));
    let store = await Store.open(options);
    try {
      // Boot-time provisioning installs the bundle inactive.
      assert.equal(store.packs.list().find((pack) => pack.id === "bundled-up")?.version, "1.0.0");
      const result = await installStoreBundle(store);
      assert.deepEqual(result!.installed, []);
      assert.deepEqual(result!.present, ["bundled-up"]);
      await store.packs.activate("bundled-up");
    } finally { await store.close(); }

    // Same bytes: present, untouched.
    await write("1.0.0");
    store = await Store.open(options);
    try {
      const same = await installStoreBundle(store);
      assert.deepEqual(same!.present, ["bundled-up"]);
      assert.equal(same!.upgraded.length, 0);
    } finally { await store.close(); }

    // Refresh with newer bytes: the installed archive is replaced even though the pack was activated.
    await write("1.1.0");
    store = await Store.open(options);
    try {
      const refreshed = await installStoreBundle(store, true);
      assert.deepEqual(refreshed!.upgraded, ["bundled-up"]);
      const pack = store.packs.list().find((item) => item.id === "bundled-up")!;
      assert.equal(pack.version, "1.1.0");
      assert.equal(pack.archiveSha256, sha256(await readFile(join(bundleDir, "bundled-up.zip"))));
      assert.equal(store.packs.isActive("bundled-up"), true, "a previously active pack resumes on the new version");
      // Downgrades are refused.
      await write("0.9.0");
      await assert.rejects(() => installStoreBundle(store, true), /older than the installed/);
    } finally { await store.close(); }

    // Without an explicit refresh, newer bundle bytes never silently replace installed packs.
    await write("1.2.0");
    store = await Store.open(options);
    try {
      const untouched = await installStoreBundle(store);
      assert.deepEqual(untouched!.present, ["bundled-up"]);
      assert.equal(store.packs.list().find((pack) => pack.id === "bundled-up")?.version, "1.1.0");
    } finally { await store.close(); }
  } finally {
    await rm(t.root, { recursive: true, force: true });
  }
});
