import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Conversation, JsonObject, TaskId } from "@earendil-works/pi-durable";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { JobDef } from "../../fleet-sdk/src/jobs.js";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import type { WireToolResultMessage } from "../../fleet-sdk/src/api.js";
import { messageText } from "../../fleet-sdk/src/transcript.js";
import { createPackArchive } from "../src/pack-validation.js";
import { installFaux } from "../src/faux.js";
import { faux, tempStore, until } from "./helpers.js";

function workerPack() {
  const definition: JobDef = {
    id: "issue-continuity", version: 1, title: "Issue investigation", summary: "Investigate and retain worker results",
    phases: [{ id: "investigate", label: "Investigate", summary: "Read evidence with a worker" }],
    inputs: [{ name: "issue", type: "integer", description: "Issue number", default: 42, min: 1 }], approval: false, resultPath: "issue", seconds: 1,
  };
  const manifest: FleetPackManifest = {
    schemaVersion: 1, id: "issue-continuity", version: "1.0.0", title: "Issue continuity", description: "Real worker fixture",
    activation: "core", installed: true, compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.6.0" },
    runtime: { backendEntry: "backend/index.mjs" }, components: { extensions: [], tools: [], jobs: [{ ...definition, description: definition.summary }], ui: [], triggers: [] },
  };
  const code = `
import {defineTask} from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
import {JobRuns,startJobRun} from ${JSON.stringify(new URL("../../fleet-sdk/src/node/job-runtime.ts", import.meta.url).href)};
import {startSubagent,waitForSubagent} from ${JSON.stringify(new URL("../../fleet-sdk/src/node/agent-runtime.ts", import.meta.url).href)};
export async function register(){
 const definition=${JSON.stringify(definition)};
 const task=defineTask({name:'pack.issue-continuity',version:1,initial:()=>({phase:'investigate'}),phases:{investigate:async(task,runtime,ctx)=>{
  const child=await startSubagent(runtime,{key:'investigation',prompt:'Investigate GitHub issue #'+task.input.input.issue},ctx);
  await runtime.commit(async tx=>{(await tx.doc(JobRuns,task.conversationId)).items[String(task.id)].childConversationId=child.conversationId;},ctx);
  const answer=await waitForSubagent(runtime,child,ctx);
  await runtime.commit(async tx=>{const run=(await tx.doc(JobRuns,task.conversationId)).items[String(task.id)];run.status='completed';run.result=answer.text;return{status:'terminal',outcome:{status:'completed',result:{answer:answer.text}}};},ctx);
 }}});
 return {session:async()=>({tasks:[task],jobs:[{definition,task,start:(tx,input)=>startJobRun(tx,{...input,definition,task})}]}),quiesce:async()=>{},dispose:async()=>{}};
}`;
  return createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest))], ["backend/index.mjs", Buffer.from(code)]]));
}

test("parent discovers operator-started job, reads worker history/artifacts and retains results across restart", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    await writeFile(join(t.work, "evidence.txt"), "a".repeat(9000) + "TAIL-DIAGNOSIS");
    const session = await store.create({ name: "Continuity", cwd: t.work, model: faux });
    await store.packs.install(workerPack());
    await store.packs.activate("issue-continuity");
    let main = await store.resolveAgent(session.id, "main");
    installFaux(store.models).setResponses([
      fauxAssistantMessage(fauxToolCall("read", { path: "evidence.txt" }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Issue #42 findings: a confirmed path mismatch; add a regression test."),
    ]);
    const job = await store.startJob(main.row, main.h, main.c, { job: "issue-continuity" });
    await main.h.waitForTask(job.taskId as TaskId, ctx);
    await until(async () => (await store.activeEntries(main.c)).some(e => e.kind === "fleet.job-result"), 5000, "parent completion context");
    const notices = (await store.activeEntries(main.c)).filter(e => e.kind === "fleet.job-result");
    assert.equal(notices.length, 1);
    assert.match(JSON.stringify(notices[0].model), /Issue #42 findings/);
    assert.equal((await store.agents(main.row)).some(a => a.busy), false, "publication must not start inference");

    let request = 0;
    async function invoke(tool: string, args: JsonObject, conversation: Conversation = main.c) {
      const before = Math.max(0, ...(await store.entries(conversation, undefined, 500)).items.map(e => e.id));
      installFaux(store.models).setResponses([
        fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: "toolUse" }),
        fauxAssistantMessage("Inspected the persisted evidence."),
      ]);
      const submission = await store.send(conversation, { content: "Inspect the evidence", requestId: `inspect-${++request}` });
      assert.equal((await store.settled(main.h, submission.id as number, 15000)).status, "done");
      const messages = (await store.entries(conversation, undefined, 500)).items.filter(e => e.id > before).flatMap(e => e.model ?? []);
      const result = messages.find((m): m is WireToolResultMessage => m.role === "toolResult" && "toolName" in m && m.toolName === tool);
      assert.ok(result);
      const text = messageText(result);
      return { isError: result.isError, text, value: result.isError ? undefined : JSON.parse(text) };
    }
    const checked = await invoke("check_durable_job", { task_id: job.taskId });
    assert.equal(checked.isError, false);
    assert.equal(checked.value.input.issue, 42);
    assert.match(checked.value.result, /confirmed path mismatch/);
    const childId = checked.value.childConversationId;
    assert.ok(childId);
    const first = await invoke("list_agents", { limit: 1 });
    assert.equal(first.value.sessionId, session.id);
    assert.ok(first.value.next_cursor);
    const second = await invoke("list_agents", { limit: 1, cursor: first.value.next_cursor });
    const agents = [...first.value.agents, ...second.value.agents];
    assert.deepEqual(new Set(agents.map(a => a.id)), new Set([1, childId]));
    assert.equal(agents.find(a => a.id === childId).ownerTaskId, job.taskId);
    const worker = await invoke("search_history", { agent_id: childId, kind: "assistant", query: "confirmed path" });
    assert.equal(worker.value.agentId, childId);
    assert.match(worker.value.results[0].text, /Issue #42 findings/);
    const read = await invoke("search_history", { agent_id: childId, tool: "read", kind: "tool_result" });
    const entry = read.value.results[0].entry;
    let offset = 0, body = "";
    for (;;) {
      const page = await invoke("search_history", { agent_id: childId, entry, text_offset: offset });
      const part = page.value.results[0];
      body += part.text;
      if (part.next_text_offset === null) break;
      offset = part.next_text_offset;
    }
    assert.match(body, /TAIL-DIAGNOSIS/);
    const child = await store.resolveAgent(session.id, String(childId));
    const artifact = await store.publishArtifact({ sessionId: session.id, agentId: String(childId), path: "evidence.txt", receiptKey: "worker-evidence" }, ctx);
    const attachment = await invoke("search_history", { agent_id: childId, query: "fleet-artifact" });
    assert.match(attachment.value.results[0].text, new RegExp(`fleet-artifact:${artifact.id}`));
    const published = await invoke("read_artifact", { agent_id: childId, uri: `fleet-artifact:${artifact.id}`, maxBytes: 65536 });
    assert.equal(published.isError, false);
    assert.match(JSON.stringify(published.value), /TAIL-DIAGNOSIS/);
    const missing = await invoke("search_history", { agent_id: 999999 });
    assert.equal(missing.isError, true);
    assert.match(missing.text, /No agent 999999 in this session/);
    await store.configure(main.row, main.c, { readOnly: true });
    assert.equal((await invoke("list_agents", {})).isError, false);
    assert.equal((await invoke("search_history", { agent_id: childId, query: "Issue #42" })).isError, false);
    assert.equal((await store.agentDetail(child.row, child.c)).config.readOnly, false, "inspection never changes the worker policy");
    await store.close();
    store = await t.open();
    main = await store.resolveAgent(session.id, "main");
    assert.equal((await store.activeEntries(main.c)).filter(e => e.kind === "fleet.job-result").length, 1);
    const restored = await invoke("check_durable_job", { task_id: job.taskId });
    assert.equal(restored.value.childConversationId, childId);
    assert.match(restored.value.result, /confirmed path mismatch/);
  } finally { await store.close(); await t.cleanup(); }
});
