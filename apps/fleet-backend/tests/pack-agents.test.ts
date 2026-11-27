import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { awaitWithContext, BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { createRegistry, defineExtension, defineTask, defineTool, Harness, MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { installFaux } from "../src/faux.js";
import { SubagentTitle, startSubagent, waitForSubagent, type SubagentHandle, type SubagentResult } from "../../fleet-sdk/src/node/agent-runtime.js";
import { tempStore } from "./helpers.js";

type Checkpoint = { phase: "start" } | { phase: "wait"; handles: SubagentHandle[]; replayMatched: boolean; mismatchRejected: boolean };
type Outcome = { handles: SubagentHandle[]; results: SubagentResult[]; replayMatched: boolean; mismatchRejected: boolean };
type AbortCheckpoint = { phase: "start" } | { phase: "wait"; handle: SubagentHandle };

let markOrchestrateParked: (() => void) | undefined;
let markAbortParentParked: (() => void) | undefined;
let markBlockEntered: (() => void) | undefined;
let blockedToolGate: Promise<void> = Promise.withResolvers<void>().promise;

const BlockTool = defineTool({
  name: "block_for_abort",
  description: "Wait until this tool invocation is cancelled.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  replay: "safe",
  execute: async (_args, _api, context) => {
    markBlockEntered?.();
    await awaitWithContext(blockedToolGate, context);
    return { output: [{ type: "text", text: "released" }] };
  },
});

const DelegationTool = defineTool({
  name: "subagent",
  description: "Test-only delegation capability.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  replay: "safe",
  execute: async () => ({ output: [{ type: "text", text: "unused" }] }),
});

const TestExtension = defineExtension({ name: "pack-agent-test", tools: [BlockTool, DelegationTool] });

const Orchestrate = defineTask<{ prompt: string }, Checkpoint, Outcome>({
  name: "fleet.test.pack-agents",
  version: 1,
  initial: () => ({ phase: "start" }),
  phases: {
    start: async (_task, runtime, context) => {
      const first = await startSubagent(runtime, { key: "review", prompt: "review this", title: "Reviewer" }, context);
      const replay = await startSubagent(runtime, { key: "review", prompt: "review this", title: "Reviewer" }, context);
      const other = await startSubagent(runtime, { key: "second", prompt: "second task" }, context);
      const unavailable = await startSubagent(runtime, { key: "unavailable", prompt: "cannot answer", agent: { model: { provider: "not-installed", modelId: "missing" } } }, context);
      let mismatchRejected = false;
      try { await startSubagent(runtime, { key: "review", prompt: "different input" }, context); }
      catch (error) { mismatchRejected = /different prompt or configuration/.test(String(error)); }
      await runtime.commit(() => ({ status: "sleeping", until: runtime.now() + 60_000, checkpoint: {
        phase: "wait", handles: [first, other, unavailable], replayMatched: first.conversationId === replay.conversationId && first.submissionId === replay.submissionId, mismatchRejected,
      } }), context);
      markOrchestrateParked?.();
    },
    wait: async (task, runtime, context) => {
      const results: SubagentResult[] = [];
      for (const handle of task.state.checkpoint.handles) results.push(await waitForSubagent(runtime, handle, context));
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: {
        handles: task.state.checkpoint.handles, results,
        replayMatched: task.state.checkpoint.replayMatched, mismatchRejected: task.state.checkpoint.mismatchRejected,
      } } }), context);
    },
  },
  abort: async (_task, runtime, context) => {
    await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
  },
});

const AbortParent = defineTask<{}, AbortCheckpoint, {}>({
  name: "fleet.test.pack-agents-abort",
  version: 1,
  initial: () => ({ phase: "start" }),
  phases: {
    start: async (_task, runtime, context) => {
      const handle = await startSubagent(runtime, { key: "abort-child", prompt: "run blocked tool" }, context);
      await runtime.commit(() => ({ status: "sleeping", until: runtime.now() + 60_000, checkpoint: { phase: "wait", handle } }), context);
      markAbortParentParked?.();
    },
    wait: async (task, runtime, context) => {
      await waitForSubagent(runtime, task.state.checkpoint.handle, context);
      await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: {} } }), context);
    },
  },
  abort: async (_task, runtime, context) => {
    await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
  },
});

async function openHarness(storage: Storage, now: () => number, blockWithTool = false) {
  const registry = createRegistry();
  registry.install({ ...TestExtension, tasks: [Orchestrate, AbortParent] });
  const models = createModels();
  const faux = installFaux(models);
  if (blockWithTool) faux.setResponses([() => fauxAssistantMessage(fauxToolCall("block_for_abort", {}), { stopReason: "toolUse" })]);
  return Harness.open(storage, { models, registry, now }, ctx);
}

function rootAgent() {
  return { model: { provider: "faux", modelId: "echo" }, cwd: "/tmp/agent-runtime-test", extensions: [TestExtension], tools: [BlockTool, DelegationTool] } as const;
}

test("native subagent helpers replay named children and recover durable handles after harness restart", async () => {
  const t = await tempStore();
  const path = join(t.root, "native.sqlite");
  let clock = Date.now();
  const parked = Promise.withResolvers<void>();
  markOrchestrateParked = parked.resolve;
  let harness = await openHarness(await openNodeSqliteStorage(path), () => clock);
  try {
    const root = await harness.root(ctx, { agent: rootAgent() });
    const taskId = await root.commit((tx) => tx.createTask(Orchestrate, { prompt: "unused" }, { ownership: { kind: "conversation" } }), ctx);
    harness.resume();
    await parked.promise;
    assert.equal((await harness.getTask(taskId, ctx))?.state.status, "sleeping");
    await harness.close(ctx);
    clock += 120_000;
    harness = await openHarness(await openNodeSqliteStorage(path), () => clock);
    const settled = await harness.waitForTask(taskId, ctx);
    assert.equal(settled.state.status, "terminal");
    assert.equal(settled.state.outcome?.status, "completed");
    const outcome = settled.state.outcome?.result as Outcome;
    assert.equal(outcome.handles.length, 3);
    assert.notEqual(outcome.handles[0]!.conversationId, outcome.handles[1]!.conversationId);
    assert.equal(outcome.results[0]?.status, "done");
    assert.equal(outcome.results[0]?.text, "Echo: review this");
    assert.equal(outcome.results[1]?.text, "Echo: second task");
    assert.equal(outcome.results[2]?.status, "unanswered");
    assert.ok(outcome.results[2]?.reason);
    assert.ok(outcome.replayMatched);
    assert.ok(outcome.mismatchRejected);
    for (const handle of outcome.handles) {
      if (handle.key === "review") assert.equal((await harness.snapshot(SubagentTitle, handle.conversationId, ctx))?.title, "Reviewer");
      const owner = await harness.commit((tx) => tx.conversation(handle.conversationId), ctx);
      assert.equal(owner?.owner?.taskId, taskId);
      const child = await harness.conversation(handle.conversationId, ctx);
      assert.ok(child);
      const agent = await child.agent(ctx);
      if (handle.key !== "unavailable") assert.equal(agent.model?.provider, "faux");
      assert.equal(agent.cwd, "/tmp/agent-runtime-test");
      assert.deepEqual(agent.tools.map((tool) => tool.name), ["block_for_abort"]);
      assert.ok(!agent.callable.some((tool) => tool.name === "subagent"), "recursive delegation is filtered from callable tools");
    }
  } finally {
    markOrchestrateParked = undefined;
    await harness.close(ctx);
    await t.cleanup();
  }
});

test("aborting the owner task cancels its active subagent tool run", async () => {
  const storage = new MemoryStorage();
  const parked = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  blockedToolGate = Promise.withResolvers<void>().promise;
  markAbortParentParked = parked.resolve;
  markBlockEntered = entered.resolve;
  const harness = await openHarness(storage, Date.now, true);
  try {
    const root = await harness.root(ctx, { agent: rootAgent() });
    const taskId = await root.commit((tx) => tx.createTask(AbortParent, {}, { ownership: { kind: "conversation" } }), ctx);
    harness.resume();
    await Promise.all([parked.promise, entered.promise]);
    const parent = await harness.getTask(taskId, ctx);
    assert.equal(parent?.state.status, "sleeping");
    if (parent?.state.status !== "sleeping") throw new Error("Parent did not park");
    const checkpoint = parent.state.checkpoint as AbortCheckpoint;
    if (checkpoint.phase !== "wait") throw new Error("Parent did not save its worker");
    const { handle } = checkpoint;
    assert.equal(await harness.abortTask(taskId, ctx), "marked");
    const child = await harness.conversation(handle.conversationId, ctx);
    assert.ok(child);
    await child.waitForIdle(ctx);
    const submission = await harness.submission(handle.submissionId, ctx);
    assert.ok(submission);
    const settled = await submission.wait(ctx);
    assert.equal(settled.status, "unanswered");
    assert.equal(settled.reason, "aborted");
  } finally {
    markAbortParentParked = undefined;
    markBlockEntered = undefined;
    await harness.close(ctx);
  }
});
