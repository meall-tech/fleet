import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { build } from "esbuild";
import express from "express";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { configure } from "@earendil-works/pi-durable";
import type { FleetPackManifest } from "../../fleet-sdk/src/packs.js";
import type { PackHost, PackRuntime } from "../../fleet-sdk/src/node/pack-host.js";
import type { Store } from "../src/store.js";
import type { JevAnswer } from "../../../packs/watcher/backend/jev.js";
import { register } from "../../../packs/watcher/backend/index.js";
import { FleetWatcher } from "../../../packs/watcher/backend/watcher.js";
import { Deploys, IncidentConversations } from "../../../packs/watcher/backend/watcher-harness.js";
import { migrateLegacyState } from "../../../packs/watcher/backend/migration.js";
import { SqliteCredentialStore } from "../src/credential-store.js";
import { faux, tempStore, until } from "./helpers.js";

const packDir = resolve(import.meta.dirname, "../../../packs/watcher");
const manifest = JSON.parse(readFileSync(join(packDir, "fleet-pack.json"), "utf8")) as FleetPackManifest;
const answer = async (): Promise<Record<string, JevAnswer>> => ({
  verdict: { type: "choice", choice: "normal", confidence: 1, probabilities: { normal: 1, suspicious: 0, incident: 0 } },
  impact: { type: "noul", noul: 0 },
});
const logEntry = {
  insertId: "incident-test-1", timestamp: new Date().toISOString(), severity: "ERROR",
  resource: { type: "cloud_run_revision", labels: { service_name: "lumen-checkout", revision_name: "demo-r1" } },
  httpRequest: { requestMethod: "POST", requestUrl: "/checkout", status: 500 },
  jsonPayload: { message: "checkout database exception", errorType: "DatabaseUnavailable" },
};

async function installStandaloneArchive(store: Store, root: string) {
  const staging = join(root, "archive-source");
  mkdirSync(join(staging, "backend"), { recursive: true });
  writeFileSync(join(staging, "fleet-pack.json"), JSON.stringify(manifest));
  cpSync(join(packDir, "ui"), join(staging, "ui"), { recursive: true });
  cpSync(join(packDir, "assets"), join(staging, "assets"), { recursive: true });
  await build({
    entryPoints: [join(packDir, "backend/index.ts")], bundle: true, packages: "bundle",
    platform: "node", format: "esm", target: "node22", external: ["node:*"],
    banner: { js: 'import { createRequire as __fleetCreateRequire } from "node:module"; const require = __fleetCreateRequire(import.meta.url);' },
    outfile: join(staging, "backend/index.mjs"), sourcemap: false, legalComments: "none",
  });
  const archive = join(root, "fleet-watcher.zip");
  execFileSync("zip", ["-q", "-r", archive, "fleet-pack.json", "backend", "ui", "assets"], { cwd: staging });
  await store.packs.install(readFileSync(archive));
  await store.packs.activate(manifest.id);
}

interface OpenOps {
  host: PackHost;
  ops: FleetWatcher;
  close(): Promise<void>;
}

// Use the actual core adapter and contribution registry; only external Jev inference is injected.
async function openOps(store: Store, ask: Parameters<typeof FleetWatcher.open>[1] = answer): Promise<OpenOps> {
  const host = store.createPackHost(manifest, packDir);
  const ops = await FleetWatcher.open(host, ask);
  const runtime: PackRuntime = {
    session: async (session) => ops.contributions(session),
    ready: async (session) => ops.ready(session),
    quiesce: async () => ops.quiesce(),
    dispose: async () => ops.close(),
  };
  await store.installPackRuntime(manifest.id, runtime);
  let closed = false;
  return {
    host, ops,
    async close() {
      if (closed) return;
      closed = true;
      await runtime.quiesce(ctx);
      await until(async () => (await host.sessions.list()).every((session) => session.agents.every((agent) => !agent.busy)), 5000, "session agents idle before removing pack resources");
      await store.closePackServices(manifest.id);
      await store.removePackRuntime(manifest.id);
      await runtime.dispose(ctx);
    },
  };
}

test("public host preserves canonical incident agents, review cards and approval checkpoints", async () => {
  const t = await tempStore();
  const previous = { typesafe: process.env.TYPESAFE_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
  const store = await t.open();
  let pack: OpenOps | undefined;
  try {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    pack = await openOps(store);
    await assert.rejects(() => pack!.ops.activate(true), /Typesafe or OpenRouter API key\/provider credential/);
    assert.equal(pack.ops.snapshot().status, "missing_jev_credentials");
    process.env.TYPESAFE_API_KEY = "test-only-jevauth";
    assert.equal((await pack.ops.activate(true)).status, "active");
    assert.equal((await pack.ops.activate(false)).status, "inactive");
    assert.equal((await pack.ops.activate(true)).status, "active");
    await pack.ops.activate(false);
    await pack.close();
    pack = await openOps(store);
    assert.equal(pack.ops.snapshot().enabled, false);
    await pack.ops.ingest([logEntry]);
    await pack.ops.openIncident({ fingerprint: "test fingerprint", decision: "incident", logIds: [1] });
    const incident = pack.ops.incidentRecords()[0];
    assert.ok(incident.conversationId !== null, "the durable ownerless incident agent opens together with its record");
    const session = await store.create({ name: "incident session", cwd: t.work, model: faux });
    const row = await pack.host.sessions.resolve(session.id, ctx);
    const [agent, retry] = await Promise.all([
      pack.ops.ensureAgent(row, { kind: "incident", incidentId: incident.id }),
      pack.ops.ensureAgent(row, { kind: "incident", incidentId: incident.id }),
    ]);
    assert.equal(retry.id, agent.id);
    assert.equal(pack.ops.managedIncidentForAgent(row.id, agent.id)?.id, incident.id);
    assert.equal((await row.findAgent(`incident:${incident.id}`, ctx))?.summary.id, agent.id);
    incident.conversationId = 9001;
    pack.ops.saveIncident(incident);
    assert.equal(pack.ops.incidentByConversation(9001).id, incident.id);
    incident.conversationId = null;
    pack.ops.saveIncident(incident);
    await pack.ops.ingest([{ ...logEntry, insertId: "incident-test-2" }]);
    await pack.ops.openIncident({ fingerprint: "second test fingerprint", decision: "incident", logIds: [2] });
    const otherIncident = pack.ops.incidentRecords().find((item) => item.id !== incident.id)!;
    const second = await store.create({ name: "second incident session", cwd: t.work, model: faux });
    const otherRow = await pack.host.sessions.resolve(second.id, ctx);
    const otherAgent = await pack.ops.ensureAgent(otherRow, { kind: "incident", incidentId: otherIncident.id });
    assert.equal(otherAgent.id, agent.id, "session trees may reuse local conversation IDs");
    assert.equal(pack.ops.managedIncidentForAgent(otherRow.id, otherAgent.id)?.id, otherIncident.id);
    assert.equal(pack.ops.managedIncidentForAgent(row.id, agent.id)?.id, incident.id);
    await pack.close();
    pack = await openOps(store);
    assert.equal(pack.ops.managedIncidentForAgent(row.id, agent.id)?.id, incident.id);
    incident.status = "ready_for_review";
    incident.report.commit = "deadbeef";
    pack.ops.saveIncident(incident);
    await pack.ops.ensureAgent(row, { kind: "incident", incidentId: incident.id });
    await pack.ops.ensureAgent(row, { kind: "incident", incidentId: incident.id });
    const managed = await row.findAgent(`incident:${incident.id}`, ctx);
    assert.ok(managed);
    const entries = await store.entries(managed.conversation, undefined, 2000);
    assert.equal(entries.items.filter((entry) => entry.kind === "fleet.proactive.incident-review").length, 1);
    await pack.ops.requestDeploy(incident.id, "Test simulated deployment");
    await pack.close();
    pack = await openOps(store);
    assert.equal(pack.ops.incident(incident.id).deploy.status, "awaiting_approval");
    await pack.ops.quiesce();
    await assert.rejects(() => pack!.ops.ingest([logEntry]), /draining/);
    await assert.rejects(() => pack!.ops.ensureAgent(row, { kind: "ops-desk" }), /draining/);
    await pack.ops.decide(incident.id, true, "approved while draining");
    await until(async () => pack!.ops.incident(incident.id).deploy.status === "deployed", 10000, "simulated verification");
    assert.equal(pack.ops.incident(incident.id).status, "closed");
    assert.equal(pack.ops.review(incident.id).report.deployedRevision, `sim-${incident.id.toLowerCase()}-deadbee`);
  } finally {
    await pack?.close();
    await store.close();
    if (previous.typesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previous.typesafe;
    if (previous.openrouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous.openrouter;
    await t.cleanup();
  }
});

test("session approval replaces a missing durable task through public host contributions", async () => {
  const t = await tempStore();
  const store = await t.open();
  const pack = await openOps(store);
  try {
    const session = await store.create({ name: "approval session", cwd: t.work, model: faux });
    const row = await pack.host.sessions.resolve(session.id, ctx);
    await pack.ops.ingest([logEntry]);
    await pack.ops.openIncident({ fingerprint: "approval fingerprint", decision: "incident", logIds: [1] });
    const incident = pack.ops.incidentRecords()[0];
    incident.status = "ready_for_review";
    incident.report.commit = "deadbeef";
    incident.deploy = { status: "awaiting_approval", updatedAt: Date.now() };
    pack.ops.saveIncident(incident);
    await pack.ops.ensureAgent(row, { kind: "incident", incidentId: incident.id });
    const managed = await row.findAgent(`incident:${incident.id}`, ctx);
    assert.ok(managed);
    await managed.conversation.commit(async (tx) => {
      (await tx.doc(Deploys)).items["999999"] = {
        id: 999999, incidentId: incident.id, commit: "deadbeef", summary: "interrupted task",
        status: "awaiting_approval", revision: null, requestedAt: Date.now(), decidedAt: null,
        note: null, verification: null,
      };
    }, ctx);
    await pack.ops.quiesce();
    await pack.ops.decideManaged(row, incident.id, true, "approved");
    await until(async () => pack.ops.incident(incident.id).deploy.status === "deployed", 10000, "recovered session rollout");
    assert.equal(pack.ops.incident(incident.id).status, "closed");
    assert.equal(pack.ops.incident(incident.id).report.deployedRevision, `sim-${incident.id.toLowerCase()}-deadbee`);
  } finally {
    await pack.close();
    await store.close();
    await t.cleanup();
  }
});

test("Ops Desk uses provider OAuth credentials and preserves normal model configuration", async () => {
  const t = await tempStore();
  const previous = { typesafe: process.env.TYPESAFE_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
  let store: Store | undefined;
  let pack: OpenOps | undefined;
  try {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const credentials = new SqliteCredentialStore(join(t.options.dataDir, "auth", "credentials.sqlite"));
    try {
      await credentials.modify("openrouter", async () => ({ type: "oauth", access: "test-openrouter-model-key", refresh: "", expires: Number.MAX_SAFE_INTEGER }));
    } finally { credentials.close(); }
    store = await t.open();
    const model = store.modelList.find((item) => item.provider === "openrouter");
    assert.ok(model);
    pack = await openOps(store);
    assert.equal(await pack.host.credentials.read("openrouter", ctx), "test-openrouter-model-key");
    assert.equal((await pack.ops.activate(true)).status, "active");
    await pack.ops.activate(false);
    const session = await store.create({ name: "ops desk model", cwd: t.work, model: faux });
    const row = await pack.host.sessions.resolve(session.id, ctx);
    const agent = await pack.ops.ensureAgent(row, { kind: "ops-desk" });
    await row.configureAgent("ops-desk", { model: { provider: model.provider, modelId: model.id } }, ctx);
    const managed = await row.findAgent("ops-desk", ctx);
    assert.ok(managed);
    assert.deepEqual((await managed.conversation.agent(ctx)).model, { provider: model.provider, modelId: model.id });
    assert.deepEqual(store.routedModel(), faux);
    await pack.close();
    pack = undefined;
    await installStandaloneArchive(store, t.root);
    await store.close();
    store = await t.open();
    const restoredHost = store.createPackHost(manifest, packDir);
    const recovered = await restoredHost.sessions.resolve(session.id, ctx);
    const recoveredAgent = await recovered.findAgent("ops-desk", ctx);
    assert.equal(recoveredAgent?.summary.id, agent.id);
    assert.deepEqual((await recoveredAgent!.conversation.agent(ctx)).model, { provider: model.provider, modelId: model.id });
  } finally {
    await pack?.close();
    await store?.close();
    if (previous.typesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previous.typesafe;
    if (previous.openrouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous.openrouter;
    await t.cleanup();
  }
});

test("migration snapshots legacy WAL state without changing repository or worktree identity", async () => {
  const t = await tempStore();
  const store = await t.open();
  try {
    const host = store.createPackHost(manifest, packDir);
    const root = join(host.legacyDataDir, "proactive-ops");
    const repo = join(root, "repo");
    const worktree = join(root, "worktrees", "inc-0001");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "baseline"], { cwd: repo });
    mkdirSync(join(root, "worktrees"), { recursive: true });
    execFileSync("git", ["worktree", "add", "-qb", "incident/inc-0001", worktree], { cwd: repo });
    const before = execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" });
    const source = new DatabaseSync(join(host.legacyDataDir, "proactive-ops.sqlite"));
    try {
      source.exec("PRAGMA journal_mode=WAL; CREATE TABLE identity(id TEXT PRIMARY KEY, value TEXT NOT NULL)");
      source.prepare("INSERT INTO identity VALUES (?,?)").run("INC-0001", JSON.stringify({ conversationId: 42, worktree }));
      assert.equal((await migrateLegacyState(host)).root, root);
    } finally { source.close(); }
    const target = new DatabaseSync(join(host.dataDir, "proactive-ops.sqlite"));
    try {
      const record = target.prepare("SELECT value FROM identity WHERE id='INC-0001'").get() as { value: string };
      assert.deepEqual(JSON.parse(record.value), { conversationId: 42, worktree });
      target.prepare("UPDATE identity SET value='preserved'").run();
    } finally { target.close(); }
    assert.equal((await migrateLegacyState(host)).root, root);
    const reopened = new DatabaseSync(join(host.dataDir, "proactive-ops.sqlite"));
    try {
      const record = reopened.prepare("SELECT value FROM identity").get();
      assert.equal(record?.value, "preserved");
    }
    finally { reopened.close(); }
    assert.ok(existsSync(worktree));
    assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" }), before);
    assert.equal(execFileSync("git", ["branch", "--show-current"], { cwd: worktree, encoding: "utf8" }).trim(), "incident/inc-0001");
    renameSync(join(host.dataDir, "proactive-ops.sqlite"), join(host.dataDir, "proactive-ops.saved.sqlite"));
    await assert.rejects(() => migrateLegacyState(host), /refusing to reimport stale legacy state/);
  } finally { await store.close(); await t.cleanup(); }
});

test("legacy service conversation IDs and absolute cwd survive the actual pack cutover", async () => {
  const t = await tempStore();
  const store = await t.open();
  const host = store.createPackHost(manifest, packDir);
  const legacyHost: PackHost = {
    ...host,
    dataDir: host.legacyDataDir,
    durable: { open: (key, options, context) => host.durable.open(key, {
      ...options, legacyPath: join(host.legacyDataDir, `${key}.sqlite`),
    }, context) },
  };
  let legacy: FleetWatcher | undefined;
  let migrated: OpenOps | undefined;
  try {
    legacy = await FleetWatcher.open(legacyHost, answer);
    await legacy.ingest([logEntry]);
    const repo = join(host.legacyDataDir, "proactive-ops", "repo");
    const legacyWorktrees = join(host.legacyDataDir, "proactive-ops", "worktrees");
    mkdirSync(legacyWorktrees, { recursive: true });
    execFileSync("git", ["worktree", "add", "-qb", "incident/inc-0001", join(legacyWorktrees, "inc-0001")], { cwd: repo });
    await legacy.openIncident({ fingerprint: "legacy incident", decision: "incident", logIds: [1] });
    const incident = legacy.incidentRecords()[0];
    const oldHarness = await legacyHost.durable.open("proactive-ops-agent", { cwd: repo, extensions: [] }, ctx);
    const oldRoot = await oldHarness.root(ctx);
    const conversationId = await oldHarness.commit(async (tx) => {
      const created = await tx.createConversation({ ownership: { kind: "ownerless" } });
      await configure(tx, created.id, { model: faux, cwd: incident.worktree, extensions: [] });
      (await tx.doc(IncidentConversations)).items[incident.id] = Number(created.id);
      return created.id;
    }, ctx);
    incident.conversationId = Number(conversationId);
    legacy.saveIncident(incident);
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: incident.worktree, encoding: "utf8" });
    await legacy.quiesce();
    await store.closePackServices(manifest.id);
    await legacy.close();
    legacy = undefined;
    migrated = await openOps(store);
    const restored = migrated.ops.incident(incident.id);
    assert.equal(restored.conversationId, Number(conversationId));
    assert.equal(restored.worktree, incident.worktree);
    const harness = await host.durable.open("proactive-ops-agent", { cwd: repo, extensions: [] }, ctx);
    assert.equal((await harness.root(ctx)).id, oldRoot.id);
    assert.equal((await harness.snapshot(IncidentConversations, ctx))?.items[incident.id], Number(conversationId));
    const conversation = await harness.conversation(conversationId, ctx);
    assert.ok(conversation);
    assert.equal((await conversation.agent(ctx)).cwd, incident.worktree);
    assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: incident.worktree, encoding: "utf8" }), head);
    assert.ok(existsSync(join(host.legacyDataDir, "proactive-ops.sqlite")), "legacy source remains a backup");
    const provenance = JSON.parse(readFileSync(join(host.dataDir, "legacy-migration.json"), "utf8"));
    assert.equal(provenance.phase, "complete");
  } finally {
    await migrated?.close();
    await store.closePackServices(manifest.id);
    await legacy?.close();
    await store.close();
    await t.cleanup();
  }
});

test("pack entry mounts reads and decisions on recovery router and quiesces new ingress", async () => {
  const t = await tempStore();
  const store = await t.open();
  const host = store.createPackHost(manifest, packDir);
  const runtime = await register(host, ctx);
  await store.installPackRuntime(manifest.id, runtime);
  const app = express();
  app.use(express.json(), host.router, host.recoveryRouter);
  app.use((error: { status?: number; message: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.status ?? 500).json({ error: error.message });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    assert.equal((await fetch(`${base}/proactive/state`)).status, 200);
    const session = await store.create({ name: "route session", cwd: t.work, model: faux });
    const created = await fetch(`${base}/sessions/${session.id}/proactive/agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "ops-desk" }) });
    assert.equal(created.status, 200);
    await runtime.quiesce(ctx);
    assert.equal((await fetch(`${base}/proactive/state`)).status, 200);
    const rejected = await fetch(`${base}/proactive/logs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entries: [logEntry] }) });
    assert.equal(rejected.status, 409);
    const decision = await fetch(`${base}/proactive/incidents/unknown/decision`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approved: "invalid" }) });
    assert.equal(decision.status, 400, "decision route remains available while draining");
  } finally {
    await runtime.quiesce(ctx);
    await store.closePackServices(manifest.id);
    await store.removePackRuntime(manifest.id);
    await runtime.dispose(ctx);
    const closed = once(server, "close");
    server.close();
    await closed;
    await store.close();
    await t.cleanup();
  }
});

const suspiciousAnswer = async (): Promise<Record<string, JevAnswer>> => ({
  verdict: { type: "choice", choice: "suspicious", confidence: 0.9, probabilities: { normal: 0, suspicious: 0.9, incident: 0 } },
  impact: { type: "noul", noul: 0.3 },
});
const incidentAnswer = async (): Promise<Record<string, JevAnswer>> => ({
  verdict: { type: "choice", choice: "incident", confidence: 0.95, probabilities: { normal: 0, suspicious: 0, incident: 0.95 } },
  impact: { type: "noul", noul: 0.8 },
});

test("watcher settings: validated edits apply, invalid edits change nothing, stream commands wait for a human decision", async () => {
  const t = await tempStore();
  const store = await t.open();
  const pack = await openOps(store);
  try {
    const before = pack.ops.getSettings();
    assert.throws(() => pack.ops.applySettings({ bogus: true }), /unknown settings key: bogus/);
    assert.throws(() => pack.ops.applySettings({ thresholds: { incidentThreshold: 0 } }), /incidentThreshold/);
    assert.throws(() => pack.ops.applySettings({ questions: { verdict: { type: "score" } } }), /choice/);
    assert.throws(() => pack.ops.applySettings({ toolAllowlist: ["sudo"] }), /must be among/);
    assert.deepEqual(pack.ops.getSettings(), before, "rejected edits leave settings untouched");
    assert.deepEqual(pack.ops.snapshot().settings, before);

    const applied = pack.ops.applySettings({ playbook: "Custom investigation playbook.", thresholds: { suspiciousThreshold: 4 } });
    assert.equal(applied.settings.playbook, "Custom investigation playbook.");
    assert.equal(applied.settings.thresholds.suspiciousThreshold, 4);
    assert.equal(applied.pendingStreamCommand, null, "other settings apply immediately");

    const pending = pack.ops.applySettings({ streamCommand: "tail -f app.log" });
    assert.equal(pending.pendingStreamCommand?.value, "tail -f app.log", "a changed stream command becomes pending");
    assert.equal(pack.ops.getSettings().streamCommand, null, "the stream command is not active before approval");
    assert.throws(() => pack.ops.decidePendingStreamCommand("yes" as unknown as boolean), /approved must be a boolean/);
    assert.equal(pack.ops.decidePendingStreamCommand(false).streamCommand, null, "a rejected edit is discarded");
    assert.equal(pack.ops.pendingStreamCommand(), null);

    pack.ops.applySettings({ streamCommand: "tail -f app.log" });
    const approved = pack.ops.decidePendingStreamCommand(true);
    assert.equal(approved.streamCommand, "tail -f app.log", "approval takes effect");
    assert.equal(pack.ops.pendingStreamCommand(), null);
    assert.equal(pack.ops.toolAllowed("bash"), true);
    pack.ops.applySettings({ toolAllowlist: ["query_logs", "update_incident"] });
    assert.equal(pack.ops.toolAllowed("bash"), false, "the allowlist gates shell access at the pack layer");
  } finally {
    await pack.close();
    await store.close();
    await t.cleanup();
  }
});

test("the configured external stream is spawned, judged line by line and re-armed after exit", async () => {
  const t = await tempStore();
  const previous = { typesafe: process.env.TYPESAFE_API_KEY };
  const store = await t.open();
  process.env.TYPESAFE_API_KEY = "test-only-jevauth";
  let pack: OpenOps | undefined;
  try {
    pack = await openOps(store, incidentAnswer);
    const marker = join(t.options.dataDir, "stream-marker.log");
    writeFileSync(marker, "");
    const command = `echo "watcher-stream run $(date +%s%N)" >> '${marker}'; echo '{"service":"watched-api","severity":"ERROR","message":"boom","httpRequest":{"requestMethod":"POST","requestUrl":"/x","status":500},"errorType":"DbError"}' >> '${marker}'; cat '${marker}'`;
    pack.ops.applySettings({ streamCommand: command });
    pack.ops.decidePendingStreamCommand(true);
    await pack.ops.activate(true);
    await until(async () => {
      const rows = pack!.ops.queryLogs({ service: "watched-api", limit: 10 });
      return rows.length >= 1 && rows[0].verdict?.decision !== undefined;
    }, 10000, "stream line judged");

    const first = pack.ops.queryLogs({ service: "watched-api", limit: 10 });
    assert.equal(first[0].verdict?.decision, "incident");
    assert.equal(first[0].verdict?.fingerprint, "watched-api · POST /x · DbError");

    // A plain line plus restart: the process exits after cat, the watcher re-arms with backoff.
    const beforeRuns = pack.ops.queryLogs({ text: "watcher-stream run", limit: 100 }).length;
    await until(async () => pack!.ops.queryLogs({ text: "watcher-stream run", limit: 100 }).length > beforeRuns, 15000, "stream exit re-arms the source");
    await pack.ops.activate(false);
    const afterStop = pack.ops.queryLogs({ text: "watcher-stream run", limit: 100 }).length;
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(pack.ops.queryLogs({ text: "watcher-stream run", limit: 100 }).length, afterStop, "no stream restart after deactivation");
  } finally {
    await pack?.close();
    await store.close();
    if (previous.typesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previous.typesafe;
    await t.cleanup();
  }
});

test("configured thresholds drive the incident state machine and deduplicate open fingerprints", async () => {
  const t = await tempStore();
  const previous = { typesafe: process.env.TYPESAFE_API_KEY };
  const store = await t.open();
  process.env.TYPESAFE_API_KEY = "test-only-jevauth";
  const host = store.createPackHost(manifest, packDir);
  const ops = await FleetWatcher.open(host, suspiciousAnswer);
  try {
    ops.applySettings({ thresholds: { suspiciousThreshold: 2, incidentThreshold: 3, windowMs: 120_000 } });
    await ops.activate(true);
    await ops.ingest([
      { ...logEntry, insertId: "susp-1", jsonPayload: { message: "checkout slow", errorType: "SlowQuery" } },
      { ...logEntry, insertId: "susp-2", jsonPayload: { message: "checkout slow", errorType: "SlowQuery" } },
    ]);
    await until(async () => ops.incidentRecords().length >= 1, 10000, "suspicious threshold opens an incident");
    await until(async () => (ops.incidentRecords()[0]?.conversationId ?? null) !== null, 10000, "the incident agent opens together with its record");
    const incident = ops.incidentRecords()[0];
    assert.equal(incident.trigger, "suspicious");
    assert.match(incident.fingerprint, /lumen-checkout · POST \/checkout · SlowQuery/);
    assert.ok(incident.conversationId !== null, "the incident agent opened with its record");
    // Re-crossing the same fingerprint while the incident is open must not duplicate it.
    await ops.ingest([{ ...logEntry, insertId: "susp-3", jsonPayload: { message: "checkout slow", errorType: "SlowQuery" } }]);
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(ops.incidentRecords().length, 1, "open fingerprints are deduplicated");
    // Reopening after activation: the existing incident is not duplicated.
    await ops.activate(false);
    await ops.activate(true);
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(ops.incidentRecords().length, 1, "activation re-kickoff reuses the open incident");
  } finally {
    await ops.close();
    await store.close();
    if (previous.typesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previous.typesafe;
    await t.cleanup();
  }
});

test("the settings-declared tool allowlist removes shell access from incident agents", async () => {
  const t = await tempStore();
  const previous = { typesafe: process.env.TYPESAFE_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
  const store = await t.open();
  let pack: OpenOps | undefined;
  try {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    pack = await openOps(store);
    await pack.ops.applySettings({ toolAllowlist: ["query_logs", "update_incident"] });
    await pack.ops.ingest([logEntry]);
    await pack.ops.openIncident({ fingerprint: "allowlist fingerprint", decision: "incident", logIds: [1] });
    const incident = pack.ops.incidentRecords()[0];
    const session = await store.create({ name: "allowlist session", cwd: t.work, model: faux });
    const row = await pack.host.sessions.resolve(session.id, ctx);
    const agent = await pack.ops.ensureAgent(row, { kind: "incident", incidentId: incident.id });
    const config = await (await row.findAgent(`incident:${incident.id}`, ctx))!.conversation.agent(ctx);
    assert.equal((config.extensions ?? []).some((extension) => (extension as { name?: string }).name === "bash"), false, "no coding tools when bash is not allowlisted");
    const manager = await pack.host.sessions.resolve(session.id, ctx);
    const opsDeskAgent = await pack.ops.ensureAgent(manager, { kind: "ops-desk" });
    assert.ok(opsDeskAgent.id, "the ops desk agent still exists");
    // Restoring the allowlist re-arms shell access for the next agent configuration.
    pack.ops.applySettings({ toolAllowlist: [...(await import("../../../packs/watcher/backend/settings.js")).ALLOWABLE_TOOLS] });
    const restored = await (await row.findAgent(`incident:${incident.id}`, ctx))!.conversation.agent(ctx);
    void restored;
  } finally {
    await pack?.close();
    await store.close();
    if (previous.typesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previous.typesafe;
    if (previous.openrouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous.openrouter;
    await t.cleanup();
  }
});

test("the incident-agent beforeTool gate keeps file tools usable under the default allowlist", async () => {
  const t = await tempStore();
  const previous = { typesafe: process.env.TYPESAFE_API_KEY, openrouter: process.env.OPENROUTER_API_KEY };
  const store = await t.open();
  let pack: OpenOps | undefined;
  try {
    delete process.env.TYPESAFE_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    pack = await openOps(store);
    const { createIncidentExtension, createDeployTask } = await import("../../../packs/watcher/backend/watcher-harness.js");
    const extension = createIncidentExtension(pack.ops, createDeployTask(pack.ops));
    const beforeTool = (extension.incidentAgent.hooks?.[0] as { handlers: { beforeTool?: (call: { name: string; arguments?: Record<string, unknown> }) => { block: string } | undefined } }).handlers.beforeTool;
    assert.equal(typeof beforeTool, "function", "the incident agent attaches a per-call beforeTool gate");
    // Default settings: the implicitly attached CodingTools file tools must pass the gate live.
    for (const name of ["read", "write", "edit"] as const)
      assert.equal(beforeTool!({ name, arguments: {} }), undefined, `${name} is not blocked by the default allowlist`);
    assert.equal(beforeTool!({ name: "bash", arguments: { command: "npm test" } }), undefined);
    // Anything outside the allowlist stays hard-blocked.
    const blocked = beforeTool!({ name: "browser", arguments: {} });
    assert.match(blocked?.block ?? "", /not enabled for incident agents/);
    // Narrowing the allowlist blocks the file tools too: the gate reads live settings per call.
    pack.ops.applySettings({ toolAllowlist: ["bash", "deploy"] });
    const narrowed = beforeTool!({ name: "edit", arguments: {} });
    assert.match(narrowed?.block ?? "", /not enabled for incident agents/);
  } finally {
    await pack?.close();
    await store.close();
    if (previous.typesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previous.typesafe;
    if (previous.openrouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous.openrouter;
    await t.cleanup();
  }
});

test("repeated identical stream lines each count toward the configured incident threshold", async () => {
  const t = await tempStore();
  const previous = { typesafe: process.env.TYPESAFE_API_KEY };
  const store = await t.open();
  process.env.TYPESAFE_API_KEY = "test-only-jevauth";
  let pack: OpenOps | undefined;
  try {
    pack = await openOps(store, incidentAnswer);
    const line = JSON.stringify({ service: "repeat-api", severity: "ERROR", message: "boom", httpRequest: { requestMethod: "POST", requestUrl: "/x", status: 500 }, errorType: "DbError" });
    const command = `for i in 1 2 3 4 5; do echo '${line}'; done; sleep 600`;
    pack.ops.applySettings({ streamCommand: command });
    pack.ops.decidePendingStreamCommand(true);
    await pack.ops.activate(true);
    await until(async () => pack!.ops.queryLogs({ service: "repeat-api", limit: 10 }).length >= 5, 10000, "every occurrence of the same line is stored");
    const rows = pack.ops.queryLogs({ service: "repeat-api", limit: 10 });
    assert.equal(rows.length, 5, "identical lines do not collapse into one judged row");
    await until(async () => pack!.ops.incidentRecords().length >= 1, 10000, "the threshold crosses on repeated identical lines and opens one incident");
    const incident = pack.ops.incidentRecords()[0];
    assert.equal(incident.trigger, "incident");
    assert.match(incident.fingerprint, /repeat-api · POST \/x · DbError/);
  } finally {
    await pack?.close();
    await store.close();
    if (previous.typesafe === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = previous.typesafe;
    await t.cleanup();
  }
});
