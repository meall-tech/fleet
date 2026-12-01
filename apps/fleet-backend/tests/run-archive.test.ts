// Durable run archive lifecycle on a disposable faux core: filtered listings, idempotent
// archive/restore, transitive worker archival, unauthorized/invalid requests and persistence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { JobRun, JobRunsDoc } from "../../fleet-sdk/src/jobs.js";
import { DpiClient } from "../../fleet-sdk/src/client.js";
import { DpiError } from "../../fleet-sdk/src/errors.js";
import { bootServer, faux, newToken, tempStore, until } from "./helpers.js";

async function seededCore() {
  const t = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(t.root, "home"), startDirs: t.work, token });
  const client = new DpiClient(server.base, token);
  const session = await client.createSession({ name: "Runs", cwd: t.work, model: faux }, "runs-seed");
  const route = `/v1/sessions/${session.id}/agents/main`;
  const launch = async (job: string, input: Record<string, unknown>, key: string) =>
    (await (await fetch(`${server.base}${route}/jobs`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": key },
      body: JSON.stringify({ job, input }),
    })).json()) as { taskId: number };
  // change-watch runs in the background and stays active long enough to archive mid-flight.
  const active = await launch("change-watch", { checks: 2, interval_seconds: 2 }, "run-active");
  return { t, server, client, token, session, route, active };
}

const runsOf = async (client: DpiClient, session: { id: string }, filter: "active" | "archived" | "all") =>
  (await client.agent(session.id, "main").runs(filter)) as JobRun[];

test("run archive hides a terminal run from active listings, persists across restart and restores", async () => {
  const { t, server, client, token, session } = await seededCore();
  try {
    // Wait until the short run is terminal, then archive it.
    await until(async () => (await runsOf(client, session, "active")).some((run) => run.status === "completed"));
    const terminal = (await runsOf(client, session, "active")).find((run) => run.status === "completed")!;
    assert.deepEqual(await client.agent(session.id, "main").archiveRun(terminal.id), { archived: terminal.id });
    // Idempotent: the same request again reports the already-archived run without side effects.
    assert.deepEqual(await client.agent(session.id, "main").archiveRun(terminal.id), { archived: terminal.id, idempotent: true });
    const active = await runsOf(client, session, "active");
    assert.ok(!active.some((run) => run.id === terminal.id), "an archived run disappears from normal listings");
    const archived = await runsOf(client, session, "archived");
    assert.deepEqual(archived.map((run) => run.id), [terminal.id], "the archive view shows it");
    const all = await runsOf(client, session, "all");
    const kept = all.find((run) => run.id === terminal.id)!;
    assert.equal(kept.status, "completed", "history and results stay readable in the archive");
    assert.ok(kept.phases.length > 0, "phase records are retained, nothing is deleted");
    // Archived runs refuse mutations: approval against an archived run is a 409.
    await assert.rejects(
      () => client.agent(session.id, "main").approveJob(terminal.id, true),
      (e: DpiError) => e.code === "archived",
    );
    // Work started while the archive holds must not leak into the hidden run's tree, and the
    // archived run must not resurface through later activity.
    const later = await client.agent(session.id, "main").startJob("change-watch", { checks: 2, interval_seconds: 2 });
    await until(async () => (await runsOf(client, session, "active")).some((run) => run.id === later.taskId), 20000, "the later run appearing");
    assert.ok((await runsOf(client, session, "active")).every((run) => run.id !== terminal.id), "the archived run stays hidden while later work runs");
    // Restart: the archive registry is persisted in the session catalog and must survive a full
    // server stop/restart, with the run still hidden from normal queries after replay.
    await server.stop();
    await server.start();
    const restarted = new DpiClient(server.base, token);
    const archivedAfterRestart = await runsOf(restarted, session, "archived");
    assert.deepEqual(archivedAfterRestart.map((run) => run.id), [terminal.id], "the archive registry replays across restart");
    assert.ok(!(await runsOf(restarted, session, "active")).some((run) => run.id === terminal.id), "the restarted server still hides the run from normal queries");
    await assert.rejects(
      () => restarted.agent(session.id, "main").approveJob(terminal.id, true),
      (e: DpiError) => e.code === "archived",
      "archived mutations stay refused after restart",
    );
    // Restore (on the restarted server): the run returns to the active tree.
    assert.deepEqual(await restarted.agent(session.id, "main").unarchiveRun(terminal.id), { unarchived: terminal.id });
    assert.deepEqual(await restarted.agent(session.id, "main").unarchiveRun(terminal.id), { unarchived: terminal.id, idempotent: true });
    assert.ok((await runsOf(restarted, session, "active")).some((run) => run.id === terminal.id), "restored run is back after restart");
    assert.deepEqual(await runsOf(restarted, session, "archived"), [], "the archive view is empty after restore");
  } finally {
    await server.stop();
    await t.cleanup();
  }
});

test("archiving an active run stops its worker and hides it transitively", async () => {
  const { t, server, client, token, session, route } = await seededCore();
  try {
    // release-check owns a worker conversation for its gather phase and then waits in approval:
    // exactly the active-work case the archive policy must handle.
    const launched = await (await fetch(`${server.base}${route}/jobs`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": "run-release" },
      body: JSON.stringify({ job: "release-check", input: {} }),
    })).json() as { taskId: number };
    let workerId: number | undefined;
    await until(async () => {
      const doc = await client.agent(session.id, "main").doc<JobRunsDoc>("demo.job-runs");
      const run = doc.value.items[String(launched.taskId)];
      workerId = run?.childConversationId;
      return workerId !== undefined && (run?.status === "running" || run?.status === "waiting");
    }, 30000, "the run reaching an active phase with a worker");
    assert.ok(workerId !== undefined && (workerId as number) > 0);
    assert.deepEqual(await client.agent(session.id, "main").archiveRun(launched.taskId), { archived: launched.taskId });
    await until(async () => {
      const agents = await client.session(session.id).agents("all");
      const worker = agents.find((a) => a.id === workerId);
      return worker?.archived === true;
    }, 20000, "worker archival after run archive");
    const activeAfter = await runsOf(client, session, "active");
    assert.ok(!activeAfter.some((run) => run.id === launched.taskId), "the active run leaves the normal tree");
    // Restore brings the run and its worker back; the independently archived stay archived.
    await client.agent(session.id, "main").unarchiveRun(launched.taskId);
    await until(async () => {
      const agents = await client.session(session.id).agents("all");
      const worker = agents.find((a) => a.id === workerId);
      return !!(worker && !worker.archived && !worker.hiddenByCascade);
    }, 20000, "worker restored with its run");
    const all = await runsOf(client, session, "all");
    assert.ok(all.some((run) => run.id === launched.taskId), "history stays readable after restore");
  } finally {
    await server.stop();
    await t.cleanup();
  }
});

test("unauthorized and invalid run-archive requests are rejected without state changes", async () => {
  const { t, server, client, token, session, active } = await seededCore();
  try {
    const base = `${server.base}/v1/sessions/${session.id}/agents/main/runs`;
    const anon = await fetch(`${base}/${active.taskId}/archive`, { method: "POST" });
    assert.equal(anon.status, 401, "run archive requires the device token");
    const wrongToken = await fetch(`${base}/${active.taskId}/archive`, {
      method: "POST", headers: { authorization: "Bearer nope" },
    });
    assert.equal(wrongToken.status, 401);
    const badId = await fetch(`${base}/nope/archive`, {
      method: "POST", headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(badId.status, 400, "run ids must be integers");
    const missing = await fetch(`${base}/424242/archive`, {
      method: "POST", headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(missing.status, 404, "an unknown run is a not-found, not a silent archive");
    const badFilter = await fetch(`${base}?filter=sometimes`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(badFilter.status, 400);
    // The failed requests changed nothing.
    assert.ok((await runsOf(client, session, "active")).some((run) => run.id === active.taskId));
  } finally {
    await server.stop();
    await t.cleanup();
  }
});

test("restoring a run keeps independently archived descendants archived", async () => {
  const { t, server, client, token, session, route } = await seededCore();
  try {
    const launched = await (await fetch(`${server.base}${route}/jobs`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": "run-descendant" },
      body: JSON.stringify({ job: "release-check", input: {} }),
    })).json() as { taskId: number };
    let workerId: number | undefined;
    await until(async () => {
      const doc = await client.agent(session.id, "main").doc<JobRunsDoc>("demo.job-runs");
      const run = doc.value.items[String(launched.taskId)];
      workerId = run?.childConversationId;
      return workerId !== undefined && run?.status === "waiting";
    }, 30000, "the run's worker reaching its approval wait");
    assert.ok(workerId !== undefined);
    // A fork of the worker is a descendant of the run. Archive it directly (agent archive),
    // independently of the run.
    const entries = await client.agent(session.id, workerId!).entries({ scope: "active" });
    const entryId = entries.items.at(-1)!.id;
    const fork = await client.agent(session.id, workerId!).fork({ entryId, name: "branch" });
    assert.deepEqual(await client.agent(session.id, fork.id).archive(), { archived: fork.id });
    // Now archive the whole run: the worker stops and is archived transitively.
    assert.deepEqual(await client.agent(session.id, "main").archiveRun(launched.taskId), { archived: launched.taskId });
    await until(async () => {
      const agents = await client.session(session.id).agents("all");
      return agents.find((a) => a.id === workerId)?.archived === true;
    }, 20000, "worker archival");
    assert.ok(!(await runsOf(client, session, "active")).some((run) => run.id === launched.taskId));
    // Restore the run: the worker returns, but the independently archived fork stays archived.
    assert.deepEqual(await client.agent(session.id, "main").unarchiveRun(launched.taskId), { unarchived: launched.taskId });
    await until(async () => {
      const agents = await client.session(session.id).agents("all");
      const worker = agents.find((a) => a.id === workerId);
      return !!(worker && !worker.archived && !worker.hiddenByCascade);
    }, 20000, "worker restored with its run");
    const agents = await client.session(session.id).agents("all");
    const forkAfter = agents.find((a) => a.id === fork.id);
    assert.equal(forkAfter?.archived, true, "the independently archived descendant stays archived");
    assert.ok(forkAfter?.hiddenByCascade !== true, "it is not merely cascade-hidden; its own archive row survived");
    // And its explicit archive still restores on its own.
    assert.deepEqual(await client.agent(session.id, fork.id).unarchive(), { unarchived: fork.id });
    assert.ok((await client.session(session.id).agents()).some((a) => a.id === fork.id));
  } finally {
    await server.stop();
    await t.cleanup();
  }
});
