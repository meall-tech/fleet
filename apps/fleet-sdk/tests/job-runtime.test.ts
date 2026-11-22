import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineTask, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import type { JobDef } from "../src/jobs.js";
import { JobRuns, startJobRun } from "../src/node/job-runtime.js";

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
