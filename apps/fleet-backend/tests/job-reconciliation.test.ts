import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { TaskId, TaskOutcome } from "@earendil-works/pi-durable";
import type { JsonValue } from "@earendil-works/chord/json";
import { JOB_RUNS_DOC, type JobDef, type JobRun, type JobRunsDoc } from "../../fleet-sdk/src/jobs.js";
import { JobRuns } from "../../fleet-sdk/src/node/job-runtime.js";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import { reconcileJobRun } from "../src/job-reconciliation.js";
import { createPackArchive } from "../src/pack-validation.js";
import { faux, tempStore, until } from "./helpers.js";

const runRecord = (): JobRun => ({
  id: 202, job: "job-outcomes", version: 1, title: "Job outcomes", run: 1, input: {}, startedBy: "you", background: true,
  status: "running", phase: "scan", phases: [
    { id: "scan", label: "Scan", status: "pending", steps: [] },
    { id: "publish", label: "Publish", status: "pending", steps: [] },
  ], resumed: 0, startedAt: 100, updatedAt: 100,
});

test("terminal outcomes reconcile unreported phases and are idempotent", () => {
  const outcomes: TaskOutcome<JsonValue>[] = [
    { status: "faulted", error: { message: "The paths[0] argument must be of type string. Received undefined" } },
    { status: "failed", error: { message: "Read failed" } },
    { status: "aborted", reason: "Cancelled by operator" },
    { status: "orphaned", reason: "Definition unavailable" },
    { status: "completed", result: { ok: true } },
  ];
  for (const outcome of outcomes) {
    const run = runRecord();
    run.approval = "pending";
    run.phases[0].steps.push({ id: "read", kind: "command", label: "Read", status: "running", iteration: 0, at: 100 });
    assert.equal(reconcileJobRun(run, outcome, 200), true);
    assert.equal(run.status, outcome.status === "completed" ? "completed" : outcome.status === "aborted" ? "aborted" : "failed");
    assert.equal(run.phase, "scan");
    assert.deepEqual(run.phases.map((phase) => phase.status), [outcome.status === "completed" ? "done" : outcome.status === "aborted" ? "aborted" : "failed", "skipped"]);
    assert.equal(run.phases[0].steps[0].status, outcome.status === "completed" ? "done" : "error");
    assert.equal(run.approval, "cancelled");
    assert.equal(run.endedAt, 200);
    const settled = structuredClone(run);
    assert.equal(reconcileJobRun(run, outcome, 300), false);
    assert.deepEqual(run, settled);
  }
});

test("valid pack terminal details survive and contradictory success cannot hide an engine fault", () => {
  const run = runRecord();
  run.status = "declined";
  run.approval = "declined";
  run.error = "Operator declined production publication";
  run.result = "fleet-artifact:0123456789abcdef0123456789abcdef";
  run.phases[0].status = "failed";
  run.phases[0].summary = "Publication declined with a retained draft";
  run.phases[0].endedAt = 150;
  run.phases[1].status = "skipped";
  run.endedAt = run.updatedAt = 150;
  const before = structuredClone(run);
  // Domain decline is richer than either the engine's completed or explicit failed outcome.
  reconcileJobRun(run, { status: "completed", result: { approved: false } }, 200);
  assert.equal(run.status, "declined");
  assert.equal(run.error, before.error);
  assert.equal(run.result, before.result);
  assert.equal(run.phases[0].summary, before.phases[0].summary);
  assert.equal(run.endedAt, 150);
  assert.equal(reconcileJobRun(run, { status: "failed", error: { message: "Declined" } }, 250), false);

  run.status = "completed";
  run.error = "Stale detail";
  run.phases[0].status = "done";
  run.phases[1].status = "running";
  run.phases[1].steps.push({ id: "publish", kind: "tool", label: "Publish", status: "waiting", iteration: 0, at: 140 });
  reconcileJobRun(run, { status: "faulted", error: { message: "Uncaught publication error" } }, 300);
  assert.equal(run.status, "failed");
  assert.equal(run.phase, "publish");
  assert.equal(run.error, "Uncaught publication error");
  assert.deepEqual(run.phases.map((phase) => phase.status), ["done", "failed"]);
  assert.equal(run.phases[1].steps[0].status, "error");
  assert.equal(run.result, before.result);
});

function outcomePack() {
  const definition: JobDef = {
    id: "job-outcomes", version: 1, title: "Job outcomes", summary: "Exercise contributed task outcomes",
    phases: [{ id: "scan", label: "Scan", summary: "Scan workspace" }, { id: "publish", label: "Publish", summary: "Publish result" }],
    inputs: [{ name: "mode", type: "string", description: "throw or wait", default: "throw" }], approval: false, resultPath: "outcomes", seconds: 1,
  };
  const manifest: FleetPackManifest = {
    schemaVersion: 1, id: "job-outcomes", version: "1.0.0", title: "Job outcomes", description: "Task outcome regression fixture",
    activation: "core", installed: true, compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.3" },
    runtime: { backendEntry: "backend/index.mjs" },
    components: { extensions: [], tools: [], jobs: [{ ...definition, description: definition.summary }], ui: [], triggers: [] },
  };
  const code = `
import { defineTask } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
import { JobRuns, startJobRun } from ${JSON.stringify(new URL("../../fleet-sdk/src/node/job-runtime.ts", import.meta.url).href)};
import { resolve } from 'node:path';
export async function register() {
  const task = defineTask({name:'pack.job-outcomes',version:1,initial:()=>({phase:'scan'}),phases:{scan:async(task,runtime,ctx)=>{
    if (task.input.input.mode === 'throw') resolve(task.cwd);
    await runtime.commit(async tx => {
      const run=(await tx.doc(JobRuns,task.conversationId)).items[String(task.id)];
      run.status='waiting'; run.approval='pending'; run.phases[0].status='waiting';
      run.phases[0].steps.push({id:'wait',kind:'note',label:'Waiting',status:'waiting',iteration:0,at:runtime.now()});
    },ctx);
    await runtime.sleepUntil(runtime.now()+3600000,task.state.checkpoint,ctx);
  }},abort:async(task,runtime,ctx)=>runtime.commit(()=>({status:'terminal',outcome:{status:'aborted'}}),ctx)});
  const definition=${JSON.stringify(definition)};
  return {session:async()=>({tasks:[task],jobs:[{definition,task,start:(tx,input)=>startJobRun(tx,{...input,definition,task})}]}),quiesce:async()=>{},dispose:async()=>{}};
}
`;
  return { manifest, archive: createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest))], ["backend/index.mjs", Buffer.from(code)]])) };
}

test("real contributed uncaught errors and aborts settle cards, including stale history after restart", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Outcomes", cwd: t.work, model: faux });
    const fixture = outcomePack();
    await store.packs.install(fixture.archive);
    await store.packs.activate(fixture.manifest.id);
    let target = await store.resolveAgent(session.id, "main");
    const run = async (id: number) => (await target.h.snapshot(JobRuns, target.c.id, ctx))!.items[String(id)];
    const thrown = await store.startJob(target.row, target.h, target.c, { job: "job-outcomes" });
    const receipt = await target.h.waitForTask(thrown.taskId as TaskId, ctx);
    assert.equal(receipt.state.outcome.status, "faulted");
    await until(async () => (await run(thrown.taskId)).status === "failed", 5000, "uncaught failure card");
    const failed = (await store.agentDoc(target.h, target.c, JOB_RUNS_DOC) as JobRunsDoc).items[String(thrown.taskId)];
    await until(async () => (await store.activeEntries(target.c)).some((entry) => entry.kind === "fleet.job-result" && (entry.data as { taskId: number }).taskId === thrown.taskId), 5000, "model-visible failure notice");
    const notice = (await store.activeEntries(target.c)).find((entry) => entry.kind === "fleet.job-result" && (entry.data as { taskId: number }).taskId === thrown.taskId)!;
    assert.match(JSON.stringify(notice.model), /paths.*undefined/);
    assert.equal((await store.agents(target.row))[0].busy, false, "a completion notice does not start inference");
    assert.match(failed.error!, /paths\[0\].*undefined/);
    assert.equal(failed.phase, "scan");
    assert.deepEqual(failed.phases.map((phase) => phase.status), ["failed", "skipped"]);
    assert.ok(failed.endedAt);

    const waiting = await store.startJob(target.row, target.h, target.c, { job: "job-outcomes", input: { mode: "wait" } });
    await until(async () => (await run(waiting.taskId)).status === "waiting", 5000, "waiting job");
    await store.abortTask(target.h, waiting.taskId);
    await target.h.waitForTask(waiting.taskId as TaskId, ctx);
    await until(async () => (await run(waiting.taskId)).status === "aborted", 5000, "aborted job card");
    const aborted = await run(waiting.taskId);
    assert.deepEqual(aborted.phases.map((phase) => phase.status), ["aborted", "skipped"]);
    assert.equal(aborted.phases[0].steps[0].status, "error");
    assert.equal(aborted.approval, "cancelled");

    // Disconnect the new observer to create the exact old-core persisted inconsistency, without replaying it.
    store.opened.get(session.id)!.unsubscribe();
    const historic = await store.startJob(target.row, target.h, target.c, { job: "job-outcomes" });
    await target.h.waitForTask(historic.taskId as TaskId, ctx);
    assert.equal((await run(historic.taskId)).status, "running");
    const secondHistoric = await store.startJob(target.row, target.h, target.c, { job: "job-outcomes" });
    await target.h.waitForTask(secondHistoric.taskId as TaskId, ctx);
    const otherAgent = await store.createAgent(target.row, { name: "Other worker" });
    const other = await store.resolveAgent(session.id, String(otherAgent.id));
    const otherHistoric = await store.startJob(other.row, other.h, other.c, { job: "job-outcomes" });
    await other.h.waitForTask(otherHistoric.taskId as TaskId, ctx);
    await store.close();
    store = await t.open();
    target = await store.resolveAgent(session.id, "main");
    const repaired = await run(historic.taskId);
    assert.equal(repaired.status, "failed", "startup repairs terminal receipts before returning the session");
    assert.match(repaired.error!, /paths\[0\].*undefined/);
    assert.deepEqual(repaired.phases.map((phase) => phase.status), ["failed", "skipped"]);
    const notices = async () => (await store.activeEntries(target.c)).filter((entry) => entry.kind === "fleet.job-result" && (entry.data as { taskId: number }).taskId === historic.taskId);
    assert.equal((await notices()).length, 1, "startup backfills historical job context");
    assert.equal((await store.activeEntries(target.c)).filter((entry) => entry.kind === "fleet.job-result" && [historic.taskId, secondHistoric.taskId].includes((entry.data as { taskId: number }).taskId)).length, 2, "multiple historical jobs backfill in one native transaction");
    const restoredOther = await store.resolveAgent(session.id, String(otherAgent.id));
    assert.equal((await store.activeEntries(restoredOther.c)).filter((entry) => entry.kind === "fleet.job-result").length, 1, "multiple conversations backfill without reading tables after appendEntry");
    assert.equal((await target.h.getTask(historic.taskId as TaskId, ctx))?.state.status, "terminal");
    const settled = structuredClone(repaired);
    await store.close();
    store = await t.open();
    target = await store.resolveAgent(session.id, "main");
    assert.deepEqual(await run(historic.taskId), settled, "repeated startup does not rewrite settled history");
    assert.equal((await notices()).length, 1, "repeated startup cannot duplicate result notices");
  } finally { await store.close(); await t.cleanup(); }
});
