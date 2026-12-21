import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { JobRunsDoc } from "../../fleet-sdk/src/jobs.js";
import { DpiClient } from "../../fleet-sdk/src/client.js";
import { DpiError } from "../../fleet-sdk/src/errors.js";
import { agentSafetyArchive, bootServer, faux, newToken, tempStore, until } from "./helpers.js";

test("REST v1: auth, sessions, agents, messages, waits, idempotency, errors", async () => {
  const t = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(t.root, "home"), startDirs: t.work, token, name: "api-box" });
  try {
    // Auth: healthz is open, /v1 needs the token in Authorization or X-Fleet-Token.
    // #193: healthz also reports the Fleet release version.
    const health = await (await fetch(`${server.base}/healthz`)).json();
    assert.equal(health.ok, true);
    assert.match(health.version, /^\d+\.\d+\.\d+$/);
    const anon = await fetch(`${server.base}/v1/device`);
    assert.equal(anon.status, 401);
    assert.equal((await anon.json()).error.code, "unauthorized");
    assert.equal((await fetch(`${server.base}/v1/device`, { headers: { authorization: "Bearer wrong" } })).status, 401);
    assert.equal((await fetch(`${server.base}/v1/device`, { headers: { "x-fleet-token": token } })).status, 200);

    const client = new DpiClient(server.base, token);
    const info = await client.device();
    assert.equal(info.name, "api-box");
    assert.equal(info.apiVersion, 1);
    // The agent-safety pack ships like every other pack: install it, then it is available per agent.
    assert.equal(info.packs?.some((pack) => pack.id === "fleet-agent-safety"), false, "nothing is installed before installation");
    const installedSafety = await client.installPack(new Uint8Array(await agentSafetyArchive()));
    assert.equal(installedSafety.activation, "agent");
    const safetyPack = (await client.device()).packs?.find((pack) => pack.id === "fleet-agent-safety");
    assert.equal(safetyPack?.activation, "agent");
    assert.equal(safetyPack?.active, undefined, "agent packs have per-agent state, not global core state");
    assert.deepEqual(info.startDirs, [t.work]);
    assert.equal(info.models[0].id, "echo");
    await assert.rejects(() => new DpiClient(server.base, "x".repeat(40)).device(), (e: DpiError) => e.code === "unauthorized");

    // Directory browsing.
    assert.deepEqual((await client.dirs()).dirs.map((d) => d.path), [t.work]);
    assert.deepEqual((await client.dirs(t.work)).dirs.map((d) => d.name), ["project"]);
    await assert.rejects(() => client.dirs(join(t.work, "nope")), (e: DpiError) => e.code === "not_found");

    // Sessions: create (idempotent), validation, rename, name addressing.
    await assert.rejects(() => client.createSession({ name: "x", cwd: "/definitely/missing", model: faux }), (e: DpiError) => e.code === "invalid");
    const key = "create-1";
    const s1 = await client.createSession({ name: "Alpha", cwd: t.work, model: faux }, key);
    const s1again = await client.createSession({ name: "Alpha", cwd: t.work, model: faux }, key);
    assert.equal(s1again.id, s1.id);
    assert.equal((await client.sessions()).length, 1);
    await client.createSession({ name: "Twin", cwd: t.work, model: faux });
    await client.createSession({ name: "twin", cwd: t.work, model: faux });
    await assert.rejects(() => client.session("twin").get(), (e: DpiError) => e.code === "ambiguous");
    assert.equal((await client.session("alpha").get()).id, s1.id);
    assert.equal((await client.session(s1.id).rename("Alpha Prime")).name, "Alpha Prime");

    // Messages: queued, wait for an answer, then the one-request client.
    const main = client.agent("Alpha Prime", "main");
    const queued = await main.send("hello", "followUp", "req-1");
    assert.equal(queued.status, "queued");
    const settled = await client.session(s1.id).submission(queued.submissionId, 15000);
    assert.equal(settled.status, "done");
    assert.equal(settled.status === "done" && settled.answer.text, "Echo: hello");
    const again = await main.send("hello", "followUp", "req-1");
    assert.equal(again.submissionId, queued.submissionId, "same requestId returns the same submission");
    const once = await main.send("ping", "followUp", "req-2", 15000);
    assert.equal(once.status === "done" && once.answer.text, "Echo: ping");

    // A slow tool: waitMs timeout returns pending, work continues; reject-if-busy answers 409.
    const slow = await main.send("!sleep 2; echo finished", "followUp", "req-3", 300);
    assert.equal(slow.status, "pending");
    await assert.rejects(() => main.send("not now", "reject", "req-4"), (e: DpiError) => e.code === "busy" && e.status === 409);
    const steer = await main.send("steer this", "steer", "req-5");
    assert.equal(steer.status, "queued");
    const finished = await client.session(s1.id).submission(slow.submissionId, 20000);
    assert.equal(finished.status, "done");
    const md = await main.transcript("markdown");
    assert.match(md.text!, /`bash` done\n\n```\nfinished/);
    assert.match(md.text!, /Echo: steer this/);

    // Agents: rename, create, fork, config, name resolution.
    await main.rename("Lead");
    assert.equal((await client.agent(s1.id, "lead").get()).id, 1);
    const entries = await main.entries({ scope: "active" });
    const firstAnswer = entries.items.find((e) => e.kind === "pi.assistant")!;
    const fork = await main.fork({ entryId: firstAnswer.id, name: "branch" });
    assert.equal(fork.kind, "fork");
    assert.equal(fork.parentId, 1);
    const reviewer = await client.session(s1.id).createAgent({ name: "reviewer" });
    assert.equal(reviewer.kind, "root");
    const detail = await client.agent(s1.id, "reviewer").get();
    assert.ok(detail.tools.some((tool) => tool.name === "bash"));
    assert.ok(detail.tools.some((tool) => tool.name === "read_state" && tool.offered));
    assert.equal(detail.config.model?.modelId, "echo");
    const config = await client.agent(s1.id, "reviewer").configure({ thinkingLevel: "high", instructions: "Be brief." });
    assert.equal(config.thinkingLevel, "high");
    await assert.rejects(() => client.agent(s1.id, "reviewer").configure({ thinkingLevel: "max" as never }), (e: DpiError) => e.code === "invalid");
    await assert.rejects(() => client.agent(s1.id, "nobody").get(), (e: DpiError) => e.code === "not_found");
    const agents = await client.session(s1.id).agents();
    assert.deepEqual(agents.map((a) => a.name).sort(), ["Lead", "branch", "reviewer"]);

    // Core capabilities are built in, not a switchable Workspace pack.
    const before = await main.extensions();
    assert.deepEqual(before.builtIn, ["coding-tools"]);
    assert.deepEqual(before.extensions.map((extension) => extension.name), ["system-prompts", "jev-damage-control"]);
    assert.equal((await main.get()).tools.some((tool) => tool.name === "read_state"), true);
    assert.equal((await client.device()).packs?.some((pack) => pack.id === "fleet-workspace"), false);
    const both = await main.setPack("fleet-agent-safety", true);
    assert.equal(both.packs.find((pack) => pack.id === "fleet-agent-safety")?.active, true);
    const enabled = (result: typeof both, name: string) => result.extensions.find((extension) => extension.name === name)?.enabled;
    assert.equal(enabled(both, "system-prompts"), true);
    assert.equal(enabled(both, "jev-damage-control"), true);
    const partial = await main.setExtension({ name: "jev-damage-control", enabled: false });
    assert.equal(partial.packs.find((pack) => pack.id === "fleet-agent-safety")?.active, false);
    assert.equal(partial.packs.find((pack) => pack.id === "fleet-agent-safety")?.partial, true);
    assert.equal(partial.extensions.find((extension) => extension.name === "jev-damage-control")?.enabled, false);
    const restoredSafety = await main.setPack("fleet-agent-safety", true);
    assert.equal(restoredSafety.packs.find((pack) => pack.id === "fleet-agent-safety")?.active, true);
    assert.equal(enabled(restoredSafety, "system-prompts"), true);
    assert.equal(enabled(restoredSafety, "jev-damage-control"), true);
    const safetyOff = await main.setPack("fleet-agent-safety", false);
    assert.equal(safetyOff.packs.find((pack) => pack.id === "fleet-agent-safety")?.active, false);
    assert.equal(safetyOff.extensions.find((extension) => extension.name === "system-prompts")?.enabled, false);
    assert.equal(safetyOff.extensions.find((extension) => extension.name === "jev-damage-control")?.enabled, false);
    assert.ok((await main.get()).tools.some((tool) => tool.name === "read_state" && tool.offered));
    assert.ok((await main.jobs()).every((job) => job.packId === undefined));
    // Durable jobs: definitions on the device, a run started by a client, then one started by the agent's tool.
    assert.deepEqual((await main.jobs()).map((j) => j.id), ["workspace-snapshot", "release-check", "change-watch"]);
    const runs = async () => (await main.doc<JobRunsDoc>("demo.job-runs")).value.items;
    const job = await main.startJob("workspace-snapshot");
    await until(async () => (await runs())[job.taskId]?.status === "completed", 15000, "job");
    assert.equal((await runs())[job.taskId].version, 1);
    await assert.rejects(() => main.startJob("workspace-snapshot", { depth: 2 }), (e: DpiError) => e.code === "invalid" && /no input depth/.test(e.message));
    assert.ok((await main.entries({ scope: "all" })).items.some((e) => e.kind === "demo.job" && (e.data as { taskId: number }).taskId === job.taskId));
    // The newest result of a tool, as text (entries come newest first).
    const toolText = async (name: string) => {
      const entry = (await main.entries({ scope: "all" })).items.find(
        (e) => e.kind === "pi.tool-result" && (e.model?.[0] as { toolName?: string } | undefined)?.toolName === name,
      );
      return ((entry?.model?.[0] as { content?: { text?: string }[] } | undefined)?.content ?? []).map((c) => c.text ?? "").join("");
    };
    assert.equal((await main.send("jobs?", "followUp", "list-jobs", 20000)).status, "done");
    assert.match(await toolText("list_durable_jobs"), new RegExp(`"taskId":${job.taskId}`), "list_durable_jobs exposes run ids");
    // run_durable_job returns at once; the run continues in the background and check_durable_job reports it.
    assert.equal((await main.send('job: workspace-snapshot {"path":"."}', "followUp", "run-job", 30000)).status, "done");
    assert.match(await toolText("run_durable_job"), /check_durable_job/);
    const byTool = async () => Object.values(await runs()).find((r) => r.startedBy === "agent");
    await until(async () => (await byTool())?.status === "completed", 15000, "agent-started run");
    const agentRun = (await byTool())!;
    assert.ok(agentRun.toolCallId);
    assert.equal(agentRun.run, 2);
    assert.equal(agentRun.background, true);
    assert.equal((await main.send(`check: ${agentRun.id}`, "followUp", "check-job", 20000)).status, "done");
    const checked = JSON.parse(await toolText("check_durable_job")) as { status: string; phases: { steps?: string[] }[] };
    assert.equal(checked.status, "completed");
    assert.ok(checked.phases[0].steps?.some((s) => s.includes("git status --short")));
    await main.send("check: nope-job", "followUp", "check-missing", 20000);
    assert.match(await toolText("check_durable_job"), /No run of nope-job/);

    // search_history finds an earlier tool call by name, and pages.
    await main.send("search: workspace-snapshot", "followUp", "search-1", 20000);
    const searched = (await main.entries({ scope: "all" })).items.find((e) => e.kind === "pi.tool-result" && JSON.stringify(e.model).includes("next_offset"));
    assert.ok(searched, "search_history result");
    assert.match(JSON.stringify(searched!.model), /run_durable_job/);

    // There is no simulated notification tool, and core cannot be disabled through optional APIs.
    assert.ok(!(await main.get()).tools.some((tool) => tool.name === "ping_on_call_engineer" || tool.name === "ping_user"));
    const page = await main.send("page: checkout is failing", "followUp", "page-1", 20000);
    assert.equal(page.status === "done" && page.answer.text, "Echo: page: checkout is failing");
    await assert.rejects(() => main.setPack("fleet-workspace", false), (e: DpiError) => e.code === "invalid");
    await assert.rejects(() => main.setExtension({ name: "coding-tools", enabled: false }), (e: DpiError) => e.code === "invalid");
    // Compaction thresholds per session.
    const compaction = await client.request<{ reserveTokens: number }>("PATCH", `/v1/sessions/${s1.id}/compaction`, { reserveTokens: 20000 });
    assert.equal(compaction.reserveTokens, 20000);
    assert.equal((await client.session(s1.id).get()).compaction?.reserveTokens, 20000);
    await assert.rejects(() => client.request("PATCH", `/v1/sessions/${s1.id}/compaction`, { backgroundTokens: -1 }), (e: DpiError) => e.code === "invalid");
    // Read only filters the agent's tools: the ones that write leave its requests.
    assert.equal((await main.configure({ readOnly: true })).readOnly, true);
    const readOnly = await main.get();
    assert.equal(readOnly.tools.find((t) => t.name === "bash")?.offered, false);
    assert.equal(readOnly.tools.find((t) => t.name === "read")?.offered, true);
    assert.equal((await main.configure({ readOnly: false })).readOnly, false);
    const state = await main.updateState<{ revision: number }>({ increment: true });
    assert.ok(state.revision >= 1);
    assert.equal(((await client.deviceDoc<{ counter: number }>("app.shared-state")).value).counter, 1);
    assert.ok((await client.session(s1.id).tasks("terminal")).length > 0);

    // Compact, reset, abort, archive.
    await main.reset("handoff note");
    const afterReset = await main.entries({ scope: "active" });
    assert.ok(afterReset.items.some((e) => e.kind === "pi.reset"));
    assert.deepEqual(await main.abort(), { ok: true });
    const archived = await client.session("Twin").archive().catch((e: DpiError) => e);
    assert.ok(archived instanceof DpiError && archived.code === "ambiguous");
    const tree = await client.tree();
    await client.session(tree.sessions.find((s) => s.name === "Twin")!.id).archive();
    assert.equal((await client.sessions()).length, 2);

    // Unknown routes and bad JSON use the error envelope.
    const nf = await fetch(`${server.base}/v1/nope`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(nf.status, 404);
    const bad = await fetch(`${server.base}/v1/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{nope",
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, "invalid");
  } finally {
    await server.stop();
    await t.cleanup();
  }
});

test("concurrent idempotency keys admit one session and one job; invalid revisions never mutate state", async () => {
  const t = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(t.root, "home"), startDirs: t.work, token });
  try {
    const client = new DpiClient(server.base, token);
    const sessions = await Promise.all(Array.from({ length: 12 }, () =>
      client.createSession({ name: "Concurrent", cwd: t.work, model: faux }, "concurrent-session")));
    assert.equal(new Set(sessions.map((session) => session.id)).size, 1);
    assert.equal((await client.sessions()).length, 1);
    const session = sessions[0];
    const route = `/v1/sessions/${session.id}/agents/main`;
    const postJob = () => fetch(`${server.base}${route}/jobs`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": "concurrent-job" },
      body: JSON.stringify({ job: "change-watch", input: { checks: 20, interval_seconds: 60 } }),
    });
    const responses = await Promise.all(Array.from({ length: 12 }, postJob));
    assert.ok(responses.every((response) => response.status === 201));
    assert.equal(responses.filter((response) => response.headers.get("Idempotent-Replay") === "true").length, 11);
    const runs = await Promise.all(responses.map((response) => response.json() as Promise<{ taskId: number }>));
    assert.equal(new Set(runs.map((run) => run.taskId)).size, 1);
    const doc = await client.agent(session.id, "main").doc<JobRunsDoc>("demo.job-runs");
    assert.equal(Object.keys(doc.value.items).length, 1);
    await assert.rejects(
      () => client.createSession({ name: "Wrong route", cwd: t.work, model: faux }, "concurrent-job"),
      (error: DpiError) => error.code === "invalid",
    );
    await assert.rejects(
      () => client.createSession({ name: "Invalid", cwd: "/definitely/missing", model: faux }, "retry-failed"),
      (error: DpiError) => error.code === "invalid",
    );
    await client.createSession({ name: "Retry", cwd: t.work, model: faux }, "retry-failed");

    const before = await client.deviceDoc("app.shared-state");
    for (const expectedRevision of ["0", null, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      await assert.rejects(
        () => client.request("POST", `${route}/state`, { operation: "increment", path: "/counter", value: 1, expectedRevision }),
        (error: DpiError) => error.code === "invalid",
      );
    }
    assert.deepEqual(await client.deviceDoc("app.shared-state"), before);
    await client.agent(session.id, "main").abort(true);
  } finally {
    await server.stop();
    await t.cleanup();
  }
});
test("max-turns continues unanswered runs without an input and rejects busy continuations", async () => {
  const t = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(t.root, "home"), startDirs: t.work, token });
  try {
    const client = new DpiClient(server.base, token);
    const session = await client.createSession({ name: "Limited", cwd: t.work, model: faux });
    const agent = client.agent(session.id, "main");
    await agent.configure({ maxTurns: 1 });

    const submitted = await agent.send("!echo tool-ran", "followUp", "max-turn-run");
    const failed = await client.session(session.id).submission(submitted.submissionId, 15000);
    assert.equal(failed.status, "unanswered");
    assert.equal(failed.status === "unanswered" && failed.reason, "turn_limit");
    const afterTool = await agent.entries({ scope: "all" });
    assert.ok(afterTool.items.some((entry) =>
      entry.kind === "pi.tool-result" &&
      (entry.model?.[0] as { toolName?: string } | undefined)?.toolName === "bash",
    ), "the tool result is committed before the turn limit failure");

    const beforeContinue = afterTool.items.filter((entry) => entry.kind === "pi.user").length;
    const continued = await agent.continue("continue-once");
    assert.equal(continued.status, "queued");
    const finished = await client.session(session.id).submission(continued.submissionId, 15000);
    assert.equal(finished.status, "done");
    assert.equal((await agent.entries({ scope: "all" })).items.filter((entry) => entry.kind === "pi.user").length, beforeContinue, "continue adds no user message");
    assert.equal((await agent.continue("continue-once")).submissionId, continued.submissionId, "continue is idempotent");

    const busy = await agent.send("!sleep 2; echo finished", "followUp", "busy-turn");
    await assert.rejects(() => agent.continue("continue-while-busy"), (error: DpiError) => error.code === "busy" && error.status === 409);
    assert.equal((await client.session(session.id).submission(busy.submissionId, 15000)).status, "unanswered");
  } finally {
    await server.stop();
    await t.cleanup();
  }
});

test("agent archive API: archived filter, archived fault, unknown agent 404, session archive superset", async () => {
  const t = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(t.root, "home"), startDirs: t.work, token });
  try {
    const client = new DpiClient(server.base, token);
    const s = await client.createSession({ name: "Archive", cwd: t.work, model: faux });
    const main = client.agent(s.id, "main");
    await main.rename("Lead");
    await main.send("hello", "followUp", "archive-hello", 15000);
    const entry = (await main.entries({ scope: "active" })).items.filter((e) => e.kind === "pi.assistant").at(-1)!.id;
    const fork = await main.fork({ entryId: entry, name: "branch" });
    const reviewer = await client.session(s.id).createAgent({ name: "reviewer" });

    // Archive a root agent; it leaves the default list and shows up in the archived filter.
    assert.deepEqual(await client.agent(s.id, "reviewer").archive(), { archived: reviewer.id });
    assert.deepEqual((await client.session(s.id).agents()).map((a) => a.id).sort(), [1, fork.id].sort((x, y) => x - y));
    const archived = await client.session(s.id).agents("archived");
    assert.deepEqual(archived.map((a) => [a.id, a.name, a.archived]), [[reviewer.id, "reviewer", true]]);
    assert.equal((await client.session(s.id).agents("all")).length, 3);

    // Archived agents stay resolvable read-only, but new work is refused with a distinct fault.
    const detail = await client.agent(s.id, "reviewer").get();
    assert.equal(detail.id, reviewer.id);
    await assert.rejects(() => client.agent(s.id, "reviewer").send("nope"), (e: DpiError) => e.code === "archived" && e.status === 409);
    await assert.rejects(() => client.agent(s.id, "nobody").archive(), (e: DpiError) => e.code === "not_found" && e.status === 404);

    // Unarchive restores the agent; rename precedence applies to archived agents too.
    await client.agent(s.id, reviewer.id).rename("Reviewer Prime");
    assert.deepEqual(await client.agent(s.id, reviewer.id).unarchive(), { unarchived: reviewer.id });
    assert.equal((await client.session(s.id).agents()).find((a) => a.id === reviewer.id)!.name, "Reviewer Prime");

    // Cascade: archiving the main agent hides its forks until it is unarchived.
    await client.agent(s.id, "main").archive();
    assert.deepEqual((await client.session(s.id).agents()).map((a) => a.id), [reviewer.id]);
    const hidden = await client.session(s.id).agents("archived");
    assert.equal(hidden.find((a) => a.id === fork.id)?.hiddenByCascade, true);
    await client.agent(s.id, "main").unarchive();
    assert.ok((await client.session(s.id).agents()).some((a) => a.id === fork.id));

    // Whole-session archive still works and supersedes per-agent archive rows.
    await client.agent(s.id, reviewer.id).archive();
    await client.session(s.id).archive();
    assert.equal((await client.sessions()).length, 0);
  } finally {
    await server.stop();
    await t.cleanup();
  }
});
