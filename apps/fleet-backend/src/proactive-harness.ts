import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { Type } from "@earendil-works/pi-ai";
import { configure, createRegistry, defineDoc, defineExtension, defineTask, defineTool, Harness, section, hook, ToolTask, type Conversation, type Extension, type Task, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import type { SessionRow, Store } from "./store.js";
import { lockFile } from "./locks.js";
import type { ProactiveOps } from "./proactive.js";

export type OpsIncident = {
  id: string; title: string; fingerprint: string; service: string; status: string; summary: string;
  conversationId: number | null; branch: string; worktree: string; revision: string; openedAt: number; updatedAt: number;
  timeline: { at: number; status: string; summary: string }[];
  report: { rootCause: string | null; fix: string | null; tests: string | null; commit: string | null; diffStat: string | null; deployedRevision: string | null };
  deploy: { status: string; note?: string; updatedAt: number };
  trigger: "normal" | "suspicious" | "incident";
  evidence: { logIds: number[]; firstSeen: string; revision: string; commit: string | null };
};
type DeployRecord = { id: number; incidentId: string; commit: string; summary: string; status: string; revision: string | null; requestedAt: number; decidedAt: number | null; note: string | null; verification: { checkouts: number; errors: number } | null };
type DeployInput = { incidentId: string; commit: string };
type DeployCheckpoint = { phase: "approval" | "rollout" | "verify"; revision?: string; liveAt?: number };
type DeployResult = { approved: boolean; note: string | null; revision: string | null; checkouts: number; errors: number };
type DeployTask = Task<DeployInput, DeployCheckpoint, DeployResult, object>;
export const Deploys = defineDoc({
  kind: "fleet.proactive.deploys",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} as Record<string, DeployRecord> }),
});
const IncidentConversations = defineDoc({
  kind: "fleet.proactive.incident-conversations",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} as Record<string, number> }),
});
export const IncidentReviewCards = defineDoc({
  kind: "fleet.proactive.incident-review-cards",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} as Record<string, true> }),
});

type IncidentExtensions = { opsDesk: Extension; incidentAgent: Extension };
const STAGES = ["starting", "investigating", "root_cause_found", "fix_in_progress", "ready_for_review", "deployed"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).trim();
function ensureMockRepo(repo: string, template: string) {
  if (existsSync(join(repo, ".git"))) return;
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Proactive DPI Agent");
  git(repo, "config", "user.email", "agent@lumen.market");
  const commits = JSON.parse(readFileSync(join(template, "commits.json"), "utf8")) as { dir: string; message: string; author: string; hoursAgo: number }[];
  for (const commit of commits) {
    cpSync(join(template, commit.dir), repo, { recursive: true });
    const [, name, email] = /^(.*) <(.*)>$/.exec(commit.author)!;
    const date = new Date(Date.now() - commit.hoursAgo * 3_600_000).toISOString();
    git(repo, "add", "-A");
    execFileSync("git", ["commit", "-q", "-m", commit.message], { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: date } });
  }
}
function ensureWorktree(repo: string, branch: string, path: string) {
  if (existsSync(join(path, ".git"))) return;
  mkdirSync(dirname(path), { recursive: true });
  try { git(repo, "worktree", "prune"); } catch {}
  let exists = true;
  try { git(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`); } catch { exists = false; }
  if (exists) git(repo, "worktree", "add", "-q", path, branch);
  else git(repo, "worktree", "add", "-q", "-b", branch, path, "main");
}
function branchReview(path: string) {
  if (!existsSync(join(path, ".git"))) return { ahead: 0, head: null, log: "", diffStat: "", diff: "" };
  return { ahead: Number(git(path, "rev-list", "--count", "main..HEAD")), head: git(path, "rev-parse", "--short", "HEAD"), log: git(path, "log", "--format=%h %an: %s", "main..HEAD"), diffStat: git(path, "diff", "--stat", "main...HEAD"), diff: git(path, "diff", "main...HEAD") };
}
function verifyAndCommit(worktree: string, message: string) {
  git(worktree, "add", "-A");
  const changed = git(worktree, "diff", "--cached", "--name-only", "main").split("\n").filter(Boolean);
  if (!changed.length) throw Error("Nothing differs from main yet. Make the fix and a regression test first.");
  const tests = changed.filter((path) => /^test\/.+\.test\.(?:ts|js|mjs|cjs)$/.test(path) && existsSync(join(worktree, path)));
  if (!tests.length) throw Error("Add a regression test under test/ that reproduces the failure.");
  const scratch = mkdtempSync(join(tmpdir(), "fleet-proactive-verify-"));
  let before: { ok: boolean; summary: string };
  try {
    const archive = execFileSync("git", ["archive", "main"], { cwd: worktree, maxBuffer: 8 * 1024 * 1024 });
    const extract = spawnSync("tar", ["-x", "-C", scratch], { input: archive });
    if (extract.status !== 0) throw Error("Could not extract baseline repository");
    for (const test of tests) { mkdirSync(dirname(join(scratch, test)), { recursive: true }); copyFileSync(join(worktree, test), join(scratch, test)); }
    before = runTests(scratch, tests);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
  if (before.ok) throw Error(`The regression test passes on main, so it does not reproduce the failure.\n${before.summary}`);
  const after = runTests(worktree);
  if (!after.ok) throw Error(`The suite fails with the fix.\n${after.summary}`);
  if (spawnSync("git", ["diff", "--cached", "--quiet"], { cwd: worktree }).status !== 0) git(worktree, "commit", "-q", "-m", message);
  return { head: git(worktree, "rev-parse", "--short", "HEAD"), diffStat: git(worktree, "diff", "--stat", "main...HEAD"), before: before.summary, after: after.summary };
}
function runTests(cwd: string, files: string[] = []) {
  const result = spawnSync("node", ["--test", ...files], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME }, timeout: 60_000 });
  const lines = `${result.stdout}${result.stderr}`.split("\n");
  const counts = lines.filter((line) => /^ℹ (tests|pass|fail) /.test(line)).map((line) => line.slice(2));
  const failed = [...new Set(lines.filter((line) => line.startsWith("✖") && !line.startsWith("✖ failing tests")))].slice(0, 5);
  return { ok: result.status === 0, summary: [counts.join(", "), ...failed].filter(Boolean).join("\n") };
}

export class ProactiveHarness {
  private constructor(readonly harness: Harness, readonly root: Conversation, private readonly store: Store, readonly repo: string, readonly worktrees: string, private readonly ops: ProactiveOps, private readonly unlock: () => void, private readonly extension: IncidentExtensions, private readonly deployTask: DeployTask) {}
  static async open(store: Store, dataDir: string, ops: ProactiveOps, template = resolve(import.meta.dirname, "../../proactive-dpi-demo/mock-repo-template")) {
    const rootDir = join(dataDir, "proactive-ops");
    mkdirSync(rootDir, { recursive: true, mode: 0o700 });
    const repo = join(rootDir, "repo");
    const worktrees = join(rootDir, "worktrees");
    ensureMockRepo(repo, template);
    mkdirSync(worktrees, { recursive: true });
    const dbPath = join(dataDir, "proactive-ops-agent.sqlite");
    const unlock = lockFile(`${dbPath}.lock`);
    let opened: Harness | undefined;
    try {
      const registry = createRegistry();
      registry.install(CodingTools);
      const deployTask = createDeployTask(ops);
      const extensions = createIncidentExtension(ops, deployTask);
      registry.install(extensions.opsDesk);
      registry.install(extensions.incidentAgent);
      const shellEnv = Object.fromEntries(["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LANG", "TERM"].flatMap((key) => process.env[key] ? [[key, process.env[key]]] : []));
      opened = await Harness.open(await openNodeSqliteStorage(dbPath), {
        models: store.models,
        registry,
        env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? repo, shellEnv }),
        settings: { progress: { partialIntervalMs: 100, outputIntervalMs: 100 }, toolExecution: "sequential" },
        onReport: (error) => console.error("[proactive durable agent]", error),
      }, ctx);
      const harness = opened!;
      const model = store.routedModel();
      const root = await harness.root(ctx, { agent: { model, cwd: repo, extensions: [extensions.opsDesk] } });
      const service = new ProactiveHarness(harness, root, store, repo, worktrees, ops, unlock, extensions, deployTask);
      store.installProactiveExtensions((sessionId) => service.sessionExtensions(sessionId));
      await service.recover();
      harness.resume();
      return service;
    } catch (error) {
      await opened?.close(ctx).catch(() => {});
      unlock();
      throw error;
    }
  }
  sessionExtensions(sessionId: string): Record<string, Extension> {
    const incident = createIncidentExtension(this.ops, this.deployTask, (conversationId) =>
      this.ops.managedIncidentForAgent(sessionId, conversationId) ?? this.ops.incidentByConversation(conversationId));
    return { [this.extension.opsDesk.name]: this.extension.opsDesk, [incident.incidentAgent.name]: incident.incidentAgent };
  }

  private async recover() {
    await this.recoverDeploys();
    const conversations = await this.harness.snapshot(IncidentConversations, ctx);
    for (const incident of this.ops.incidentRecords()) {
      ensureWorktree(this.repo, incident.branch, incident.worktree);
      if (incident.conversationId || conversations?.items[incident.id]) await this.startIncident(incident);
    }
  }

  prepareIncidentWorktree(incident: OpsIncident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
  }
  private async recoverDeploys() {
    const deploys = await this.harness.snapshot(Deploys, ctx);
    for (const request of Object.values(deploys?.items ?? {})) {
      const incident = this.ops.incidentRecords().find((item) => item.id === request.incidentId);
      if (!incident || incident.deploy.status === request.status) continue;
      incident.deploy = { status: request.status, ...(request.note ? { note: request.note } : {}), updatedAt: Date.now() };
      if (request.status === "deployed") {
        incident.status = "closed";
        incident.report.deployedRevision = request.revision;
        incident.summary = `${request.revision} passed simulated verification; incident closed.`;
      } else if (request.status === "declined" || request.status === "failed" || request.status === "cancelled") {
        incident.status = "blocked";
        incident.summary = `Simulated deployment ${request.status}.`;
      } else if (["awaiting_approval", "deploying", "verifying"].includes(request.status)) {
        incident.status = request.status === "awaiting_approval" ? "ready_for_review" : "fix_in_progress";
        incident.summary = `Simulated deployment is ${request.status}.`;
      }
      incident.updatedAt = Date.now();
      incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
      this.ops.saveIncident(incident);
    }
  }
  async startIncident(incident: OpsIncident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
    let conversation: Conversation | undefined;
    if (incident.conversationId) conversation = await this.harness.conversation(incident.conversationId as never, ctx);
    if (!conversation) {
      const model = this.store.routedModel();
      const conversationId = await this.harness.commit(async (tx) => {
        const conversations = await tx.doc(IncidentConversations);
        const existing = conversations.items[incident.id];
        if (existing) return existing;
        const created = await tx.createConversation({ ownership: { kind: "ownerless" } });
        await configure(tx, created.id, {
          model, thinkingLevel: "low", extensions: [CodingTools, this.extension.incidentAgent], cwd: incident.worktree,
          instructions: `You own ${incident.id}: ${incident.title}. Worktree ${incident.worktree}, branch ${incident.branch}. All deployment is simulated and approval-gated.`,
        });
        const id = created.id as number;
        conversations.items[incident.id] = id;
        return id;
      }, ctx);
      incident.conversationId = conversationId;
      this.ops.saveIncident(incident);
      conversation = await this.harness.conversation(conversationId as never, ctx);
    }
    await conversation!.submit({
      type: "input",
      content: incidentPlaybook(incident),
      requestId: `incident-${incident.id}-brief`,
      whenBusy: "followUp",
    }, ctx);
    this.harness.resume();
    return incident.conversationId;
  }
  async requestDeploy(incidentId: string, commit: string, summary: string) {
    const incident = this.ops.incident(incidentId);
    if (incident.status !== "ready_for_review" || incident.report.commit !== commit)
      throw new Error("Only the reviewed incident commit can be deployed.");
    const taskId = await this.harness.commit(async (tx) => {
      const deploys = await tx.doc(Deploys);
      const existing = Object.values(deploys.items).find((entry) => entry.incidentId === incidentId && entry.status !== "declined");
      if (existing) return existing.id;
      const id = await tx.createTask(this.deployTask, { incidentId, commit }, { ownership: { kind: "conversation" }, conversationId: this.root.id });
      deploys.items[String(id)] = {
        id: Number(id), incidentId, commit, summary, status: "awaiting_approval", revision: null,
        requestedAt: Date.now(), decidedAt: null, note: null, verification: null,
      };
      incident.deploy = { status: "awaiting_approval", updatedAt: Date.now() };
      incident.updatedAt = Date.now();
      this.ops.saveIncident(incident);
      return id;
    }, ctx);
    this.harness.resume();
    return Number(taskId);
  }
  async decide(incidentId: string, approved: boolean, note: string | null) {
    const deploys = await this.harness.snapshot(Deploys, ctx);
    const row = Object.values(deploys?.items ?? {}).find((item) => item.incidentId === incidentId && item.status === "awaiting_approval");
    if (!row) throw new Error("Incident has no pending deploy approval");
    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(Deploys);
      const request = doc.items[String(row.id)];
      if (request.status !== "awaiting_approval") throw new Error("Deploy is no longer awaiting approval");
      request.status = approved ? "deploying" : "declined";
      request.decidedAt = Date.now();
      request.note = note;
      return undefined;
    }, ctx);
    const incident = this.ops.incident(incidentId);
    incident.deploy = { status: approved ? "deploying" : "declined", ...(note ? { note } : {}), updatedAt: Date.now() };
    incident.status = approved ? "fix_in_progress" : "blocked";
    incident.updatedAt = Date.now();
    incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: approved ? "Approved; durable simulated rollout started" : "Deployment declined" });
    this.ops.saveIncident(incident);
    this.harness.resume();
    return incident;
  }
  async decideManaged(row: SessionRow, incidentId: string, approved: boolean, note: string | null) {
    const incident = this.ops.incident(incidentId);
    const h = this.store.harness(row);
    const deploys = await h.snapshot(Deploys, ctx);
    const request = Object.values(deploys?.items ?? {}).find((item) => item.incidentId === incidentId && item.status === "awaiting_approval");
    if (!request) throw new Error("Incident has no pending deploy approval in this session");
    const currentTask = await h.getTask(request.id as never, ctx);
    const replace = !currentTask || (currentTask.state.status === "terminal" && currentTask.state.outcome.status !== "completed");
    const agentId = replace ? this.ops.managedAgentForIncident(row.id, incidentId) : undefined;
    if (replace && agentId === undefined) throw new Error("Incident agent is not mapped in this session");
    await h.commit(async (tx) => {
      const doc = await tx.doc(Deploys);
      const pending = doc.items[String(request.id)];
      if (!pending || pending.status !== "awaiting_approval") throw new Error("Deploy is no longer awaiting approval");
      if (approved && replace) {
        const id = await tx.createTask(this.deployTask, { incidentId, commit: pending.commit }, { ownership: { kind: "conversation" }, conversationId: agentId! as never });
        pending.status = "failed";
        pending.note = "Previous durable task was orphaned; restarted after approval.";
        doc.items[String(id)] = { ...pending, id: Number(id), status: "deploying", decidedAt: Date.now(), note };
      } else {
        pending.status = approved ? "deploying" : "declined";
        pending.decidedAt = Date.now();
        pending.note = note;
      }
    }, ctx);
    incident.deploy = { status: approved ? "deploying" : "declined", ...(note ? { note } : {}), updatedAt: Date.now() };
    incident.status = approved ? "fix_in_progress" : "blocked";
    incident.updatedAt = Date.now();
    incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: approved ? (replace ? "Approved; replaced interrupted durable rollout and restarted simulation" : "Approved; durable simulated rollout started") : "Deployment declined" });
    this.ops.saveIncident(incident);
    h.resume();
    return incident;
  }
  review(incidentId: string) { const incident = this.ops.incident(incidentId); return { ...incident, ...branchReview(incident.worktree), report: incident.report }; }
  close() { return this.harness.close(ctx).finally(this.unlock); }
}

export function createDeployTask(ops: ProactiveOps) {
  return defineTask<DeployInput, DeployCheckpoint, DeployResult>({
    name: "ops.deploy", version: 1, initial: () => ({ phase: "approval" }),
    phases: {
      approval: async (task, runtime, context) => {
        for (;;) {
          const request = (await runtime.snapshot(Deploys, context))?.items[String(task.id)];
          if (request?.status === "declined") {
            await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: { approved: false, note: request.note, revision: null, checkouts: 0, errors: 0 } } }), context);
            return;
          }
          if (request?.status === "deploying") {
            const revision = `sim-${task.input.incidentId.toLowerCase()}-${task.input.commit.slice(0, 7)}`;
            await runtime.commit(async (tx) => {
              (await tx.doc(Deploys)).items[String(task.id)].revision = revision;
              return { status: "running", checkpoint: { phase: "rollout", revision } };
            }, context);
            return;
          }
          await runtime.sleep(runtime.now() + 400, context);
        }
      },
      rollout: async (task, runtime, context) => {
        const revision = (task.state.checkpoint as DeployCheckpoint).revision!;
        await runtime.sleep(runtime.now() + 1000, context);
        await runtime.commit(async (tx) => {
          (await tx.doc(Deploys)).items[String(task.id)].status = "verifying";
          return { status: "running", checkpoint: { phase: "verify", revision, liveAt: runtime.now() } };
        }, context);
      },
      verify: async (task, runtime, context) => {
        const checkpoint = task.state.checkpoint as DeployCheckpoint;
        await runtime.sleep(runtime.now() + 1000, context);
        const checkouts = 3;
        const errors = 0;
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(Deploys);
          const request = doc.items[String(task.id)];
          request.status = errors === 0 ? "deployed" : "failed";
          request.verification = { checkouts, errors };
          const incident = ops.incident(request.incidentId);
          incident.status = errors === 0 ? "closed" : "blocked";
          incident.deploy = { status: request.status, updatedAt: runtime.now() };
          incident.report.deployedRevision = errors === 0 ? checkpoint.revision! : null;
          incident.summary = errors === 0 ? `${checkpoint.revision} passed simulated verification: ${checkouts} checkouts, ${errors} errors; incident closed.` : "Simulated verification failed.";
          incident.updatedAt = runtime.now();
          incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
          ops.saveIncident(incident);
          return { status: "terminal", outcome: errors === 0 ? { status: "completed", result: { approved: true, note: request.note, revision: checkpoint.revision!, checkouts, errors } } : { status: "failed", error: { message: "Simulated verification failed" } } };
        }, context);
      },
    },
    abort: async (task, runtime, context) => {
      await runtime.commit(async (tx) => {
        const request = (await tx.doc(Deploys)).items[String(task.id)];
        if (request && ["awaiting_approval", "deploying", "verifying"].includes(request.status)) request.status = "cancelled";
        return { status: "terminal", outcome: { status: "aborted" } };
      }, context);
    },
  });
}

function createIncidentExtension(
  ops: ProactiveOps,
  deployTask: DeployTask,
  resolveIncident: (conversationId: number) => OpsIncident = (conversationId) => ops.incidentByConversation(conversationId),
): IncidentExtensions {
  const ownIncident = (api: Pick<ToolExecutionApi, "conversationId">) =>
    resolveIncident(Number(api.conversationId));
  const queryLogs = defineTool({
    name: "query_logs",
    description: "Search the reviewed mock production log stream. Returns newest first, with Jev verdicts. Use full=true to inspect the complete reviewed entry.",
    parameters: Type.Object({
      since_minutes: Type.Optional(Type.Number({ minimum: 1, maximum: 1440 })),
      service: Type.Optional(Type.String()),
      route: Type.Optional(Type.String()),
      status: Type.Optional(Type.Integer()),
      revision: Type.Optional(Type.String()),
      text: Type.Optional(Type.String()),
      jev: Type.Optional(Type.Union(["normal", "suspicious", "incident"].map((decision) => Type.Literal(decision)))),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
      full: Type.Optional(Type.Boolean()),
    }),
    replay: "safe",
    execute: async (args) => ({ content: [{ type: "text", text: JSON.stringify(ops.queryLogs(args), null, 2) }] }),
  });
  const logSummary = defineTool({
    name: "log_summary",
    description: "Aggregate traffic, errors, Jev verdicts, revisions and flagged fingerprints in the mock stream.",
    parameters: Type.Object({ since_minutes: Type.Optional(Type.Number({ minimum: 1, maximum: 1440 })), service: Type.Optional(Type.String()) }),
    replay: "safe",
    execute: async (args) => ({ content: [{ type: "text", text: ops.logSummary(args) }] }),
  });
  const listIncidents = defineTool({
    name: "list_incidents",
    description: "List incidents opened by the watcher, with status and branch.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async () => ({ content: [{ type: "text", text: JSON.stringify(ops.incidentRecords(), null, 2) }] }),
  });
  const updateIncident = defineTool({
    name: "update_incident",
    description: "Advance your incident through investigating, root_cause_found, and fix_in_progress, in order. Use blocked if progress is impossible.",
    parameters: Type.Object({
      status: Type.Union(["investigating", "root_cause_found", "fix_in_progress", "blocked"].map((status) => Type.Literal(status))),
      summary: Type.String({ description: "One or two sentences for the on-call engineer" }),
      root_cause: Type.Optional(Type.String()),
    }),
    replay: "safe",
    execute: async (args, api) => {
      const incident = await ownIncident(api);
      const previous = [...incident.timeline].reverse().find((entry) => entry.status !== "blocked")?.status ?? "starting";
      const reached = STAGES.indexOf(previous);
      const next = STAGES.indexOf(args.status as string);
      if (args.status !== "blocked" && next > reached + 1)
        throw Error(`Report ${STAGES[reached + 1]} first. Stages go in order and none can be skipped.`);
      incident.status = args.status as string;
      incident.summary = args.summary;
      if (args.root_cause) incident.report.rootCause = args.root_cause;
      incident.updatedAt = Date.now();
      incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
      ops.saveIncident(incident);
      return { content: [{ type: "text", text: `${incident.id} is now ${incident.status}.` }] };
    },
  });
  const submitFix = defineTool({
    name: "submit_fix",
    description: "Require a regression test that fails on main and the full test suite to pass on the incident branch; then commit the fix for review.",
    parameters: Type.Object({
      summary: Type.String(), root_cause: Type.String(), fix: Type.String(),
      commit_message: Type.String({ description: "fix(<area>): <change> (<incident id>)" }),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const incident = await ownIncident(api);
      if (!["fix_in_progress", "ready_for_review"].includes(incident.status))
        throw Error("Report fix_in_progress with update_incident first.");
      const proof = verifyAndCommit(incident.worktree, args.commit_message);
      incident.status = "ready_for_review";
      incident.summary = args.summary;
      incident.report = {
        rootCause: args.root_cause, fix: args.fix,
        tests: `Regression test on main: ${proof.before}\nFull suite with fix: ${proof.after}`,
        commit: proof.head, diffStat: proof.diffStat, deployedRevision: null,
      };
      incident.updatedAt = Date.now();
      incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
      ops.saveIncident(incident);
      const cardKey = `${incident.id}:${proof.head}`;
      await api.commit(async (tx) => {
        const cards = await tx.doc(IncidentReviewCards);
        if (cards.items[cardKey]) return;
        cards.items[cardKey] = true;
        await tx.appendEntry(api.conversationId, {
          kind: "fleet.proactive.incident-review",
          data: {
            incidentId: incident.id, title: incident.title, service: incident.service, branch: incident.branch,
            commit: proof.head, summary: incident.summary, rootCause: incident.report.rootCause,
            fix: incident.report.fix, tests: incident.report.tests, diffStat: incident.report.diffStat,
            text: `Review ${incident.id} · ${incident.title}`,
          },
        });
      }, context);
      return { content: [{ type: "text", text: `${incident.id} committed ${proof.head} on ${incident.branch}; ready for review.\n${incident.report.tests}\n${proof.diffStat}` }] };
    },
  });
  const deploy = defineTool({
    name: "deploy",
    description: "Request on-call approval after submit_fix. Runs only the durable simulated rollout and verification task; it cannot deploy externally.",
    parameters: Type.Object({ summary: Type.String({ description: "Why this reviewed fix is safe to simulate" }) }),
    replay: "safe",
    execute: async (args, api, context) => {
      const incident = await ownIncident(api);
      if (incident.status !== "ready_for_review" || !incident.report.commit)
        throw Error("Nothing to deploy yet. Run submit_fix first.");
      let taskId = await api.commit(async (tx) => {
        const doc = await tx.doc(Deploys);
        const existing = Object.values(doc.items).find((item) =>
          item.incidentId === incident.id && item.commit === incident.report.commit &&
          ["awaiting_approval", "deploying", "verifying", "deployed"].includes(item.status));
        if (existing) return existing.id as never;
        const id = await tx.createTask(deployTask, { incidentId: incident.id, commit: incident.report.commit! }, { ownership: { kind: "conversation" }, conversationId: api.conversationId });
        doc.items[String(id)] = {
          id: Number(id), incidentId: incident.id, commit: incident.report.commit!, summary: args.summary,
          status: "awaiting_approval", revision: null, requestedAt: Date.now(), decidedAt: null, note: null, verification: null,
        };
        incident.deploy = { status: "awaiting_approval", updatedAt: Date.now() };
        incident.updatedAt = Date.now();
        ops.saveIncident(incident);
        return id;
      }, context);
      const existingTask = await api.getTask(taskId, context);
      if (!existingTask || (existingTask.state.status === "terminal" && existingTask.state.outcome.status !== "completed")) {
        taskId = await api.commit(async (tx) => {
          const doc = await tx.doc(Deploys);
          const previous = doc.items[String(taskId)];
          if (!previous) throw Error("The interrupted deploy request disappeared.");
          const approved = previous.status === "deploying" || previous.status === "verifying";
          const id = await tx.createTask(deployTask, { incidentId: incident.id, commit: previous.commit }, { ownership: { kind: "conversation" }, conversationId: api.conversationId });
          previous.status = "failed";
          previous.note = "Previous durable task was orphaned; a replacement was created.";
          doc.items[String(id)] = {
            ...previous, id: Number(id), status: approved ? "deploying" : "awaiting_approval",
            decidedAt: approved ? previous.decidedAt : null,
          };
          incident.deploy = { status: approved ? "deploying" : "awaiting_approval", updatedAt: Date.now() };
          incident.updatedAt = Date.now();
          ops.saveIncident(incident);
          return id;
        }, context);
      }
      await api.details({ deployTaskId: Number(taskId) }, context);
      const outcome = await api.waitForTask(taskId, context);
      if (outcome.state.outcome.status === "completed" && outcome.state.outcome.result.approved) {
        const result = outcome.state.outcome.result;
        return { content: [{ type: "text", text: `Simulated rollout ${result.revision} verified ${result.checkouts} checkouts with ${result.errors} errors. No external deployment occurred.` }] };
      }
      if (outcome.state.outcome.status === "completed") {
        const note = outcome.state.outcome.result.note;
        return { content: [{ type: "text", text: `The engineer declined${note ? `: ${note}` : ""}. Nothing was deployed.` }] };
      }
      throw Error(`Simulated rollout ${outcome.state.outcome.status}.`);
    },
  });
  const opsDesk = defineExtension({
    name: "proactive-ops-desk",
    tools: [queryLogs, logSummary, listIncidents],
    sections: [section("ops_desk", () => "You are the Fleet Ops desk for the Lumen Market mock service. Jev reviews bounded mock production logs. Use query_logs, log_summary, and list_incidents to answer the on-call engineer. You do not edit code or deploy.", { tag: false })],
  });
  const blockedGit = /\bgit\s+(push|merge|rebase|switch|worktree|reset\s+--hard|branch\s+-[dDmM]|checkout\s+(-b|-B|main\b|master\b))/;
  const incidentAgent = defineExtension({
    name: "proactive-incident-agent",
    tools: [queryLogs, logSummary, updateIncident, submitFix, deploy],
    tasks: [deployTask],
    sections: [section("incident_playbook", () => "You investigate a mock production incident in an isolated reviewed worktree. Follow the initial playbook; never push, merge, rebase, switch branches, or touch main. Use the Ops tools for logs. Deployment is simulator-only.", { tag: false })],
    hooks: [hook(ToolTask, {
      beforeTool: (call) => {
        if (call.name !== "bash") return undefined;
        const command = String((call.arguments as { command?: unknown }).command ?? "");
        if (!blockedGit.test(command)) return undefined;
        return { block: "Incident guard: stay on your incident branch. Push, merge, rebase, branch switching, and worktree changes are forbidden; a human reviews the branch." };
      },
    })],
  });
  return { opsDesk, incidentAgent };
}
export function incidentPlaybook(incident: OpsIncident) {
  return `Investigate ${incident.id}: ${incident.title}. Jev observed repeated ${incident.service} failures near revision ${incident.revision}. Work only in this isolated worktree on branch ${incident.branch}; main is the production baseline. Host shell is available but may not push, merge, rebase, switch branch, or alter worktrees.\n\n1. Report investigating; summarize logs and query the matching full log rows.\n2. Use git log/show and read the top stack frame to establish root cause.\n3. Report root_cause_found, then fix_in_progress. Make the smallest fix and add a regression test under test/.\n4. Call submit_fix: the test must fail on main and the entire suite must pass on this branch.\n5. Summarize impact/root cause/fix/proof and call deploy; it waits for human approval and performs only a simulated rollout.\n\nBe concise. Never deploy externally.`;
}
