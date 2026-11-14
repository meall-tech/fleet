import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { defineExtension } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { JevAnswer } from "../src/jev.js";
import { SqliteCredentialStore } from "../src/credential-store.js";
import { ProactiveOps } from "../src/proactive.js";
import { createDeployTask, Deploys } from "../src/proactive-harness.js";
import { faux, tempStore, until } from "./helpers.js";

const answer = async (): Promise<Record<string, JevAnswer>> => ({
  verdict: { type: "choice", choice: "normal", confidence: 1, probabilities: { normal: 1, suspicious: 0, incident: 0 } },
  impact: { type: "noul", noul: 0 },
});

const logEntry = {
  insertId: "incident-test-1",
  timestamp: new Date().toISOString(),
  severity: "ERROR",
  resource: { type: "cloud_run_revision", labels: { service_name: "lumen-checkout", revision_name: "demo-r1" } },
  httpRequest: { requestMethod: "POST", requestUrl: "/checkout", status: 500 },
  jsonPayload: { message: "checkout database exception", errorType: "DatabaseUnavailable" },
};

test("proactive pack reactivates cleanly and resumes an approval-waiting deploy after restart", async () => {
  const t = await tempStore();
  const previousKey = process.env.TYPESAFE_API_KEY;
  const previousOpenRouterKey = process.env.OPENROUTER_API_KEY;
  let store = await t.open();
  let ops: ProactiveOps | undefined;
  try {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    ops = await ProactiveOps.open(store, t.options.dataDir, answer);
    await assert.rejects(() => ops!.activate(true), /Typesafe or OpenRouter API key\/provider credential/);
    assert.equal(ops.snapshot().status, "missing_jev_credentials");

    process.env.TYPESAFE_API_KEY = "test-only-jevauth";
    assert.equal((await ops.activate(true)).status, "active");
    assert.equal((await ops.activate(false)).status, "inactive");
    assert.equal((await ops.activate(true)).status, "active");
    assert.equal((await ops.activate(false)).status, "inactive");
    await ops.close();
    ops = await ProactiveOps.open(store, t.options.dataDir, answer);
    assert.equal(ops.snapshot().enabled, false, "inactive setting survives restart after reactivation");

    await ops.ingest([logEntry]);
    await ops.openIncident({ fingerprint: "test fingerprint", decision: "incident", logIds: [1] });
    const incident = ops.incidentRecords()[0];
    assert.equal(incident.conversationId, null, "new incidents wait for a selected session instead of spawning a hidden agent");
    const session = await store.create({ name: "incident session", cwd: t.work, model: faux });
    const row = store.resolveSession(session.id);
    const [agent, retry] = await Promise.all([
      ops.ensureAgent(row, { kind: "incident", incidentId: incident.id }),
      ops.ensureAgent(row, { kind: "incident", incidentId: incident.id }),
    ]);
    assert.equal(retry.id, agent.id, "concurrent ensure calls return the same standard agent");
    assert.equal(ops.managedIncidentForAgent(row.id, agent.id)?.id, incident.id);
    assert.ok((await store.agents(row)).some((item) => item.id === agent.id && item.name === `Incident ${incident.id}`));
    incident.conversationId = 9001;
    ops.saveIncident(incident);
    assert.equal(ops.incidentByConversation(9001).id, incident.id, "legacy hidden conversation ownership remains readable");
    incident.conversationId = null;
    ops.saveIncident(incident);

    await ops.ingest([{ ...logEntry, insertId: "incident-test-2", resource: { ...logEntry.resource, labels: { service_name: "lumen-catalog", revision_name: "demo-r2" } }, jsonPayload: { message: "catalog exception", errorType: "CatalogUnavailable" } }]);
    await ops.openIncident({ fingerprint: "second test fingerprint", decision: "incident", logIds: [2] });
    const otherIncident = ops.incidentRecords().find((item) => item.id !== incident.id)!;
    const otherSession = await store.create({ name: "second incident session", cwd: t.work, model: faux });
    const otherRow = store.resolveSession(otherSession.id);
    const otherAgent = await ops.ensureAgent(otherRow, { kind: "incident", incidentId: otherIncident.id });
    assert.equal(otherAgent.id, agent.id, "different session trees may reuse the same local conversation ID");
    assert.equal(ops.managedIncidentForAgent(otherRow.id, otherAgent.id)?.id, otherIncident.id);
    assert.equal(ops.managedIncidentForAgent(row.id, agent.id)?.id, incident.id);
    await ops.close();
    ops = await ProactiveOps.open(store, t.options.dataDir, answer);
    assert.equal(ops.managedIncidentForAgent(row.id, agent.id)?.id, incident.id, "session-scoped ownership survives restart");
    incident.status = "ready_for_review";
    incident.report.commit = "deadbeef";
    ops.saveIncident(incident);
    await ops.ensureAgent(row, { kind: "incident", incidentId: incident.id });
    const { c: incidentConversation } = await store.resolveAgent(row.id, String(agent.id));
    const reviewEntries = await store.entries(incidentConversation, undefined, 2000);
    assert.equal(
      reviewEntries.items.filter((entry) => entry.kind === "fleet.proactive.incident-review").length,
      1,
      "an existing reviewed incident gets one durable in-chat review entry when its agent opens",
    );
    await ops.requestDeploy(incident.id, "Test simulated deployment");
    await until(async () => ops!.incident(incident.id).deploy.status === "awaiting_approval", 5000, "pending approval");
    await ops.close();

    ops = await ProactiveOps.open(store, t.options.dataDir, answer);
    assert.equal(ops.incident(incident.id).deploy.status, "awaiting_approval", "approval checkpoint recovers across restart");
    await ops.decide(incident.id, true, "approved for simulation");
    await until(async () => ops!.incident(incident.id).deploy.status === "deployed", 10000, "simulated verification");
    assert.equal(ops.incident(incident.id).status, "closed", "successful simulated verification closes the incident");
    assert.equal(ops.review(incident.id).report.deployedRevision, `sim-${incident.id.toLowerCase()}-deadbee`);
    assert.match(ops.review(incident.id).branch, /^incident\//);
  } finally {
    await ops?.close();
    await store.close();
    if (previousKey === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previousKey;
    if (previousOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousOpenRouterKey;
    await t.cleanup();
  }
});
test("session incident approval resumes the deploy task owned by its sidebar agent", async () => {
  const t = await tempStore();
  const store = await t.open();
  const ops = await ProactiveOps.open(store, t.options.dataDir, answer);
  try {
    const session = await store.create({ name: "approval session", cwd: t.work, model: faux });
    const row = store.resolveSession(session.id);
    await ops.ingest([logEntry]);
    await ops.openIncident({ fingerprint: "approval fingerprint", decision: "incident", logIds: [1] });
    const incident = ops.incidentRecords()[0];
    incident.status = "ready_for_review";
    incident.report.commit = "deadbeef";
    incident.deploy = { status: "awaiting_approval", updatedAt: Date.now() };
    ops.saveIncident(incident);
    const agent = await ops.ensureAgent(row, { kind: "incident", incidentId: incident.id });
    const { c } = await store.resolveAgent(row.id, String(agent.id));
    const task = createDeployTask(ops);
    const taskId = await c.commit(async (tx) => {
      const id = await tx.createTask(task, { incidentId: incident.id, commit: "deadbeef" }, { ownership: { kind: "conversation" }, conversationId: c.id });
      (await tx.doc(Deploys)).items[String(id)] = {
        id: Number(id), incidentId: incident.id, commit: "deadbeef", summary: "test",
        status: "awaiting_approval", revision: null, requestedAt: Date.now(), decidedAt: null,
        note: null, verification: null,
      };
      return id;
    }, ctx);
    const harness = store.harness(row);
    const opened = store.opened.get(row.id)!;
    opened.registry.uninstall({ name: "proactive-incident-agent" } as never);
    await harness.abortTask(taskId as never, ctx);
    await until(async () => {
      const record = await harness.getTask(taskId as never, ctx);
      return record?.state.status === "terminal" && record.state.outcome.status === "orphaned";
    }, 5000, "interrupted deploy task orphaning");
    opened.registry.install(defineExtension({ name: "test-deploy-recovery", tasks: [createDeployTask(ops)] }));
    await ops.decideManaged(row, incident.id, true, "approved");
    await until(async () => ops.incident(incident.id).deploy.status === "deployed", 10000, "recovered session task rollout");
    assert.equal(ops.incident(incident.id).status, "closed", "recovered verification closes the incident");
    assert.ok(Number(taskId) > 0);
    assert.equal(ops.incident(incident.id).report.deployedRevision, `sim-${incident.id.toLowerCase()}-deadbee`);
  } finally {
    await ops.close();
    await store.close();
    await t.cleanup();
  }
});
test("Proactive Ops accepts an OpenRouter OAuth credential saved by provider login", async () => {
  const t = await tempStore();
  const previousTypesafeKey = process.env.TYPESAFE_API_KEY;
  const previousOpenRouterKey = process.env.OPENROUTER_API_KEY;
  let store: Awaited<ReturnType<typeof t.open>> | undefined;
  let credentials: SqliteCredentialStore | undefined;
  let ops: ProactiveOps | undefined;
  try {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    store = await t.open();
    credentials = new SqliteCredentialStore(join(t.options.dataDir, "auth", "credentials.sqlite"));
    await credentials.modify("openrouter", async () => ({
      type: "oauth",
      access: "test-openrouter-oauth-key",
      refresh: "",
      expires: Number.MAX_SAFE_INTEGER,
    }));
    credentials.close();
    credentials = undefined;

    assert.equal(await store.jevCredential("openrouter"), "test-openrouter-oauth-key");
    ops = await ProactiveOps.open(store, t.options.dataDir, answer);
    assert.equal((await ops.activate(true)).status, "active");
    assert.equal((await ops.activate(false)).status, "inactive");
  } finally {
    credentials?.close();
    await ops?.close();
    await store?.close();
    if (previousTypesafeKey === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previousTypesafeKey;
    if (previousOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousOpenRouterKey;
    await t.cleanup();
  }
});
test("Ops Desk uses a persistent standard agent with normal model configuration", async () => {
  const t = await tempStore();
  const previousTypesafeKey = process.env.TYPESAFE_API_KEY;
  const previousOpenRouterKey = process.env.OPENROUTER_API_KEY;
  let store: Awaited<ReturnType<typeof t.open>> | undefined;
  let credentials: SqliteCredentialStore | undefined;
  let ops: ProactiveOps | undefined;
  try {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    credentials = new SqliteCredentialStore(join(t.options.dataDir, "auth", "credentials.sqlite"));
    await credentials.modify("openrouter", async () => ({
      type: "oauth",
      access: "test-openrouter-model-key",
      refresh: "",
      expires: Number.MAX_SAFE_INTEGER,
    }));
    credentials.close();
    credentials = undefined;

    store = await t.open();
    const openRouterModel = store.modelList.find((model) => model.provider === "openrouter");
    assert.ok(openRouterModel, "credentialed OpenRouter model is available for selection");
    ops = await ProactiveOps.open(store, t.options.dataDir, answer);
    const session = await store.create({ name: "ops desk model", cwd: t.work, model: faux });
    const row = store.resolveSession(session.id);
    const agent = await ops.ensureAgent(row, { kind: "ops-desk" });
    const resolved = await store.resolveAgent(row.id, String(agent.id));
    await store.configure(row, resolved.c, { model: { provider: openRouterModel.provider, modelId: openRouterModel.id } });
    assert.deepEqual((await store.agentDetail(row, resolved.c)).config.model, {
      provider: openRouterModel.provider,
      modelId: openRouterModel.id,
    });
    assert.deepEqual(store.routedModel(), { provider: "faux", modelId: "echo" }, "agent model selection does not change the core default");

    await ops.close();
    ops = undefined;
    await store.close();
    store = await t.open();
    ops = await ProactiveOps.open(store, t.options.dataDir, answer);
    const recoveredRow = store.resolveSession(session.id);
    const recoveredAgent = await store.resolveAgent(recoveredRow.id, String(agent.id));
    assert.deepEqual((await store.agentDetail(recoveredRow, recoveredAgent.c)).config.model, {
      provider: openRouterModel.provider,
      modelId: openRouterModel.id,
    }, "standard agent model selection survives restart");
    assert.deepEqual(await ops.ensureAgent(recoveredRow, { kind: "ops-desk" }).then((value) => value.id), agent.id);
  } finally {
    credentials?.close();
    await ops?.close();
    await store?.close();
    if (previousTypesafeKey === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previousTypesafeKey;
    if (previousOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousOpenRouterKey;
    await t.cleanup();
  }
});
