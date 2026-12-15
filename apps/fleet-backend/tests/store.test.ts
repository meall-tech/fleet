import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import type { Store } from "../src/store.js";
import { JOB_RUNS_DOC, type JobRunsDoc } from "../../fleet-sdk/src/jobs.js";
import { JobRuns, JOB_DEFS } from "../src/jobs.js";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { AgentDoc, type ConversationId } from "@earendil-works/pi-durable";
import { faux, installSafetyPack, tempStore, until } from "./helpers.js";
import { installFaux } from "../src/faux.js";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";

const jobs = async (store: Store, session: string) => {
  const { h, c } = await store.resolveAgent(session, "main");
  return (await store.agentDoc(h, c, JOB_RUNS_DOC)) as JobRunsDoc;
};
const startJob = async (store: Store, session: string, job: string, input: Record<string, unknown> = {}) => {
  const m = await store.resolveAgent(session, "main");
  return (await store.startJob(m.row, m.h, m.c, { job, input })).taskId;
};

test("sessions, browse, names, forks, jobs, restart recovery, approval, interruption, archive", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const start = await store.browse("");
    assert.deepEqual(start.dirs.map((d) => d.path), [t.work]);
    // A missing start dir is created when the store opens.
    const missingStart = join(t.root, "fresh", "start");
    const other = await (await import("../src/store.js")).Store.open({ ...t.options, dataDir: join(t.root, "data2"), startDirs: [missingStart] });
    assert.ok(existsSync(missingStart));
    await other.close();
    const listing = await store.browse(t.work);
    assert.deepEqual(listing.dirs.map((d) => d.name), ["project"]);
    await assert.rejects(() => store.browse(join(t.work, "missing")), /Not a directory/);
    await assert.rejects(() => store.create({ name: "Bad", cwd: join(t.work, "missing"), model: faux }), /existing folder/);
    await assert.rejects(() => store.create({ name: "Bad", cwd: t.work, model: { provider: "x", modelId: "y" } }), /Unknown model/);

    const session = await store.create({ name: "Test", cwd: "project/nested", model: faux });
    assert.equal(session.cwd, join(t.work, "project", "nested"));
    assert.ok(session.dbPath.startsWith(join(t.options.dataDir, "sessions")));
    assert.equal(store.resolveSession("test").id, session.id);
    assert.deepEqual(session.agents.map((a) => [a.id, a.name, a.kind]), [[1, "Main", "root"]]);
    const rootCreatedAt = session.agents[0].createdAt;
    assert.ok(rootCreatedAt && rootCreatedAt > 0);
    const db = new DatabaseSync(store.catalogPath);
    assert.equal((db.prepare("SELECT count(*) as n FROM sessions").get() as { n: number }).n, 1);
    db.close();

    // App State changes append an entry; a fork at that entry sees the current shared state.
    const main = await store.resolveAgent(session.id, "main");
    await store.updateState(main.c, { increment: true });
    const entry = (await store.activeEntries(main.c)).at(-1)!;
    await store.updateState(main.c, { increment: true });
    const fork = await store.fork(main.row, main.c, { entryId: entry.id, name: "alt approach" });
    assert.ok(fork.createdAt && fork.createdAt >= rootCreatedAt!);
    const forkCreatedAt = fork.createdAt;
    assert.equal(fork.kind, "fork");
    assert.equal(fork.parentId, 1);
    assert.equal((await store.resolveAgent("Test", "alt approach")).c.id, fork.id);
    assert.equal(((await store.deviceDoc("app.shared-state")).value as { counter: number }).counter, 2);

    // A durable job survives a restart: change-watch resumes its watch phase from the last checkpoint.
    const watch = await startJob(store, session.id, "change-watch", { checks: 3, interval_seconds: 2 });
    await until(async () => ((await jobs(store, session.id)).items[watch]?.phases[1].progress?.done ?? 0) >= 1, 15000, "first check");
    await store.close();
    store = await t.open();
    assert.equal(store.list()[0].id, session.id);
    const recoveredAgents = await store.agents(store.resolveSession(session.id));
    assert.equal(recoveredAgents.find(a => a.id === 1)?.createdAt, rootCreatedAt);
    assert.equal(recoveredAgents.find(a => a.id === fork.id)?.createdAt, forkCreatedAt);
    await until(async () => (await jobs(store, session.id)).items[watch]?.status === "completed", 30000, "watch completion");
    let run = (await jobs(store, session.id)).items[watch];
    assert.deepEqual(run.phases.map((p) => p.status), ["done", "done", "done"]);
    assert.equal(run.phases[1].steps.filter((s) => s.kind === "checkpoint").length, 3);
    assert.equal((((await store.deviceDoc("app.shared-state")).value as { jobs: Record<string, { run: number }> }).jobs["change-watch"]).run, 1);

    // The run record names the job and its phase on the task itself.
    let m = await store.resolveAgent(session.id, "main");
    const snapshot = await startJob(store, session.id, "workspace-snapshot");
    await until(async () => (await store.liveTasks(m.h)).some((t) => t.id === snapshot && t.label === "Workspace snapshot #1"), 10000, "job label");
    await until(async () => (await jobs(store, session.id)).items[snapshot]?.status === "completed", 20000, "snapshot");
    run = (await jobs(store, session.id)).items[snapshot];
    assert.ok(run.phases[0].steps.some((s) => s.kind === "command" && s.label.startsWith("git status")));
    assert.match(run.result ?? "", /matches run #1/);
    await assert.rejects(() => startJob(store, session.id, "nope"), /job must be one of/);
    await assert.rejects(() => startJob(store, session.id, "change-watch", { checks: 99 }), /checks must be 2 to 20/);

    // Release check: a subagent's bash call becomes a step; the approval waits across a restart, then publishes.
    const release = await startJob(store, session.id, "release-check");
    await until(async () => (await jobs(store, session.id)).items[release]?.approval === "pending", 20000, "approval");
    run = (await jobs(store, session.id)).items[release];
    assert.ok(run.phases[1].steps.some((s) => s.kind === "tool" && s.label === "bash" && s.status === "done"));
    assert.ok(run.childConversationId);
    const jobChild = await m.h.conversation(run.childConversationId as ConversationId, ctx);
    assert.ok(jobChild);
    assert.deepEqual((await jobChild.agent(ctx)).extensions.map((extension) => extension.name), ["coding-tools"]);
    assert.deepEqual((await jobChild.agent(ctx)).tools.map((tool) => tool.name), ["read", "bash"]);
    assert.ok((await store.agentDetail(m.row, jobChild)).tools.some((tool) => tool.name === "read_state"));
    await store.close();
    store = await t.open();
    m = await store.resolveAgent(session.id, "main");
    assert.equal((await jobs(store, session.id)).items[release].approval, "pending");
    const recoveredChild = await m.h.conversation(run.childConversationId as ConversationId, ctx);
    assert.deepEqual((await recoveredChild!.agent(ctx)).tools.map((tool) => tool.name), ["read", "bash"]);
    await store.approveJob(m.c, release, true);
    await assert.rejects(() => store.approveJob(m.c, release, true), /No pending approval/);
    await until(async () => (await jobs(store, session.id)).items[release]?.status === "completed", 20000, "release published");

    // Interrupt stops foreground work only; background=true also stops runs the conversation owns.
    const bg = await startJob(store, session.id, "change-watch", { checks: 20, interval_seconds: 60 });
    await until(async () => {
      const run = (await jobs(store, session.id)).items[bg];
      return run?.phase === "watch" && run.status === "waiting";
    }, 15000, "watching at a durable wait");
    await store.abort(m.c, false);
    assert.equal((await jobs(store, session.id)).items[bg].status, "waiting");
    await store.abort(m.c, true);
    run = (await jobs(store, session.id)).items[bg];
    assert.equal(run.status, "aborted");
    assert.deepEqual(run.phases.map((p) => p.status), ["done", "aborted", "skipped"]);

    // Compaction thresholds are per session, validated, and persisted.
    assert.deepEqual(store.compactionOf(session.id), { enabled: true, reserveTokens: 16384, backgroundTokens: 32768, keepRecentTokens: 2000 });
    store.setCompaction(m.row, { reserveTokens: 8000, backgroundTokens: 4000 });
    assert.throws(() => store.setCompaction(m.row, { reserveTokens: 10 }), /reserveTokens must be/);
    assert.equal((await store.tree()).sessions[0].compaction?.reserveTokens, 8000);

    // Reset keeps stored history; a new agent copies Main's config.
    await store.reset(m.c);
    assert.ok((await store.entries(m.c, undefined, 100)).items.length > 1);
    const fresh = await store.createAgent(m.row, { name: "reviewer" });
    assert.equal(fresh.kind, "root");
    assert.equal((await store.resolveAgent(session.id, "Reviewer")).c.id, fresh.id);
    const tree = await store.tree();
    // The release check's subagent is listed under its job like any subagent.
    assert.deepEqual(
      tree.sessions[0].agents.map((a) => a.name.replace(/#\d+/, "#n")).sort(),
      ["Main", "Subagent #n", "alt approach", "reviewer"],
    );

    // Archive moves files and removes the catalog row.
    const { archived } = await store.archive(store.row(session.id));
    assert.ok(existsSync(join(archived, "agent.sqlite")));
    assert.equal(store.list().length, 0);
    assert.throws(() => store.resolveSession("Test"), /No session/);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("start_session: an agent starts an independent session, once per tool call", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const parent = await store.create({ name: "Parent", cwd: "project", model: faux, thinkingLevel: "minimal" });
    const { row, h, c } = await store.resolveAgent(parent.id, "main");
    const sent = await store.send(c, { content: "spawn: Child | hello child", requestId: "spawn-1" });
    const answer = await store.settled(h, sent.id as number, 15000);
    assert.equal(answer.status, "done");

    // Relative cwd resolves against the parent's folder; model and thinking level come from the parent.
    const child = store.list().find((r) => r.name === "Child");
    assert.ok(child, "Child session exists");
    assert.equal(child.cwd, join(t.work, "project"));
    assert.equal(child.model, faux.modelId);
    const childMain = await store.resolveAgent(child.id, "main");
    assert.equal((await store.agentDetail(child, childMain.c)).config.thinkingLevel, "minimal");
    await until(async () => (await store.preview(child, 1))?.includes("Echo: hello child") ?? false, 15000, "child reply");

    // The spawn tool records its key with the session, so a replayed call finds the same session and prompt.
    const tool = (await store.agentDetail(store.resolveSession(parent.id), c)).tools.find((x) => x.name === "start_session");
    assert.ok(tool?.parameters, "tool parameters are exposed");
    const first = await store.spawnSession({ key: "k1", name: "Idle", cwd: t.work, model: faux });
    const again = await store.spawnSession({ key: "k1", name: "Idle", cwd: t.work, model: faux });
    assert.equal(first.session.id, again.session.id);
    assert.equal(first.submissionId, undefined, "no prompt by default");
    const prompted = await store.spawnSession({ key: "k2", name: "Prompted", cwd: t.work, model: faux, prompt: "hi" });
    const replayed = await store.spawnSession({ key: "k2", name: "Prompted", cwd: t.work, model: faux, prompt: "hi" });
    assert.equal(prompted.submissionId, replayed.submissionId, "the first prompt is admitted once");
    assert.equal(store.list().filter((r) => r.name === "Idle" || r.name === "Prompted").length, 2);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("custom extensions: jev-damage-control blocks rm -rf only while on; system-prompts renders the checked prompts", async () => {
  const t = await tempStore();
  const store = await t.open();
  await installSafetyPack(store);
  try {
    await mkdir(join(t.work, "doomed"));
    const session = await store.create({ name: "Ext", cwd: t.work, model: faux });
    const { row, h, c } = await store.resolveAgent(session.id, "main");
    let n = 0;
    const turn = async (content: string) => {
      const submission = await store.send(c, { content, requestId: `ext-${++n}` });
      assert.equal((await store.settled(h, submission.id as number, 20000)).status, "done");
    };
    const systemText = async () =>
      JSON.stringify((await store.entries(c, undefined, 500)).items.filter((e) => e.kind === "pi.system").slice(0, 1));

    let ext = await store.extensionsOf(row, c);
    assert.deepEqual(ext.extensions.map((e) => [e.name, e.enabled]), [
      ["system-prompts", false],
      ["jev-damage-control", false],
    ]);
    assert.deepEqual(ext.builtIn, ["coding-tools"]);
    assert.deepEqual(ext.extensions.find((e) => e.name === "system-prompts")?.prompts?.map((p) => [p.id, p.enabled]), [
      ["clear_concise.md", true],
      ["one_sentence.md", false],
    ]);

    // jev-damage-control (offline rules under the faux provider) blocks the delete; turned off, it runs.
    await store.setExtension(row, c, { name: "jev-damage-control", enabled: true });
    await turn("!rm -rf doomed");
    assert.ok(existsSync(join(t.work, "doomed")));
    assert.match(JSON.stringify((await store.entries(c, undefined, 5)).items), /jev-damage-control blocked this command/);
    await turn("!ls");
    assert.match(JSON.stringify((await store.entries(c, undefined, 5)).items), /doomed/);
    ext = await store.setExtension(row, c, { name: "jev-damage-control", enabled: false });
    assert.equal(ext.extensions.find((e) => e.name === "jev-damage-control")?.enabled, false);
    await turn("!rm -rf doomed");
    assert.ok(!existsSync(join(t.work, "doomed")));

    // system-prompts: the checked prompts join the system prompt from the next request.
    await store.setExtension(row, c, { name: "system-prompts", enabled: true });
    await turn("hello");
    assert.match(await systemText(), /Clear, concise, actionable communication/);
    await store.setExtension(row, c, { prompt: "clear_concise.md", enabled: false });
    await store.setExtension(row, c, { prompt: "one_sentence.md", enabled: true });
    await turn("hello again");
    assert.match(await systemText(), /One Sentence/);
    assert.doesNotMatch(await systemText(), /Clear, Concise, Actionable Communication/);
    // Extensions stack: turning one on keeps the other on.
    ext = await store.setExtension(row, c, { name: "jev-damage-control", enabled: true });
    assert.deepEqual(ext.extensions.map((e) => [e.name, e.enabled]), [
      ["system-prompts", true],
      ["jev-damage-control", true],
    ]);
    assert.deepEqual(ext.builtIn, ["coding-tools"]);
    await mkdir(join(t.work, "doomed"));
    await turn("!rm -rf doomed");
    assert.ok(existsSync(join(t.work, "doomed")));
    ext = await store.setExtension(row, c, { name: "system-prompts", enabled: false });
    assert.deepEqual(ext.extensions.map((e) => e.enabled), [false, true]);
    await assert.rejects(() => store.setExtension(row, c, { name: "nope", enabled: true }), /Unknown extension/);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("read only: the agent is offered only tools that read; turning it off restores them", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    await mkdir(join(t.work, "kept"));
    const session = await store.create({ name: "RO", cwd: t.work, model: faux });
    const { row, h, c } = await store.resolveAgent(session.id, "main");
    const offered = async () => (await store.agentDetail(row, c)).tools.filter((x) => x.offered).map((x) => x.name);
    assert.ok((await offered()).includes("bash"));
    assert.equal((await store.agentDetail(row, c)).config.readOnly, false);

    await store.configure(row, c, { readOnly: true });
    const detail = await store.agentDetail(row, c);
    assert.equal(detail.config.readOnly, true);
    assert.deepEqual(
      detail.tools.filter((x) => !x.offered).map((x) => x.name).sort(),
      detail.tools.filter((x) => x.writes).map((x) => x.name).sort(),
    );
    assert.ok((await offered()).includes("read") && (await offered()).includes("search_history"));
    const submission = await store.send(c, { content: "!rm -rf kept", requestId: "ro-1" });
    assert.equal((await store.settled(h, submission.id as number, 20000)).status, "done");
    assert.ok(existsSync(join(t.work, "kept")), "bash never ran");
    const result = (await store.entries(c, undefined, 5)).items.find((e) => e.kind === "pi.tool-result");
    assert.match(JSON.stringify(result?.model), /Tool bash is not available/);

    await store.configure(row, c, { readOnly: false });
    assert.ok((await offered()).includes("bash"));
    assert.equal((await store.agentDetail(row, c)).config.readOnly, false);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("task labels remain scoped to their session harness", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const first = await store.create({ name: "First", cwd: t.work, model: faux });
    const second = await store.create({ name: "Second", cwd: t.work, model: faux });
    const one = await store.resolveAgent(first.id, "main");
    const two = await store.resolveAgent(second.id, "main");
    const a = await startJob(store, first.id, "change-watch", { checks: 20, interval_seconds: 60 });
    const b = await startJob(store, second.id, "release-check");
    assert.equal(a, b, "separate harnesses can allocate the same task ID");
    assert.equal((await store.liveTasks(one.h)).find((task) => task.id === a)?.label, "Change watch #1");
    assert.equal((await store.liveTasks(two.h)).find((task) => task.id === b)?.label, "Release check #1");
    await store.abort(one.c, true);
    await store.abort(two.c, true);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("job retention preserves all live runs and evicts terminal records first", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const session = await store.create({ name: "Retention", cwd: t.work, model: faux });
    const { c } = await store.resolveAgent(session.id, "main");
    const completed = await startJob(store, session.id, "workspace-snapshot");
    await until(async () => (await jobs(store, session.id)).items[completed]?.status === "completed", 15000, "terminal run");
    const engine = store.opened.get(session.id)!.jobs;
    const def = JOB_DEFS.find((job) => job.id === "change-watch")!;
    const ids = await c.commit(async (tx) => {
      const live: number[] = [];
      for (let i = 0; i < 31; i++)
        live.push(await engine.start(tx, c.id, {
          def, input: { path: ".", checks: 20, interval_seconds: 60 }, startedBy: "you", now: Date.now(),
        }) as number);
      const doc = await tx.doc(JobRuns, c.id);
      // #117 retention: terminal runs are tombstoned, not deleted, once total records exceed the full-run window.
      assert.equal(doc.items[String(completed)]?.tombstone, true, "terminal run beyond the full-run window is a tombstone");
      assert.equal(Object.keys(doc.items).length, 32, "tombstoned terminal run stays alongside the 31 live runs");
      assert.ok(live.every((id) => doc.items[String(id)]?.status === "running"));
      return live;
    }, ctx);
    assert.equal(ids.length, 31);
    await store.abort(c, true);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("change-watch fails a missing scan path instead of publishing an empty report", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const session = await store.create({ name: "Missing path", cwd: t.work, model: faux });
    const id = await startJob(store, session.id, "change-watch", { path: "missing" });
    await until(async () => (await jobs(store, session.id)).items[id]?.status === "failed", 15000, "failed scan");
    const run = (await jobs(store, session.id)).items[id];
    assert.match(run.error ?? "", /Exit/);
    assert.equal(run.phases[0].status, "failed");
    assert.equal(run.phases[2].status, "skipped");
    assert.equal((await store.shared.snapshot()).value.jobs, undefined);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("legacy disabled Workspace sessions upgrade before recovery without losing selections, filters or history", async () => {
  const t = await tempStore();
  let store = await t.open();
    await installSafetyPack(store);
  try {
    const session = await store.create({ name: "Legacy", cwd: t.work, model: faux });
    let main = await store.resolveAgent(session.id, "main");
    const restricted = await store.createAgent(main.row, { name: "restricted" });
    const edited = await store.createAgent(main.row, { name: "edited defaults" });
    const filtered = await store.createAgent(main.row, { name: "filtered" });
    await main.c.commit(async (tx) => {
      const agent = await tx.doc(AgentDoc, main.c.id);
      agent.extensions = ["coding-tools", "system-prompts"];
      agent.tools = { remove: ["bash", "write", "edit", "handoff"] };
      const child = await tx.doc(AgentDoc, restricted.id as ConversationId);
      child.extensions = ["playground", "coding-tools", "jev-damage-control"];
      child.tools = ["read", "bash"];
      const defaults = await tx.doc(AgentDoc, edited.id as ConversationId);
      defaults.extensions = { add: ["system-prompts"], remove: ["coding-tools", "playground"] };
      const custom = await tx.doc(AgentDoc, filtered.id as ConversationId);
      custom.extensions = ["coding-tools", "playground"];
      custom.tools = { remove: ["bash", "write", "edit", "handoff"] };
    }, ctx);
    await store.updateState(main.c, { increment: true });
    const historicalEntry = (await store.activeEntries(main.c)).at(-1)!;
    const entryCount = (await store.entries(main.c, undefined, 500)).items.length;
    await store.close();

    store = await t.open();
    main = await store.resolveAgent(session.id, "main");
    const detail = await store.agentDetail(main.row, main.c);
    assert.deepEqual(detail.extensions, ["coding-tools", "system-prompts"]);
    assert.equal(detail.config.readOnly, true);
    assert.ok(detail.tools.filter((tool) => tool.writes).every((tool) => !tool.offered));
    assert.ok(detail.tools.some((tool) => tool.name === "read_state" && tool.offered));
    assert.equal(detail.tools.find((tool) => tool.name === "handoff")?.offered, false, "custom removal survives");
    assert.equal((await store.entries(main.c, undefined, 500)).items.length, entryCount);
    assert.equal((await store.shared.snapshot()).value.counter, 1);
    const limited = await store.resolveAgent(session.id, String(restricted.id));
    assert.deepEqual((await limited.c.agent(ctx)).extensions.map((extension) => extension.name), ["coding-tools", "jev-damage-control"]);
    assert.deepEqual((await limited.c.agent(ctx)).tools.map((tool) => tool.name), ["read", "bash"]);
    const defaults = await store.resolveAgent(session.id, String(edited.id));
    assert.ok((await defaults.c.agent(ctx)).extensions.some((extension) => extension.name === "system-prompts"));
    assert.ok((await defaults.c.agent(ctx)).tools.some((tool) => tool.name === "update_state"));
    const storedDefaults = await defaults.h.snapshot(AgentDoc, defaults.c.id, ctx);
    assert.ok(!JSON.stringify(storedDefaults?.extensions).includes("playground"));
    const custom = await store.resolveAgent(session.id, String(filtered.id));
    const customTools = (await custom.c.agent(ctx)).tools.map((tool) => tool.name);
    assert.ok(customTools.includes("update_state"), "a custom coding-writer filter is not mistaken for read-only");
    assert.ok(!customTools.includes("bash") && !customTools.includes("handoff"));

    // Forking a pre-upgrade entry replays its historical selection, then reapplies core and read-only migration.
    const fork = await store.fork(main.row, main.c, { entryId: historicalEntry.id });
    const forked = await store.resolveAgent(session.id, String(fork.id));
    const forkDetail = await store.agentDetail(main.row, forked.c);
    assert.deepEqual(forkDetail.extensions, ["coding-tools", "system-prompts"]);
    assert.equal(forkDetail.config.readOnly, true);
    assert.ok(forkDetail.tools.filter((tool) => tool.writes).every((tool) => !tool.offered));
    const fresh = await store.createAgent(main.row, { from: edited.id });
    const freshAgent = await store.resolveAgent(session.id, String(fresh.id));
    assert.ok((await freshAgent.c.agent(ctx)).tools.some((tool) => tool.name === "update_state"));
    const started = await store.startJob(defaults.row, defaults.h, defaults.c, { job: "workspace-snapshot" });
    await until(async () => {
      const runs = await store.agentDoc(defaults.h, defaults.c, JOB_RUNS_DOC) as JobRunsDoc;
      return runs.items[started.taskId]?.status === "completed";
    }, 15000, "core job after legacy upgrade");
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("owned subagents retain core after Safety is disabled and survive recovery", async () => {
  const t = await tempStore();
  let store = await t.open();
    await installSafetyPack(store);
  try {
    const session = await store.create({ name: "Core child", cwd: t.work, model: faux });
    let main = await store.resolveAgent(session.id, "main");
    await store.setPack(main.row, main.c, "fleet-agent-safety", true);
    await store.setPack(main.row, main.c, "fleet-agent-safety", false);
    installFaux(store.models).setResponses([
      fauxAssistantMessage(fauxToolCall("subagent", { task: "Inspect core capabilities.", title: " <Core worker> " }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Child complete."),
      fauxAssistantMessage("Delegation complete."),
    ]);
    const submission = await store.send(main.c, { content: "Delegate this inspection.", requestId: "core-child" });
    assert.equal((await store.settled(main.h, submission.id as number, 15000)).status, "done");
    const child = (await store.agents(main.row)).find((agent) => agent.kind === "subagent");
    assert.ok(child);
    assert.equal(child.name, "<Core worker>");
    store.setAgentName(main.row, child.id, "Operator name");
    let resolved = await store.resolveAgent(session.id, String(child.id));
    let detail = await store.agentDetail(main.row, resolved.c);
    assert.deepEqual(detail.extensions, ["coding-tools"]);
    for (const name of ["read_state", "update_state", "run_durable_job", "search_history", "start_session", "handoff"])
      assert.ok(detail.tools.some((tool) => tool.name === name && tool.offered), name);
    assert.equal(detail.tools.find((tool) => tool.name === "subagent")?.offered, false, "recursive delegation stays filtered");
    await store.close();
    store = await t.open();
    main = await store.resolveAgent(session.id, "main");
    assert.equal((await store.agents(main.row)).find(a => a.id === child.id)?.name, "Operator name");
    resolved = await store.resolveAgent(session.id, String(child.id));
    detail = await store.agentDetail(main.row, resolved.c);
    assert.deepEqual(detail.extensions, ["coding-tools"]);
    assert.ok(detail.tools.some((tool) => tool.name === "update_state" && tool.offered));
    assert.equal(detail.tools.find((tool) => tool.name === "subagent")?.offered, false);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

for (const kind of ["subagent", "job"] as const) {
  test(`opted-in ${kind} completion wakes the requesting thread exactly once`, async () => {
    const t = await tempStore();
    let store = await t.open();
    try {
      const session = await store.create({ name: "Completion follow-up", cwd: t.work, model: faux });
      let main = await store.resolveAgent(session.id, "main");
      installFaux(store.models).setResponses([
        fauxAssistantMessage(kind === "subagent"
          ? fauxToolCall("subagent", { task: "Inspect workspace", title: "Background worker", wake_on_completion: true })
          : fauxToolCall("run_durable_job", { job: "workspace-snapshot", wake_on_completion: true }), { stopReason: "toolUse" }),
        fauxAssistantMessage("Work in progress or worker complete."),
        fauxAssistantMessage("Work in progress or worker complete."),
        fauxAssistantMessage("Parent reacted to completion."),
      ]);
      const initial = await store.send(main.c, { content: "Start the work and react automatically when done.", requestId: `test-${kind}` });
      assert.equal((await store.settled(main.h, initial.id as number, 15000)).status, "done");
      const inputs = async () => (await store.entries(main.c, undefined, 100)).items.filter(e => e.kind === "pi.user" && JSON.stringify(e).includes("Fleet completion follow-up"));
      await until(async () => (await inputs()).length === 1);
      await until(async () => (await store.entries(main.c, undefined, 100)).items.filter(e => e.kind === "pi.assistant").length >= 3);
      if (kind === "subagent") assert.ok((await store.agents(main.row)).some(a => a.name === "Background worker"));
      assert.match(JSON.stringify(await inputs()), kind === "job" ? /check_durable_job/ : /conversationId/);
      await store.close();
      store = await t.open();
      main = await store.resolveAgent(session.id, "main");
      assert.equal((await inputs()).length, 1);
    } finally {
      await store.close();
      await t.cleanup();
    }
  });
}

test("agent archive: hide, cascade to subagents, unarchive, rename precedence, restart persistence", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Archive", cwd: t.work, model: faux });
    const main = await store.resolveAgent(session.id, "main");
    store.setAgentName(main.row, 1, "Lead");
    // One fork and one task-owned subagent under the main agent.
    await store.updateState(main.c, { increment: true });
    const entry = (await store.activeEntries(main.c)).at(-1)!;
    const fork = await store.fork(main.row, main.c, { entryId: entry.id, name: "branch" });
    installFaux(store.models).setResponses([
      fauxAssistantMessage(fauxToolCall("subagent", { task: "Inspect workspace.", title: "Worker" }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Child complete."),
      fauxAssistantMessage("Delegation complete."),
    ]);
    const sent = await store.send(main.c, { content: "Delegate this inspection.", requestId: "archive-child" });
    assert.equal((await store.settled(main.h, sent.id as number, 20000)).status, "done");
    const child = (await store.agents(main.row, "all")).find((agent) => agent.kind === "subagent");
    assert.ok(child, "subagent exists");

    // Archive the main agent: nothing is deleted, but it and everything it owns hide from the default list.
    const dbPath = session.dbPath;
    assert.deepEqual(await store.archiveAgent(main.row, main.c), { archived: 1 });
    assert.ok(existsSync(dbPath), "session database stays on disk");
    assert.deepEqual((await store.agents(main.row)).map((a) => a.id), []);
    const archived = await store.agents(main.row, "archived");
    const byId = (a: { id: number }, b: { id: number }) => a.id - b.id;
    assert.deepEqual(archived.sort(byId).map((a) => [a.id, a.name, a.archived, a.hiddenByCascade]), [
      [1, "Lead", true, undefined],
      [fork.id, "branch", undefined, true],
      [child.id, "Worker", undefined, true],
    ]);

    // Archived agents stay resolvable read-only, by id and by operator-assigned name...
    assert.equal((await store.resolveAgent(session.id, "lead")).c.id, 1);
    assert.equal((await store.resolveAgent(session.id, String(child.id))).c.id, child.id);
    // ...but cannot start new work until unarchived.
    await assert.rejects(() => store.assertAgentActive(main.row, 1), (e: Error & { code?: string }) => e.code === "archived");
    await assert.rejects(() => store.assertAgentActive(main.row, child.id), (e: Error & { code?: string }) => e.code === "archived");
    // Renaming an archived agent keeps operator precedence for the later unarchive.
    store.setAgentName(main.row, 1, "Lead Renamed");

    // Unarchive restores the agent and its cascade-hidden children with full history.
    assert.deepEqual(await store.unarchiveAgent(main.row, main.c), { unarchived: 1 });
    const restored = await store.agents(main.row);
    assert.deepEqual(restored.map((a) => a.id).sort((a, b) => a - b), [1, fork.id, child.id].sort((a, b) => a - b));
    assert.ok(restored.every((a) => !a.archived && !a.hiddenByCascade));
    assert.equal(restored.find((a) => a.id === 1)!.name, "Lead Renamed");
    assert.ok((await store.activeEntries(main.c)).length > 0, "history survives archiving");

    // Archive state persists across a store restart; rename precedence survives too.
    await store.archiveAgent(main.row, main.c);
    await store.close();
    store = await t.open();
    const reopened = store.resolveSession("archive");
    assert.deepEqual((await store.agents(reopened)).map((a) => a.id), []);
    assert.equal((await store.agents(reopened, "archived")).find((a) => a.id === 1)!.name, "Lead Renamed");
    await store.unarchiveAgent(reopened, (await store.resolveAgent(reopened.id, "1")).c);

    // Session archiving is the superset: it clears per-agent archive rows with the session.
    await store.archiveAgent(reopened, (await store.resolveAgent(reopened.id, "1")).c);
    await store.archive(reopened);
    const db = new DatabaseSync(store.catalogPath);
    assert.equal((db.prepare("SELECT count(*) as n FROM agent_archive WHERE sessionId=?").get(reopened.id) as { n: number }).n, 0);
    db.close();
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("background run_durable_job defaults to one queued completion follow-up turn", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Default wake", cwd: t.work, model: faux });
    let main = await store.resolveAgent(session.id, "main");
    installFaux(store.models).setResponses([
      fauxAssistantMessage(fauxToolCall("run_durable_job", { job: "workspace-snapshot" }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Work in progress or worker complete."),
      fauxAssistantMessage("Work in progress or worker complete."),
      fauxAssistantMessage("Default wake reacted to completion."),
    ]);
    const initial = await store.send(main.c, { content: "Run workspace-snapshot and react when it settles.", requestId: "default-wake" });
    assert.equal((await store.settled(main.h, initial.id as number, 15000)).status, "done");
    const followUps = async () => (await store.entries(main.c, undefined, 100)).items.filter(e => e.kind === "pi.user" && JSON.stringify(e).includes("Fleet completion follow-up"));
    await until(async () => (await followUps()).length === 1, 15000, "default follow-up");
    await until(async () => (await store.entries(main.c, undefined, 100)).items.filter(e => e.kind === "pi.assistant").length >= 3, 15000, "wake turn");
    // Crash recovery: the replayed run does not queue a second follow-up.
    await store.close();
    store = await t.open();
    main = await store.resolveAgent(session.id, "main");
    assert.equal((await followUps()).length, 1);
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("archiving an agent aborts its running work first (abort-then-archive)", async () => {
  const t = await tempStore();
  const store = await t.open();
  await installSafetyPack(store);
  try {
    const session = await store.create({ name: "Abort archive", cwd: t.work, model: faux });
    const main = await store.resolveAgent(session.id, "main");
    const sent = await store.send(main.c, { content: "!sleep 2; echo finished", requestId: "slow-archive" });
    await store.archiveAgent(main.row, main.c);
    const settled = await store.settled(main.h, sent.id as number, 20000);
    assert.notEqual(settled.status, "pending", "the running submission was aborted, not left running");
    assert.equal((await store.agents(main.row)).length, 0);
    assert.equal((await store.agents(main.row, "archived")).find((a) => a.id === 1)?.archived, true);
    // A fresh submission is refused with the archived fault until unarchive.
    await assert.rejects(() => store.assertAgentActive(main.row, 1), (e: Error & { code?: string }) => e.code === "archived");
    await store.unarchiveAgent(main.row, main.c);
  } finally {
    await store.close();
    await t.cleanup();
  }
});
test("wake_on_completion: false opts out of the completion follow-up", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Wake opt-out", cwd: t.work, model: faux });
    let main = await store.resolveAgent(session.id, "main");
    installFaux(store.models).setResponses([
      fauxAssistantMessage(fauxToolCall("run_durable_job", { job: "workspace-snapshot", wake_on_completion: false }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Run started in the background."),
    ]);
    const initial = await store.send(main.c, { content: "Run workspace-snapshot without waking me.", requestId: "wake-off" });
    assert.equal((await store.settled(main.h, initial.id as number, 15000)).status, "done");
    const runs = await jobs(store, session.id);
    const id = Object.values(runs.items).find(r => r.startedBy === "agent")?.id;
    assert.ok(id);
    await until(async () => (await jobs(store, session.id)).items[String(id!)]?.status === "completed", 15000, "run");
    await store.close();
    store = await t.open();
    main = await store.resolveAgent(session.id, "main");
    await main.h.waitForTask(id as never, ctx);
    const followUps = (await store.entries(main.c, undefined, 100)).items.filter(e => e.kind === "pi.user" && JSON.stringify(e).includes("Fleet completion follow-up"));
    assert.equal(followUps.length, 0, "opt-out queues no follow-up");
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("wait:true is synchronous and errors when combined with wake", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Wait exclusivity", cwd: t.work, model: faux });
    const main = await store.resolveAgent(session.id, "main");
    installFaux(store.models).setResponses([
      fauxAssistantMessage(fauxToolCall("run_durable_job", { job: "workspace-snapshot", wait: true }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Handled the wait error."),
    ]);
    const initial = await store.send(main.c, { content: "Run workspace-snapshot synchronously.", requestId: "wait-wake" });
    assert.equal((await store.settled(main.h, initial.id as number, 15000)).status, "done");
    const messages = (await store.entries(main.c, undefined, 100)).items.flatMap(e => e.model ?? []);
    const result = messages.find((m: { role?: string; toolName?: string }) => m.role === "toolResult" && m.toolName === "run_durable_job");
    assert.ok(result);
    assert.equal((result as { isError?: boolean }).isError, true);
    assert.match(JSON.stringify(result), /wake_on_completion requires a background job \(wait must be false\)/);
    assert.equal(Object.values((await jobs(store, session.id)).items).filter(r => r.startedBy === "agent").length, 0, "no run was started");
  } finally {
    await store.close();
    await t.cleanup();
  }
});

test("start_agent inherits configuration, validates overrides, and survives launcher cancellation", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const session = await store.create({ name: "Defaults", cwd: t.work, model: faux });
    const main = await store.resolveAgent(session.id, "main");
    const parent = await main.c.agent(ctx);
    const first = await store.startPeer(main.row, { from: 1, key: "defaults" });
    const peer = await store.resolveAgent(session.id, String(first.agentId));
    const config = await peer.c.agent(ctx);
    assert.equal(config.cwd, parent.cwd);
    assert.deepEqual(config.model, parent.model);
    assert.equal(config.thinkingLevel, parent.thinkingLevel);
    const explicit = await store.startPeer(main.row, { from: 1, key: "explicit", cwd: t.work, model: faux.modelId });
    assert.equal((await (await store.resolveAgent(session.id, String(explicit.agentId))).c.agent(ctx)).cwd, t.work);
    const count = (await store.agents(main.row)).length;
    await assert.rejects(() => store.startPeer(main.row, { from: 1, key: "bad-cwd", cwd: `${t.work}/missing-workspace` }));
    assert.equal((await store.agents(main.row)).length, count);
    const running = await store.send(peer.c, { content: "!sleep 2; echo independent", requestId: "peer-active" });
    const launcher = await store.send(main.c, { content: "!sleep 10", requestId: "launcher-active" });
    await store.abort(main.c, true);
    assert.notEqual((await store.settled(main.h, launcher.id as number, 15000)).status, "pending");
    assert.equal((await store.settled(peer.h, running.id as number, 15000)).status, "done");
  } finally { await store.close(); await t.cleanup(); }
});

test("start_agent receipts survive restart and preserve independent identities", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Peers", cwd: t.work, model: faux });
    const row = store.resolveSession(session.id);
    const input = { from: 1, key: "first", name: "same" };
    const first = await store.startPeer(row, input);
    assert.equal(first.status, "idle");
    assert.deepEqual(await store.startPeer(row, input), first);
    const second = await store.startPeer(row, { ...input, key: "second" });
    assert.notEqual(first.agentId, second.agentId);
    await assert.rejects(() => store.startPeer(row, { ...input, name: "changed" }), /Incompatible/);
    await store.close();
    store = await t.open();
    assert.deepEqual(await store.startPeer(store.resolveSession(session.id), input), first);
    installFaux(store.models).setResponses([fauxAssistantMessage("Peer complete.")]);
    const prompted = { from: 1, key: "prompt", prompt: "hello peer" };
    const accepted = await store.startPeer(store.resolveSession(session.id), prompted);
    assert.equal(accepted.status, "accepted");
    assert.ok(accepted.submissionId);
    const completedPeer = await store.resolveAgent(session.id, String(accepted.agentId));
    assert.equal((await store.settled(completedPeer.h, accepted.submissionId as number, 15000)).status, "done");
    const beforeReplay = await store.entries(completedPeer.c, undefined, 100);
    assert.deepEqual(await store.startPeer(store.resolveSession(session.id), prompted), accepted);
    assert.deepEqual(await store.entries(completedPeer.c, undefined, 100), beforeReplay);
    await assert.rejects(() => store.startPeer(store.resolveSession(session.id), { from: 1, key: "bad", model: "not-a-model" }), /model/i);
    const source = await store.resolveAgent(session.id, "main");
    await source.c.commit(async (tx) => { (await tx.doc(AgentDoc, source.c.id)).tools = ["read", "start_agent"]; }, ctx);
    const restricted = await store.startPeer(source.row, { from: 1, key: "restricted" });
    const restrictedAgent = await store.resolveAgent(session.id, String(restricted.agentId));
    const restrictedDetail = await store.agentDetail(source.row, restrictedAgent.c);
    assert.ok(!restrictedDetail.tools.some((tool) => tool.name === "bash" && tool.offered));
    await store.configure(source.row, source.c, { readOnly: true });
    await assert.rejects(() => store.startPeer(source.row, { from: 1, key: "forbidden" }), /not permitted/);
    const detail = await store.agentDetail(source.row, source.c);
    assert.ok(!detail.tools.some((tool) => tool.name === "start_agent" && tool.offered));
    await store.close();
    store = await t.open();
    const reopened = await store.resolveAgent(session.id, "main");
    const reconciled = await store.agentDetail(reopened.row, reopened.c);
    assert.ok(!reconciled.tools.some((tool) => tool.name === "start_agent" && tool.offered));
    await assert.rejects(() => store.startPeer(reopened.row, { from: 1, key: "after-reconciliation" }), /not permitted/);
  } finally { await store.close(); await t.cleanup(); }
});

test("start_agent tool creates a visible persistent peer and survives parent archive", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const session = await store.create({ name: "Tool peers", cwd: t.work, model: faux });
    const main = await store.resolveAgent(session.id, "main");
    installFaux(store.models).setResponses([
      fauxAssistantMessage(fauxToolCall("start_agent", { name: "Independent" }), { stopReason: "toolUse" }),
      fauxAssistantMessage(fauxToolCall("start_agent", { name: "Independent" }), { stopReason: "toolUse" }),
      fauxAssistantMessage("Created peers."),
    ]);
    const sent = await store.send(main.c, { content: "Create a persistent peer", requestId: "peer-tool" });
    assert.equal((await store.settled(main.h, sent.id as number, 15000)).status, "done");
    const peers = (await store.agents(main.row)).filter(a => a.id !== 1);
    assert.equal(peers.length, 2);
    assert.notEqual(peers[0].id, peers[1].id);
    assert.equal(peers[0].name, "Independent");
    const messages = (await store.entries(main.c, undefined, 100)).items.flatMap(e => e.model ?? []);
    const result = messages.find((m: { role?: string; toolName?: string }) => m.role === "toolResult" && m.toolName === "start_agent");
    assert.ok(result);
    assert.notEqual((result as { isError?: boolean }).isError, true);
    await store.archiveAgent(main.row, main.c);
    assert.equal((await store.agents(main.row)).some(a => a.id === peers[0].id), true);
  } finally { await store.close(); await t.cleanup(); }
});

 test("start_agent retries interrupted submission without duplicating peer", async () => {
  const t = await tempStore();
  let store = await t.open();
  try {
    const session = await store.create({ name: "Interrupted peers", cwd: t.work, model: faux });
    const input = { from: 1, key: "interrupted", prompt: "hello" };
    const send = store.send;
    store.send = async () => { throw new Error("injected submission failure"); };
    await assert.rejects(() => store.startPeer(store.resolveSession(session.id), input), /injected/);
    assert.equal((await store.agents(store.resolveSession(session.id))).length, 2);
    store.send = send;
    await store.close();
    store = await t.open();
    const accepted = await store.startPeer(store.resolveSession(session.id), input);
    assert.equal(accepted.status, "accepted");
    assert.ok(accepted.submissionId);
    assert.deepEqual(await store.startPeer(store.resolveSession(session.id), input), accepted);
    assert.equal((await store.agents(store.resolveSession(session.id))).length, 2);
  } finally { await store.close(); await t.cleanup(); }
});
