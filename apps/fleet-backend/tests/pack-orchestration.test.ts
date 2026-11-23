import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import type { ConversationId, TaskId } from "@earendil-works/pi-durable";
import { installFaux } from "../src/faux.js";
import { buildPack } from "../scripts/build-pack.js";
import { JobRuns } from "../../fleet-sdk/src/node/job-runtime.js";
import { faux, tempStore } from "./helpers.js";

type ProofResult = { childId: number; sessionId: string; text: string };

test("a self-contained reviewed pack runs a visible worker and starts an independent Fleet session", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const source = join(t.root, "orchestration-source");
    await mkdir(join(source, "backend"), { recursive: true });
    const definition = { id: "orchestration-proof", version: 1, title: "Orchestration proof", summary: "Investigate with an owned worker and open an independent session", phases: [{ id: "investigate", label: "Investigate", summary: "Run a real child conversation" }], inputs: [], approval: false, resultPath: "proof", seconds: 1 };
    await writeFile(join(source, "fleet-pack.json"), JSON.stringify({
      schemaVersion: 1, id: "orchestration-proof", version: "1.0.0", title: "Orchestration proof", description: definition.summary, activation: "core",
      compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.6.0" },
      access: [], runtime: { backendEntry: "backend/index.mjs" },
      components: { extensions: [], tools: [], jobs: [{ ...definition, description: definition.summary }], ui: [], triggers: [] },
    }));
    await writeFile(join(source, "backend/index.ts"), `
import { defineTask } from '@earendil-works/pi-durable';
import { startSubagent, waitForSubagent } from ${JSON.stringify(new URL("../../fleet-sdk/src/node/agent-runtime.ts", import.meta.url).pathname)};
import { JobRuns, startJobRun } from ${JSON.stringify(new URL("../../fleet-sdk/src/node/job-runtime.ts", import.meta.url).pathname)};
export async function register(host) {
  return {
    async session(session) {
      const definition = ${JSON.stringify(definition)};
      const Work = defineTask({ name: 'pack.orchestration-proof.investigate', version: 1,
        initial: () => ({phase:'investigate'}),
        phases: { investigate: async (task, runtime, context) => {
          const worker = await startSubagent(runtime, {key:'investigation',prompt:'Inspect the fixture workspace.'}, context);
          await runtime.commit(async tx => {
            (await tx.doc(JobRuns, task.conversationId)).items[String(task.id)].childConversationId = worker.conversationId;
          }, context);
          const result = await waitForSubagent(runtime, worker, context);
          if (result.status !== 'done') throw Error('Investigation did not finish: '+result.reason);
          const parent = await runtime.agent(context);
          const started = await host.sessions.start({key:'investigation:'+session.id+':'+task.id,name:'Independent investigation',cwd:parent.cwd??session.cwd,model:parent.model}, context);
          await runtime.commit(async tx => {
            const run = (await tx.doc(JobRuns, task.conversationId)).items[String(task.id)];
            run.status='completed';run.phases[0].status='done';run.result=result.text;run.endedAt=run.updatedAt=runtime.now();
            return {status:'terminal',outcome:{status:'completed',result:{childId:worker.conversationId,sessionId:started.session.id,text:result.text}}};
          }, context);
        }},
        abort: async (_task, runtime, context) => runtime.commit(() => ({status:'terminal',outcome:{status:'aborted'}}), context)
      });
      return { tasks:[Work],jobs:[{definition,task:Work,start:(tx,input)=>startJobRun(tx,{...input,definition,task:Work})}] };
    },
    async quiesce() {}, async dispose() {}
  };
}
`);
    const zip = join(t.root, "orchestration.zip");
    await buildPack(source, zip);
    await rm(source, { recursive: true });
    const session = await store.create({ name: "Requester", cwd: t.work, model: faux });
    await store.packs.install(await readFile(zip));
    await store.packs.activate("orchestration-proof");
    const target = await store.resolveAgent(session.id, "main");
    installFaux(store.models).setResponses([fauxAssistantMessage("Investigation complete: fixture is healthy.")]);
    const started = await store.startJob(target.row, target.h, target.c, { job: definition.id, input: {} });
    const settled = await target.h.waitForTask(started.taskId as TaskId<ProofResult>, ctx);
    const outcome = settled.state.outcome;
    assert.equal(outcome.status, "completed", JSON.stringify(outcome));
    if (outcome.status !== "completed") throw new Error("Expected completed proof");
    const result = outcome.result;
    assert.equal(result.text, "Investigation complete: fixture is healthy.");
    const child = await target.h.conversation(result.childId as ConversationId, ctx);
    assert.ok(child);
    assert.equal((await store.agentSummary(target.row, child)).kind, "subagent");
    const runs = await target.h.snapshot(JobRuns, target.c.id, ctx);
    assert.equal(runs?.items[String(started.taskId)].childConversationId, result.childId);
    assert.equal(runs?.items[String(started.taskId)].status, "completed");
    const independent = await store.resolveAgent(result.sessionId, "main");
    assert.equal(independent.row.cwd, t.work);
    assert.ok((await independent.c.agent(ctx)).tools.some(tool => tool.name === "start_session"));
    await store.close();
    store = await t.open();
    assert.equal(store.list().length, 2, "recovery does not create replacement sessions");
    const restored = await store.resolveAgent(session.id, String(result.childId));
    assert.ok((await restored.c.context(ctx)).entries.some(entry => entry.model?.some(message => message.role === "assistant")));
  } finally {
    await store.close();
    await t.cleanup();
  }
});
