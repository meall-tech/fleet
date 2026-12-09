import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineTask, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import type { JobDef } from "../src/jobs.js";
import { JOB_RUNS_FULL_RUNS, JOB_RUNS_RETENTION, JobRuns, startJobRun } from "../src/node/job-runtime.js";

const Work = defineTask<{}, { phase: "done" }, {}>({
  name: "sdk.job-runtime-test", version: 1, initial: () => ({ phase: "done" }),
  phases: { done: async (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: {} } }), context) },
  abort: async (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});
const definition: JobDef = {
  id: "sdk-test", version: 1, title: "SDK admission", summary: "Atomic task and UI record", phases: [{ id: "done", label: "Done", summary: "Done" }], inputs: [], approval: false, resultPath: "sdk-test", seconds: 1,
};

test("public job helper binds explicit session-transaction targets and preserves ownership", async () => {
  const registry = createRegistry();
  registry.install({ name: "sdk-job-runtime", tasks: [Work] });
  const harness = await Harness.open(new MemoryStorage(), { models: createModels(), registry }, ctx);
  try {
    const root = await harness.root(ctx);
    const target = await harness.createConversation({ ownership: { kind: "ownerless" } }, ctx);
    const first = await harness.commit((tx) => startJobRun(tx, { definition, task: Work, conversationId: target.id, values: { flag: true }, startedBy: "you", now: 100 }), ctx);
    const task = await harness.getTask(first, ctx);
    assert.equal(task?.conversationId, target.id);
    assert.equal(task?.kind, Work.definition.name);
    assert.equal(task?.background, true);
    assert.equal(task?.owner, undefined);
    assert.deepEqual(task?.input, { job: definition.id, input: { flag: true } });
    assert.equal(await harness.snapshot(JobRuns, root.id, ctx), undefined);
    const parent = await target.commit((tx) => tx.createTask(Work, {}, { ownership: { kind: "conversation" } }), ctx);
    const second = await harness.commit((tx) => startJobRun(tx, { definition, task: Work, conversationId: target.id, values: {}, input: { custom: 1 }, startedBy: "agent", owner: parent, toolCallId: "call-1", now: 200 }), ctx);
    const child = await harness.getTask(second, ctx);
    assert.equal(child?.owner, parent);
    assert.equal(child?.background, false);
    assert.deepEqual(child?.input, { custom: 1 });
    const doc = await harness.snapshot(JobRuns, target.id, ctx);
    assert.equal(doc?.counts[definition.id], 2);
    assert.equal(doc?.items[String(first)]?.run, 1);
    assert.equal(doc?.items[String(second)]?.run, 2);
    assert.equal(doc?.items[String(second)]?.toolCallId, "call-1");
    assert.equal(doc?.items[String(second)]?.background, false);
    assert.equal(JobRuns.definition.kind, "demo.job-runs");
    assert.equal(JobRuns.definition.version, 1);
    await assert.rejects(() => harness.commit((tx) => startJobRun(tx, { definition: { ...definition, phases: [] }, task: Work, conversationId: target.id, values: {}, startedBy: "you", now: 300 }), ctx), /has no phases/);
    assert.equal((await harness.snapshot(JobRuns, target.id, ctx))?.counts[definition.id], 2);
  } finally { await harness.close(ctx); }
});

// ------------------------------------------------------------------ #117 retention

const RetentionDefinition: JobDef = {
  id: "sdk-retention", version: 1, title: "Retention", summary: "Run catalog retention",
  phases: [{ id: "done", label: "Done", summary: "Done" }], inputs: [], approval: false, resultPath: "sdk-retention", seconds: 1,
};

async function retentionHarness() {
  const registry = createRegistry();
  registry.install({ name: "sdk-job-runtime-retention", tasks: [Work] });
  return Harness.open(new MemoryStorage(), { models: createModels(), registry }, ctx);
}

test("#117: terminal runs beyond the full-run window become bounded tombstones that keep ownership", async () => {
  const harness = await retentionHarness();
  try {
    const target = await harness.createConversation({ ownership: { kind: "ownerless" } }, ctx);
    const finish = (id: number, at: number) =>
      harness.commit(async (tx) => {
        const doc = await tx.doc(JobRuns, target.id);
        const run = doc.items[String(id)];
        run.status = "completed";
        run.endedAt = at;
        run.updatedAt = at;
        run.childConversationId = id + 1000;
      }, ctx);
    const ids: number[] = [];
    for (let i = 0; i < 35; i++) {
      ids.push(
        await harness.commit((tx) => startJobRun(tx, { definition: RetentionDefinition, task: Work, conversationId: target.id, values: { i }, startedBy: "agent", ...(i < 5 ? { toolCallId: `call-${i}` } : {}), now: i + 1 }), ctx),
      );
      await finish(ids[i], 100 + i);
    }
    const doc = await harness.snapshot(JobRuns, target.id, ctx);
    const terminal = Object.values(doc!.items).filter((r) => r.status === "completed");
    assert.equal(terminal.length, 35, "nothing is deleted inside the retention window");
    const tombstones = terminal.filter((r) => r.tombstone);
    assert.deepEqual(tombstones.map((r) => r.id), ids.slice(0, 5), "the oldest terminal runs become tombstones");
    for (const t of tombstones) {
      assert.equal(t.job, RetentionDefinition.id);
      assert.equal(t.title, RetentionDefinition.title);
      assert.equal(t.status, "completed");
      assert.ok(t.startedAt > 0);
      assert.equal(t.endedAt, 100 + ids.indexOf(t.id));
      assert.equal(t.childConversationId, t.id + 1000, "sidebar ownership survives pruning");
      assert.equal(t.toolCallId, undefined, "a pruned run drops the transcript anchor so no degraded card renders");
      assert.equal(Object.keys(t.input).length, 0);
      assert.deepEqual(t.phases, []);
    }
    for (const id of ids.slice(5)) {
      const run = doc!.items[String(id)];
      assert.ok(!run.tombstone, `run ${id} keeps the full record`);
      assert.equal(run.phases.length, 1);
      assert.equal(Object.keys(run.input).length, 1);
      assert.equal(run.status, "completed");
    }
  } finally { await harness.close(ctx); }
});

test("#117: retention keeps demo.job-runs bounded; non-terminal runs are never pruned", async () => {
  const harness = await retentionHarness();
  try {
    const target = await harness.createConversation({ ownership: { kind: "ownerless" } }, ctx);
    const finish = (id: number, at: number) =>
      harness.commit(async (tx) => {
        const doc = await tx.doc(JobRuns, target.id);
        const run = doc.items[String(id)];
        run.status = "completed";
        run.endedAt = at;
        run.updatedAt = at;
      }, ctx);
    const start = () => harness.commit((tx) => startJobRun(tx, { definition: RetentionDefinition, task: Work, conversationId: target.id, values: {}, startedBy: "agent", now: 1 }), ctx);
    // One run stays running: it must survive every retention pass untouched.
    const live = await start();
    const ids: number[] = [];
    for (let i = 0; i < 130; i++) {
      const id = await start();
      ids.push(id);
      await finish(id, i + 2);
    }
    const doc = await harness.snapshot(JobRuns, target.id, ctx);
    const items = Object.values(doc!.items);
    assert.ok(items.length <= JOB_RUNS_RETENTION, `the document stays bounded (${items.length} records)`);
    assert.equal(doc!.counts[RetentionDefinition.id], 131, "the run counter is never rewound");
    const terminal = items.filter((r) => r.status === "completed");
    assert.equal(terminal.length, JOB_RUNS_RETENTION - 1, "the still-running run occupies one retention slot; every terminal run beyond it is kept or tombstoned");
    assert.deepEqual(terminal.map((r) => r.id as number).sort((a, b) => a - b), ids.slice(-(JOB_RUNS_RETENTION - 1)), "the oldest terminal runs are deleted beyond the cap");
    const full = items.filter((r) => !r.tombstone);
    assert.equal(full.filter((r) => r.status === "completed").length, JOB_RUNS_FULL_RUNS, "exactly the full-run window keeps complete terminal records");
    assert.ok(full.some((r) => r.id === live), "the non-terminal run is one of the complete records");
    assert.equal(doc!.items[String(live)]?.status, "running", "non-terminal runs are never pruned or reduced");
    assert.equal(doc!.items[String(live)]?.tombstone, undefined);
  } finally { await harness.close(ctx); }
});

test("#117: tombstones are idempotent and the retention constants are the documented contract", async () => {
  const harness = await retentionHarness();
  try {
    const target = await harness.createConversation({ ownership: { kind: "ownerless" } }, ctx);
    const finish = (id: number, at: number) =>
      harness.commit(async (tx) => {
        const doc = await tx.doc(JobRuns, target.id);
        const run = doc.items[String(id)];
        run.status = "completed";
        run.endedAt = at;
        run.updatedAt = at;
      }, ctx);
    const start = () => harness.commit((tx) => startJobRun(tx, { definition: RetentionDefinition, task: Work, conversationId: target.id, values: {}, startedBy: "you", now: 1 }), ctx);
    const early: number[] = [];
    for (let i = 0; i < 32; i++) {
      const id = await start();
      early.push(id);
      await finish(id, i + 2);
    }
    const doc1 = await harness.snapshot(JobRuns, target.id, ctx);
    const tomb1 = doc1!.items[String(early[0])];
    assert.ok(tomb1.tombstone);
    // A later startJobRun must not rebuild or resurrect tombstones, and must keep exactly
    // JOB_RUNS_FULL_RUNS complete records while the window slides.
    const id = await start();
    await finish(id, 999);
    const doc2 = await harness.snapshot(JobRuns, target.id, ctx);
    const tomb2 = doc2!.items[String(early[0])];
    assert.equal(tomb2.tombstone, true);
    assert.deepEqual(tomb2.phases, []);
    const terminal = Object.values(doc2!.items).filter((r) => r.status === "completed");
    assert.equal(terminal.filter((r) => !r.tombstone).length, JOB_RUNS_FULL_RUNS);
    assert.equal(JOB_RUNS_FULL_RUNS, 30);
    assert.ok(JOB_RUNS_RETENTION > JOB_RUNS_FULL_RUNS);
  } finally { await harness.close(ctx); }
});
