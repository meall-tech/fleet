import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { AgentDoc, AssistantEntry, defineDoc, defineTask, ToolTask, type TaskId } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import type { PackRuntime } from "../../fleet-sdk/src/node/pack-host.js";
import { JobRuns } from "../../fleet-sdk/src/node/job-runtime.js";
import { createPackArchive } from "../src/pack-validation.js";
import { PackDrain } from "../src/pack-contributions.js";
import { faux, installSafetyPack, tempStore, until } from "./helpers.js";

export function runtimeFixture(id: string, options: { service?: boolean; managed?: boolean; version?: string; definitionsGate?: boolean; legacyTool?: boolean; legacyDoc?: boolean; toolText?: string; failSession?: string } = {}) {
  const managedName = id === "fleet-proactive-ops" ? "proactive-ops-desk" : `${id}.managed`;
  const prefix = id.replaceAll("-", "_");
  const manifest: FleetPackManifest = {
    schemaVersion: 1, compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1.0.3" },
    id, version: options.version ?? "1.0.0", title: id, description: "Lifecycle fixture", activation: "core", installed: true,
    runtime: { backendEntry: "backend/index.mjs" },
    components: {
      extensions: ["a", "b"].map((suffix) => ({ id: `${id}.${suffix}`, title: suffix, description: suffix })),
      tools: [], jobs: [], ui: [], triggers: [],
    },
  };
  const executionResult = options.legacyTool
    ? "{content:[{type:'text',text:'legacy-ok'}]}"
    : `{output:[{type:'text',text:${JSON.stringify(options.toolText ?? "ok")}}]}`;
  const docCheckpoint = options.legacyDoc ? "" : ",checkpointWhen:()=>false";
  const code = `
import { defineDoc, defineTask } from ${JSON.stringify(import.meta.resolve("@earendil-works/pi-durable"))};
import { startJobRun, JobRuns } from ${JSON.stringify(new URL("../../fleet-sdk/src/node/job-runtime.ts", import.meta.url).href)};
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
export async function register(host, context) {
  const readyPath = join(host.dataDir, 'ready');
  const release = join(host.dataDir, 'release');
  await rm(readyPath, { force: true });
  const State = defineDoc({kind:${JSON.stringify(`${id}.state`)},version:1,scope:'conversation',history:'latest',fork:'initial',initial:()=>({count:0})${docCheckpoint}});
  const Internal = defineDoc({kind:${JSON.stringify(`${id}.internal`)},version:1,scope:'conversation',history:'latest',fork:'initial',initial:()=>({completed:0})${docCheckpoint}});
  const Hold = defineTask({name:${JSON.stringify(`${id}.hold`)},version:1,initial:()=>({phase:'wait'}),phases:{wait:async(task,runtime,ctx)=>{
    await readFile(readyPath);
    try { await readFile(release); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await runtime.sleepUntil(runtime.now()+25,task.state.checkpoint,ctx);
      return;
    }
    await runtime.commit(async(tx)=>{
      if (${options.legacyDoc === true}) (await tx.doc(Internal,task.conversationId)).completed++;
      const run=(await tx.doc(JobRuns,task.conversationId)).items[String(task.id)];
      if (run) {run.status='completed';run.phases[0].status='done';run.updatedAt=runtime.now();}
      return {status:'terminal',outcome:{status:'completed',result:{ok:true}}};
    },ctx);
  }},abort:async(task,runtime,ctx)=>runtime.commit(()=>({status:'terminal',outcome:{status:'aborted'}}),ctx)});
  const tool=(name)=>({name,description:name,parameters:{type:'object',properties:{},additionalProperties:false},replay:'safe',execute:async()=>(${executionResult})});
  const readTool=tool(${JSON.stringify(`${prefix}_read`)}), writeTool=tool(${JSON.stringify(`${prefix}_write`)});
  const a={name:${JSON.stringify(`${id}.a`)},tools:[readTool,writeTool],tasks:[Hold],sections:[{key:${JSON.stringify(`${prefix}_guidance`)},render:()=> 'Fixture instructions'}]};
  const b={name:${JSON.stringify(`${id}.b`)},tools:[readTool,writeTool,tool(${JSON.stringify(`${prefix}_extra`)})],tasks:[Hold]};
  const managed={name:${JSON.stringify(managedName)},tools:[tool(${JSON.stringify(`${prefix}_managed`)})]};
  const definition={id:${JSON.stringify(`${id}-job`)},version:1,title:'Pack hold',summary:'Wait for release',phases:[{id:'wait',label:'Wait',summary:'Wait'}],inputs:[],approval:false,resultPath:'fixture',seconds:1};
  let service;
  if (${options.service === true}) {
    service=await host.durable.open('worker',{cwd:host.dataDir,extensions:[],tasks:[Hold]},context);
    const root=await service.root(context);
    const Service=defineDoc({kind:${JSON.stringify(`${id}.service`)},version:1,scope:'session',initial:()=>({started:false}),checkpointWhen:()=>false});
    await root.commit(async(tx)=>{
      const state=await tx.doc(Service);
      if (!state.started) {await tx.createTask(Hold,{}, {ownership:{kind:'conversation'},background:true});state.started=true;}
    },context);
  }
  return {
    session:async(target)=>{
      if (${JSON.stringify(options.failSession ?? null)} === target.id) throw Error('refresh fixture failure');
      if (${options.definitionsGate === true}) await readFile(join(host.dataDir,'definitions-ready'));
      return {extensions:[{extension:a,selection:'optional',title:'A',description:'A'},{extension:b,selection:'optional',title:'B',description:'B'},...(${options.managed === true}?[{extension:managed,selection:'managed',title:'Managed',description:'Managed'}]:[])],tasks:[Hold,{...Hold}],readOnlyTools:[${JSON.stringify(`${prefix}_read`)}],documents:[{token:State,expose:'agent'}],jobs:[{definition,task:Hold,start:(tx,input)=>startJobRun(tx,{...input,definition,task:Hold})}]};
    },
    ready:async(session,ctx)=>{
      const root=await session.harness.root(ctx);
      await root.commit((tx)=>tx.doc(State,root.id),ctx);
      if (${options.managed === true}) await session.ensureAgent({key:'ops-desk',name:'Managed desk',agent:{model:host.models.resolve(),extensions:[managed]},policy:{derivedAgent:'detach',lockCwd:true,requiredExtensions:[managed.name]}},ctx);
      await writeFile(readyPath,'ready');
    },
    quiesce:async()=>{await appendFile(join(host.dataDir,'lifecycle'),'quiesce\\n');},
    dispose:async(ctx)=>{
      if (service) {let open=true;try {await service.inspect(ctx);}catch {open=false;}if(open)throw Error('service disposed after pack resources');}
      await appendFile(join(host.dataDir,'lifecycle'),'dispose\\n');
    },
  };
}
`;
  return { manifest, code, archive: createPackArchive(new Map([["fleet-pack.json", Buffer.from(JSON.stringify(manifest))], ["backend/index.mjs", Buffer.from(code)]])) };
}

test("dynamic contributions preserve exact selections, managed identities and read-only policy", async () => {
  const t = await tempStore();
  let store = await t.open();
    await installSafetyPack(store);
  const fixture = runtimeFixture("runtime-proof", { managed: true, legacyDoc: true });
  try {
    const session = await store.create({ name: "Catalog", cwd: t.work, model: faux });
    let target = await store.resolveAgent(session.id, "main");
    await store.configure(target.row, target.c, { readOnly: true });
    await store.packs.install(fixture.archive);
    await store.packs.activate(fixture.manifest.id);
    assert.ok(store.deviceInfo().jobs?.some((job) => job.id === "runtime-proof-job"));
    const registry = store.opened.get(session.id)!.registry.snapshot();
    assert.equal(registry.tasks().filter((task) => task.definition.name === "runtime-proof.hold").length, 1);
    assert.equal(registry.extension("runtime-proof.a")?.tools?.[0], registry.extension("runtime-proof.b")?.tools?.[0]);
    assert.ok(store.agentDocKinds(target.h).includes("runtime-proof.state"));
    assert.deepEqual(await store.agentDoc(target.h, target.c, "runtime-proof.state"), { count: 0 });
    assert.ok(!(await target.c.agent(ctx)).tools.some((tool) => tool.name.startsWith("runtime_proof_")), "activation never selects optional tools");
    await store.setExtension(target.row, target.c, { name: "system-prompts", enabled: true });
    await store.selectPackExtensions(target.row, target.c, fixture.manifest.id, ["runtime-proof.a"], "approved-selection");
    const detail = await store.agentDetail(target.row, target.c);
    assert.equal(detail.config.readOnly, true);
    assert.equal(detail.tools.find((tool) => tool.name === "runtime_proof_read")?.writes, false);
    assert.equal(detail.tools.find((tool) => tool.name === "runtime_proof_read")?.offered, true);
    assert.equal(detail.tools.find((tool) => tool.name === "runtime_proof_write")?.writes, true);
    assert.equal(detail.tools.find((tool) => tool.name === "runtime_proof_write")?.offered, false);
    assert.ok(detail.extensions.includes("system-prompts"));
    assert.ok(!detail.extensions.includes("runtime-proof.b"));
    assert.ok((await target.c.agent(ctx)).sections.some((section) => section.key === "runtime_proof_guidance"));
    await store.selectPackExtensions(target.row, target.c, fixture.manifest.id, ["runtime-proof.a", "runtime-proof.b"]);
    const combined = await store.agentDetail(target.row, target.c);
    assert.equal(combined.tools.filter((tool) => tool.name === "runtime_proof_read").length, 1);
    assert.equal(combined.tools.filter((tool) => tool.name === "runtime_proof_write").length, 1);
    assert.equal(combined.tools.find((tool) => tool.name === "runtime_proof_read")?.offered, true);
    assert.equal(combined.tools.find((tool) => tool.name === "runtime_proof_write")?.offered, false);
    assert.equal((await target.c.agent(ctx)).tools.filter((tool) => tool.name === "runtime_proof_read").length, 1);
    await store.selectPackExtensions(target.row, target.c, fixture.manifest.id, []);
    assert.ok(!(await target.c.agent(ctx)).sections.some((section) => section.key === "runtime_proof_guidance"));
    const host = store.createPackHost(fixture.manifest, join(t.options.dataDir, "packs", fixture.manifest.id));
    const packSession = await host.sessions.resolve(session.id, ctx);
    const managed = await packSession.findAgent("ops-desk", ctx);
    assert.ok(managed);
    await assert.rejects(() => store.startPeer(target.row, { from: managed.summary.id, key: "managed-peer", cwd: t.work }), /cannot derive peers safely/);
    await assert.rejects(() => store.configure(target.row, managed.conversation, { cwd: t.work }), /assigned working directory/);
    await assert.rejects(() => store.setExtension(target.row, target.c, { name: "runtime-proof.managed", enabled: true }), /managing pack/);
    const inherited = await store.createAgent(target.row, { from: managed.summary.id });
    const inheritedAgent = await store.resolveAgent(session.id, String(inherited.id));
    assert.ok(!(await inheritedAgent.c.agent(ctx)).extensions.some((extension) => extension.name === "runtime-proof.managed"));
    await assert.rejects(() => store.packs.uninstall(fixture.manifest.id), /managed agents/);
    await store.selectPackExtensions(target.row, target.c, fixture.manifest.id, ["runtime-proof.a"]);
    const managedId = managed.summary.id;
    await store.close();
    store = await t.open();
    target = await store.resolveAgent(session.id, "main");
    const restoredHost = store.createPackHost(fixture.manifest, join(t.options.dataDir, "packs", fixture.manifest.id));
    assert.equal((await (await restoredHost.sessions.resolve(session.id, ctx)).findAgent("ops-desk", ctx))?.summary.id, managedId);
    assert.equal((await store.agentDetail(target.row, target.c)).tools.find((tool) => tool.name === "runtime_proof_write")?.offered, false);
    await store.packs.deactivate(fixture.manifest.id);
    const intruder: PackRuntime = {
      session: async () => ({ extensions: [{ extension: { name: "runtime-proof.a" }, selection: "optional", title: "Collision", description: "Collision" }] }),
      quiesce: async () => {}, dispose: async () => {},
    };
    await assert.rejects(() => store.installPackRuntime("intruder", intruder), /Extension collision.*runtime-proof/);
    const inactiveManaged = await (await restoredHost.sessions.resolve(session.id, ctx)).findAgent("ops-desk", ctx);
    assert.ok(inactiveManaged);
    await assert.rejects(() => store.send(inactiveManaged.conversation, { content: "New work", requestId: "after-drain" }), /not accepting new managed-agent work/);
  } finally { await store.close(); await t.cleanup(); }
});

test("contribution collisions fail without publishing another owner's definitions", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const session = await store.create({ name: "Collisions", cwd: t.work, model: faux });
    const opened = store.opened.get(session.id)!;
    const core = opened.registry.snapshot();
    const read = core.tools().find(({ tool }) => tool.name === "read")!.tool;
    const task = defineTask<{}, { phase: "done" }, {}>({ name: "collision-task", version: 1, initial: () => ({ phase: "done" }), phases: { done: async (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: {} } }), context) }, abort: async (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context) });
    assert.throws(() => opened.packs.prepare("bad-tool", { tools: [read] }), /Tool collision/);
    assert.throws(() => opened.packs.prepare("bad-task", { tasks: [task, { definition: { ...task.definition } }] }), /Task collision/);
    assert.throws(() => opened.packs.prepare("bad-core-task", { tasks: [ToolTask] }), /Task collision/);
    const duplicateTool = { ...read, name: "collision_tool" };
    assert.throws(() => opened.packs.prepare("bad-tool-definition", { tools: [duplicateTool, { ...duplicateTool, description: "Different definition" }] }), /Tool collision/);
    assert.throws(() => opened.packs.prepare("bad-extension", { extensions: [{ extension: { name: CodingTools.name }, selection: "optional", title: "Bad", description: "Bad" }] }), /Extension collision/);
    const doc = defineDoc<{ value: number }>({ kind: "fleet.artifacts", version: 1, scope: "session", initial: () => ({ value: 0 }), checkpointWhen: () => false });
    assert.throws(() => opened.packs.prepare("bad-doc", { documents: [{ token: doc, expose: "agent" }] }), /Document collision/);
    assert.throws(() => opened.packs.prepare("bad-access", { readOnlyTools: ["not-owned"] }), /owned by this pack/);
    assert.equal(opened.registry.snapshot().installed().length, core.installed().length);
    assert.equal(opened.packs.bundles.size, 0);
    const second = await store.create({ name: "Disjoint catalog", cwd: t.work, model: faux });
    const ownedTool = { ...read, name: "cross_owned_tool" };
    const ownerA: PackRuntime = {
      session: async (target) => target.id === session.id ? { tools: [ownedTool], tasks: [task] } : {},
      quiesce: async () => {}, dispose: async () => {},
    };
    const ownerB: PackRuntime = { ...ownerA, session: async (target) => target.id === second.id ? { tools: [ownedTool] } : {} };
    await store.installPackRuntime("owner-a", ownerA);
    assert.throws(() => opened.packs.prepare("same-session-tool-owner", { tools: [ownedTool] }), /Tool collision/);
    assert.throws(() => opened.packs.prepare("same-session-task-owner", { tasks: [task] }), /Task collision/);
    await assert.rejects(() => store.installPackRuntime("owner-b", ownerB), /Tool collision.*owner-a/);
    const ownerC: PackRuntime = { ...ownerA, session: async (target) => target.id === second.id ? { tasks: [task] } : {} };
    await assert.rejects(() => store.installPackRuntime("owner-c", ownerC), /Task collision.*owner-a/);
    assert.ok(!store.opened.get(second.id)!.registry.snapshot().task(task.definition.name));
    assert.ok(!store.opened.get(second.id)!.registry.snapshot().tools().some(({ tool }) => tool.name === ownedTool.name));
    assert.ok(!store.opened.get(session.id)!.packs.bundles.has("owner-b"));
    await store.removePackRuntime("owner-a");
  } finally { await store.close(); await t.cleanup(); }
});

test("draining persists both session and private service work and closes harnesses before pack resources", async () => {
  const t = await tempStore();
  let store = await t.open();
  const fixture = runtimeFixture("drain-proof", { service: true, legacyTool: true });
  const packData = join(t.options.dataDir, "pack-data", fixture.manifest.id);
  try {
    const session = await store.create({ name: "Recovery", cwd: t.work, model: faux });
    await store.packs.install(fixture.archive);
    await store.packs.activate(fixture.manifest.id);
    let target = await store.resolveAgent(session.id, "main");
    const { taskId } = await store.startJob(target.row, target.h, target.c, { job: "drain-proof-job" });
    await store.selectPackExtensions(target.row, target.c, fixture.manifest.id, ["drain-proof.a"]);
    await until(async () => (await target.h.inspect(ctx)).tasks.some(({ record }) => (record.id as number) === taskId), 5000, "pack job admission");
    await store.packs.deactivate(fixture.manifest.id);
    assert.equal(store.packs.list()[0].lifecycle, "draining");
    assert.ok(!store.deviceInfo().jobs?.some((job) => job.id === "drain-proof-job"));
    await assert.rejects(() => store.startJob(target.row, target.h, target.c, { job: "drain-proof-job" }), /job must be/);
    await assert.rejects(() => store.packs.uninstall(fixture.manifest.id), /still draining|references it/);
    const boundary = (await target.h.snapshot(PackDrain, ctx))!.items[fixture.manifest.id];
    assert.ok(boundary.tasks.includes(taskId));
    const callTool = async (owner?: TaskId) => {
      const call = { type: "toolCall" as const, id: randomUUID(), name: "drain_proof_read", arguments: {} };
      const message = fauxAssistantMessage(call, { stopReason: "toolUse" });
      const id = await target.c.commit(async (tx) => {
        const entry = await tx.appendEntry(AssistantEntry, target.c.id, { model: [message] });
        return tx.createTask(ToolTask, { kind: "model", assistant: entry.id, callId: call.id }, {
          ownership: owner === undefined ? { kind: "conversation" } : { kind: "task", taskId: owner }, background: owner === undefined,
        });
      }, ctx);
      const receipt = await target.h.waitForTask(id, ctx);
      const result = receipt.state.outcome.result;
      assert.ok(result?.kind === "model");
      return target.h.commit((tx) => tx.entry(result.entryId), ctx);
    };
    const continuation = (await callTool(taskId as TaskId))?.model?.[0];
    assert.ok(continuation?.role === "toolResult");
    assert.equal(continuation.content[0]?.type === "text" ? continuation.content[0].text : "", "legacy-ok");
    assert.equal(continuation.isError, false);
    const newWork = (await callTool())?.model?.[0];
    assert.ok(newWork?.role === "toolResult");
    assert.equal(newWork.isError, true);
    assert.match(JSON.stringify(newWork), /not accepting new work/);
    await store.close();
    assert.match(await readFile(join(packData, "lifecycle"), "utf8"), /quiesce\ndispose\n$/);
    store = await t.open();
    assert.equal(store.packs.list()[0].lifecycle, "draining");
    target = await store.resolveAgent(session.id, "main");
    assert.deepEqual((await target.h.snapshot(PackDrain, ctx))?.items[fixture.manifest.id], boundary);
    assert.equal((await target.h.getTask(taskId as TaskId, ctx))?.kind, "drain-proof.hold");
    await writeFile(join(packData, "release"), "release");
    await until(async () => (await target.h.snapshot(JobRuns, target.c.id, ctx))?.items[String(taskId)]?.status === "completed", 5000, "pack task recovery");
    await until(async () => store.packs.list()[0].lifecycle === "inactive", 5000, "session and private service drain");
    assert.ok(!(await readFile(join(packData, "lifecycle"), "utf8")).includes("service disposed after pack resources"));
    assert.equal((await target.h.getTask(taskId as TaskId, ctx))?.state.status, "terminal");
    await store.setPack(target.row, target.c, fixture.manifest.id, false);
    const selection = (await target.h.snapshot(AgentDoc, target.c.id, ctx))?.extensions;
    assert.ok(Array.isArray(selection));
    assert.ok(!selection.includes("drain-proof.a"));
    await store.packs.uninstall(fixture.manifest.id);
    assert.equal(store.packs.list().length, 0);
  } finally { await store.close(); await t.cleanup(); }
});

test("SDK-1 jobs recover with bundled internal document tokens omitted from panel declarations", async () => {
  const t = await tempStore();
  let store = await t.open();
  const fixture = runtimeFixture("legacy-internal", { legacyDoc: true });
  try {
    const session = await store.create({ name: "Legacy internal state", cwd: t.work, model: faux });
    await store.packs.install(fixture.archive);
    await store.packs.activate(fixture.manifest.id);
    let target = await store.resolveAgent(session.id, "main");
    const { taskId } = await store.startJob(target.row, target.h, target.c, { job: "legacy-internal-job" });
    await until(async () => (await target.h.getTask(taskId as TaskId, ctx))?.state.status === "sleeping", 5000, "legacy job parked");
    await store.close();
    store = await t.open();
    target = await store.resolveAgent(session.id, "main");
    await writeFile(join(t.options.dataDir, "pack-data", fixture.manifest.id, "release"), "release");
    await until(async () => (await target.h.snapshot(JobRuns, target.c.id, ctx))?.items[String(taskId)]?.status === "completed", 5000, "legacy internal document committed after recovery");
    const Internal = defineDoc({ kind: "legacy-internal.internal", version: 1, scope: "conversation", history: "latest", fork: "initial", initial: () => ({ completed: 0 }), checkpointWhen: () => false });
    assert.equal((await target.h.snapshot(Internal, target.c.id, ctx))?.completed, 1);
  } finally { await store.close(); await t.cleanup(); }
});

test("legacy active Proactive archive is quarantined, replaced inactive and explicitly recovered with the same agent IDs", async () => {
  const t = await tempStore();
  let store = await t.open();
  const fixture = runtimeFixture("fleet-proactive-ops", { managed: true, version: "1.1.0", definitionsGate: true });
  const packDir = join(t.options.dataDir, "packs", fixture.manifest.id);
  const importMarker = join(t.options.dataDir, "legacy-imported");
  try {
    const session = await store.create({ name: "Legacy", cwd: t.work, model: faux });
    const target = await store.resolveAgent(session.id, "main");
    const original = await target.h.createConversation({ ownership: { kind: "ownerless" }, agent: { cwd: t.work, model: faux, extensions: [CodingTools] } }, ctx);
    await original.commit(async (tx) => { (await tx.doc(AgentDoc, original.id)).extensions = [CodingTools.name, "proactive-ops-desk"]; }, ctx);
    store.catalog.prepare("INSERT INTO proactive_agents(sessionId,role,agentId) VALUES(?,?,?)").run(session.id, "ops-desk", original.id as number);
    await store.close();
    const legacy = { ...fixture.manifest, version: "1.0.2", schemaVersion: undefined, compatibility: undefined };
    await mkdir(join(packDir, "backend"), { recursive: true });
    await writeFile(join(packDir, "fleet-pack.json"), JSON.stringify(legacy));
    await writeFile(join(packDir, "backend", "index.mjs"), `import {writeFile} from 'node:fs/promises'; await writeFile(${JSON.stringify(importMarker)},'imported'); throw Error('legacy code imported');`);
    await writeFile(join(t.options.dataDir, "packs", "active.json"), JSON.stringify([fixture.manifest.id]));
    await writeFile(join(t.options.dataDir, "proactive-ops.sqlite"), "retained legacy data");
    store = await t.open();
    assert.equal(store.opened.size, 0);
    assert.match((await store.tree()).sessions[0].error ?? "", /Recovery paused/);
    assert.ok(store.packs.list()[0].compatibilityDiagnostics.length > 0);
    await assert.rejects(readFile(importMarker), { code: "ENOENT" });
    const installed = await store.packs.install(fixture.archive);
    assert.equal(installed.active, false);
    assert.equal(installed.lifecycle, "inactive");
    assert.equal(installed.archiveSha256, createHash("sha256").update(fixture.archive).digest("hex"));
    assert.equal((await readdir(join(t.options.dataDir, "packs", ".replaced"))).length, 1);
    await store.close();
    store = await t.open();
    assert.equal(store.packs.list()[0].lifecycle, "inactive", "old activation roots cannot authorize replacement bytes");
    assert.equal(store.packs.list()[0].archiveSha256, installed.archiveSha256);
    assert.equal(store.opened.size, 0);
    assert.deepEqual(JSON.parse(await readFile(join(t.options.dataDir, "packs", "active.json"), "utf8")), []);
    await assert.rejects(() => store.packs.activate(fixture.manifest.id), { code: "ENOENT" });
    assert.equal(store.opened.size, 0, "a loaded runtime without session definitions cannot release recovery");
    assert.match((await store.tree()).sessions[0].error ?? "", /Recovery paused.*definitions-ready/);
    await assert.rejects(() => store.create({ name: "Blocked", cwd: t.work, model: faux }), /Session recovery is paused/);
    assert.deepEqual(JSON.parse(await readFile(join(t.options.dataDir, "packs", "quarantined.json"), "utf8")), [fixture.manifest.id]);
    await store.close();
    store = await t.open();
    assert.equal(store.opened.size, 0, "failed explicit recovery remains quarantined after restart");
    assert.match((await store.tree()).sessions[0].error ?? "", /Recovery paused/);
    await writeFile(join(t.options.dataDir, "pack-data", fixture.manifest.id, "definitions-ready"), "ready");
    await store.packs.activate(fixture.manifest.id);
    const host = store.createPackHost(fixture.manifest, packDir);
    const recovered = await (await host.sessions.resolve(session.id, ctx)).findAgent("ops-desk", ctx);
    assert.equal(recovered?.conversation.id, original.id);
    assert.equal((await store.agents(store.row(session.id))).length, 2);
    assert.equal(await readFile(join(t.options.dataDir, "proactive-ops.sqlite"), "utf8"), "retained legacy data");
    await assert.rejects(readFile(importMarker), { code: "ENOENT" });
    await assert.rejects(() => store.packs.install(runtimeFixture("fleet-proactive-ops", { version: "1.2.0" }).archive), /different or unknown archive bytes; use a reviewed upgrade or an explicit bundle refresh/);
    assert.equal(store.catalog.prepare("SELECT agentId FROM proactive_agents WHERE sessionId=?").get(session.id), undefined);
    assert.deepEqual(JSON.parse(await readFile(join(t.options.dataDir, "packs", "quarantined.json"), "utf8")), []);
  } finally { await store.close(); await t.cleanup(); }
});

test("an agent discovers its job's pack and reviews a same-ID update without losing its conversation", async () => {
  const t = await tempStore();
  let store = await t.open();
  const original = runtimeFixture("editable-report");
  // The refused upgrade waits out the live-work drain window; keep the fixture fast without weakening the drain.
  process.env.FLEET_PACK_UPGRADE_DRAIN_TIMEOUT_MS = "15000";
  try {
    const session = await store.create({ name: "Existing pack author", cwd: t.work, model: faux });
    await store.packs.install(original.archive);
    await store.packs.activate(original.manifest.id);
    let target = await store.resolveAgent(session.id, "main");
    await store.selectPackExtensions(target.row, target.c, original.manifest.id, ["editable-report.a"]);
    const conversationId = target.c.id;
    const call = async (name: string) => {
      const toolCall = { type: "toolCall" as const, id: randomUUID(), name, arguments: {} };
      const message = fauxAssistantMessage(toolCall, { stopReason: "toolUse" });
      const taskId = await target.c.commit(async (tx) => {
        const entry = await tx.appendEntry(AssistantEntry, target.c.id, { model: [message] });
        return tx.createTask(ToolTask, { kind: "model", assistant: entry.id, callId: toolCall.id }, { ownership: { kind: "conversation" } });
      }, ctx);
      const receipt = await target.h.waitForTask(taskId, ctx);
      const result = receipt.state.outcome.result;
      assert.ok(result?.kind === "model");
      const entry = await target.h.commit((tx) => tx.entry(result.entryId), ctx);
      const output = entry?.model?.[0];
      assert.ok(output?.role === "toolResult");
      assert.equal(output.isError, false, JSON.stringify(output.content));
      return output.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("\n");
    };
    const jobs = JSON.parse(await call("list_durable_jobs"));
    const ownedJob = jobs.find((job: { job: string }) => job.job === "editable-report-job");
    assert.equal(ownedJob.packId, "editable-report");
    assert.equal(ownedJob.version, 1);
    assert.equal(ownedJob.savesTo, "fixture");
    assert.ok(jobs.some((job: { packId: string | null }) => job.packId === null));
    const guide = await call("pack_authoring_guide");
    assert.ok(guide.includes("editable-report"));
    assert.ok(guide.includes(join(t.options.dataDir, "packs", "editable-report")));
    assert.equal(await call("editable_report_read"), "ok");
    const update = runtimeFixture("editable-report", { version: "1.0.1", toolText: "updated implementation" });
    await writeFile(join(t.work, "update.zip"), update.archive);
    const proposal = await store.packWorkflow.propose({ path: "update.zip", activate: true, extensions: ["editable-report.a"], runtimeValidation: false }, { sessionId: session.id, agentId: String(target.c.id) });
    assert.equal(proposal.replaces?.version, "1.0.0");
    assert.equal(await call("editable_report_read"), "ok", "pending review cannot replace code");
    const applied = await store.packWorkflow.decide(proposal.id, { approved: true, sha256: proposal.sha256 });
    assert.equal(applied.status, "applied", applied.error ?? "Reviewed update failed");
    assert.equal(await call("editable_report_read"), "updated implementation");
    assert.equal(target.c.id, conversationId);
    await store.close();
    store = await t.open();
    target = await store.resolveAgent(session.id, "main");
    assert.equal(target.c.id, conversationId);
    assert.equal(await call("editable_report_read"), "updated implementation");
    const { taskId } = await store.startJob(target.row, target.h, target.c, { job: "editable-report-job" });
    await until(async () => (await target.h.snapshot(JobRuns, target.c.id, ctx))?.items[String(taskId)]?.status === "running");
    const next = runtimeFixture("editable-report", { version: "1.0.2", toolText: "must not load while running" });
    await writeFile(join(t.work, "next.zip"), next.archive);
    const pending = await store.packWorkflow.propose({ path: "next.zip", activate: true, runtimeValidation: false }, { sessionId: session.id, agentId: String(target.c.id) });
    const refused = await store.packWorkflow.decide(pending.id, { approved: true, sha256: pending.sha256 });
    assert.equal(refused.status, "failed");
    assert.equal(store.packs.isActive("editable-report"), true);
    assert.equal(store.packs.list().find(pack => pack.id === "editable-report")?.version, "1.0.1");
    assert.equal((await target.h.snapshot(JobRuns, target.c.id, ctx))?.items[String(taskId)]?.status, "running");
    await writeFile(join(t.options.dataDir, "pack-data", "editable-report", "release"), "continue");
    const finished = await target.h.waitForTask(taskId as TaskId, ctx);
    assert.equal(finished.state.outcome.status, "completed");
  } finally { delete process.env.FLEET_PACK_UPGRADE_DRAIN_TIMEOUT_MS; await store.close(); await t.cleanup(); }
});

// #191: hot pack upgrades must refresh already-open sessions without a core restart.
type PackTarget = Awaited<ReturnType<Store["resolveAgent"]>>;
import type { Store } from "../src/store.js";

const callPackTool = async (target: PackTarget, name: string) => {
  const toolCall = { type: "toolCall" as const, id: randomUUID(), name, arguments: {} };
  const message = fauxAssistantMessage(toolCall, { stopReason: "toolUse" });
  const taskId = await target.c.commit(async (tx) => {
    const entry = await tx.appendEntry(AssistantEntry, target.c.id, { model: [message] });
    return tx.createTask(ToolTask, { kind: "model", assistant: entry.id, callId: toolCall.id }, { ownership: { kind: "conversation" } });
  }, ctx);
  const receipt = await target.h.waitForTask(taskId, ctx);
  const result = receipt.state.outcome.result;
  assert.ok(result?.kind === "model");
  const entry = await target.h.commit((tx) => tx.entry(result.entryId), ctx);
  const output = entry?.model?.[0];
  assert.ok(output?.role === "toolResult");
  assert.equal(output.isError, false, JSON.stringify(output.content));
  return output.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("\n");
};

test("an explicit bundle refresh points an already-open session at the new module with no core restart", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const v1 = runtimeFixture("hot-upgrade", { version: "1.0.0", toolText: "old implementation" });
    const v2 = runtimeFixture("hot-upgrade", { version: "1.0.1", toolText: "new implementation" });
    const session = await store.create({ name: "Long-lived", cwd: t.work, model: faux });
    await store.packs.install(v1.archive);
    await store.packs.activate(v1.manifest.id);
    let target = await store.resolveAgent(session.id, "main");
    await store.selectPackExtensions(target.row, target.c, v1.manifest.id, ["hot-upgrade.a"], "hot-selection");
    assert.equal(await callPackTool(target, "hot_upgrade_read"), "old implementation");
    const upgraded = await store.packs.upgrade(v2.archive);
    assert.equal(upgraded.version, "1.0.1");
    assert.equal(store.packs.isActive("hot-upgrade"), true);
    assert.equal(store.packs.list().find((pack) => pack.id === "hot-upgrade")?.error, undefined);
    assert.equal(target.c.id, (await store.resolveAgent(session.id, "main")).c.id, "the session was never reopened");
    target = await store.resolveAgent(session.id, "main");
    assert.equal(await callPackTool(target, "hot_upgrade_read"), "new implementation");
    const registry = store.opened.get(session.id)!.registry.snapshot();
    assert.equal(registry.tasks().filter((task) => task.definition.name === "hot-upgrade.hold").length, 1, "no duplicate task admission");
    assert.equal(registry.tools().filter(({ tool }) => tool.name === "hot_upgrade_read").length, 2, "a and b share one guarded identity");
    assert.ok(registry.extension("hot-upgrade.a")?.tools?.[0] === registry.extension("hot-upgrade.b")?.tools?.[0]);
    await store.selectPackExtensions(target.row, target.c, v2.manifest.id, ["hot-upgrade.a"], "hot-selection-2");
    const detail = await store.agentDetail(target.row, target.c);
    assert.equal(detail.tools.find((tool) => tool.name === "hot_upgrade_read")?.offered, true);
  } finally { await store.close(); await t.cleanup(); }
});

test("an in-flight pack task keeps running during a hot upgrade, gets the deferral notice and auto-refreshes when it settles", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const v1 = runtimeFixture("busy-upgrade", { version: "1.0.0", toolText: "old implementation" });
    const v2 = runtimeFixture("busy-upgrade", { version: "1.0.1", toolText: "new implementation" });
    const session = await store.create({ name: "Busy", cwd: t.work, model: faux });
    await store.packs.install(v1.archive);
    await store.packs.activate(v1.manifest.id);
    const target = await store.resolveAgent(session.id, "main");
    await store.selectPackExtensions(target.row, target.c, v1.manifest.id, ["busy-upgrade.a"], "busy-selection");
    const { taskId } = await store.startJob(target.row, target.h, target.c, { job: "busy-upgrade-job" });
    await until(async () => (await target.h.getTask(taskId as TaskId, ctx))?.state.status === "sleeping", 5000, "pack job in flight");
    const upgraded = await store.packs.upgrade(v2.archive);
    assert.equal(upgraded.version, "1.0.1", "the upgrade itself still succeeds over live work");
    const summary = await store.sessionSummary(store.row(session.id));
    assert.match(summary.notices?.[0] ?? "", /busy-upgrade.*1\.0\.1/, "an honest persisted notice names the upgrade");
    assert.equal(await callPackTool(target, "busy_upgrade_read"), "old implementation", "the in-flight session keeps the old module");
    await writeFile(join(t.options.dataDir, "pack-data", "busy-upgrade", "release"), "continue");
    await until(async () => (await target.h.snapshot(JobRuns, target.c.id, ctx))?.items[String(taskId)]?.status === "completed", 5000, "the job finishes on the old code");
    await until(async () => (await callPackTool(target, "busy_upgrade_read")) === "new implementation", 10000, "the settled session auto-refreshes onto the new module");
    assert.equal((await store.sessionSummary(store.row(session.id))).notices, undefined, "the notice clears once the refresh completes");
    const finished = await target.h.waitForTask(taskId as TaskId, ctx);
    assert.equal(finished.state.outcome.status, "completed", "in-flight work was never disrupted");
  } finally { await store.close(); await t.cleanup(); }
});

test("a per-session refresh failure is isolated: the upgrade succeeds, other sessions refresh, the failed session keeps the old version", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const v1 = runtimeFixture("iso-refresh", { version: "1.0.0", toolText: "old implementation" });
    const sessionA = await store.create({ name: "Broken", cwd: t.work, model: faux });
    const sessionB = await store.create({ name: "Healthy", cwd: t.work, model: faux });
    await store.packs.install(v1.archive);
    await store.packs.activate(v1.manifest.id);
    const targetA = await store.resolveAgent(sessionA.id, "main");
    const targetB = await store.resolveAgent(sessionB.id, "main");
    await store.selectPackExtensions(targetA.row, targetA.c, v1.manifest.id, ["iso-refresh.a"], "iso-a");
    await store.selectPackExtensions(targetB.row, targetB.c, v1.manifest.id, ["iso-refresh.a"], "iso-b");
    const v2 = runtimeFixture("iso-refresh", { version: "1.0.1", toolText: "new implementation", failSession: sessionA.id });
    const upgraded = await store.packs.upgrade(v2.archive);
    assert.equal(upgraded.version, "1.0.1", "one session's refresh failure does not fail the upgrade");
    assert.equal(store.packs.isActive("iso-refresh"), true);
    const noticesA = (await store.sessionSummary(store.row(sessionA.id))).notices ?? [];
    assert.match(noticesA[0] ?? "", /could not be refreshed.*keeps running the previous version/s, "the failure is surfaced per session");
    assert.equal((await store.sessionSummary(store.row(sessionB.id))).notices, undefined, "the healthy session carries no notice");
    assert.equal(await callPackTool(targetA, "iso_refresh_read"), "old implementation", "the failed session keeps the previous version");
    assert.equal(await callPackTool(targetB, "iso_refresh_read"), "new implementation", "the other session still refreshes");
  } finally { await store.close(); await t.cleanup(); }
});
