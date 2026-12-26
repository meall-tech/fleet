import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { bool, int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { configure, defineDoc, defineExtension, defineTask, defineTool, Harness, section, hook, ToolTask, type Conversation, type Extension, type Task, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import type { PackContributions, PackHost, PackSession } from "../../../apps/fleet-sdk/src/node/pack-host.js";
import type { FleetWatcher } from "./watcher.js";
import { JobRuns, startJobRun } from "../../../apps/fleet-sdk/src/node/job-runtime.js";
import type { JobDef } from "../../../apps/fleet-sdk/src/jobs.js";
import type { ConversationId, TaskId, Tx } from "@earendil-works/pi-durable";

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
type DeployCheckpoint =
  | { phase: "approval" }
  | { phase: "rollout"; revision: string; wakeAt?: number }
  | { phase: "verify"; revision: string; liveAt: number; wakeAt?: number };
type DeployResult = { approved: boolean; note: string | null; revision: string | null; checkouts: number; errors: number };
type DeployTask = Task<DeployInput, DeployCheckpoint, DeployResult, object>;
export const Deploys = defineDoc({
  kind: "fleet.proactive.deploys",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} as Record<string, DeployRecord> }),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});
export const IncidentConversations = defineDoc({
  kind: "fleet.proactive.incident-conversations",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} as Record<string, number> }),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});
export const IncidentReviewCards = defineDoc({
  kind: "fleet.proactive.incident-review-cards",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} as Record<string, true> }),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});

type IncidentExtensions = { opsDesk: Extension; incidentAgent: Extension };
const STAGES = ["starting", "investigating", "root_cause_found", "fix_in_progress", "ready_for_review", "deployed"];
export const DeployJob: JobDef = {
  id: "ops.deploy", version: 1, packId: "fleet-watcher", title: "Simulated incident deployment",
  summary: "Approval, simulated rollout, and verification with durable checkpoints.",
  phases: [
    { id: "approval", label: "Approval", summary: "Wait for explicit human approval", kind: "approval" },
    { id: "rollout", label: "Rollout", summary: "Simulate rollout without external deployment" },
    { id: "verify", label: "Verify", summary: "Verify the simulated health check" },
  ],
  inputs: [], approval: true, resultPath: "/proactive/deploy", seconds: 3,
};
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

export class WatcherHarness {
  private readonly pendingBriefs = new Map<string, { incident: OpsIncident; conversation: Conversation }>();
  private constructor(readonly harness: Harness, readonly root: Conversation, private readonly host: PackHost, readonly repo: string, readonly worktrees: string, private readonly ops: FleetWatcher, private readonly extension: IncidentExtensions, private readonly deployTask: DeployTask) {}
  static async open(host: PackHost, ops: FleetWatcher, template: string, rootDir: string) {
    mkdirSync(rootDir, { recursive: true, mode: 0o700 });
    const repo = join(rootDir, "repo");
    const worktrees = join(rootDir, "worktrees");
    ensureMockRepo(repo, template);
    mkdirSync(worktrees, { recursive: true });
    const legacyPath = join(host.legacyDataDir, "proactive-ops-agent.sqlite");
    const deployTask = createDeployTask(ops);
    const extension = createIncidentExtension(ops, deployTask);
    const harness = await host.durable.open("proactive-ops-agent", {
      cwd: repo, extensions: [CodingTools, extension.opsDesk, extension.incidentAgent], tasks: [deployTask],
      ...(existsSync(legacyPath) ? { legacyPath } : {}),
    }, ctx);
    const root = await harness.root(ctx, { agent: { model: host.models.resolve(), cwd: repo, extensions: [extension.opsDesk] } });
    const service = new WatcherHarness(harness, root, host, repo, worktrees, ops, extension, deployTask);
    await service.recover();
    return service;
  }
  sessionContributions(session: PackSession): PackContributions {
    const extensions = createIncidentExtension(this.ops, this.deployTask, (conversationId) => {
      const incident = this.ops.managedIncidentForAgent(session.id, conversationId);
      if (!incident) throw Error("This session agent does not own a managed incident");
      return incident;
    });
    return {
      readOnlyTools: ["query_logs", "log_summary", "list_incidents"],
      extensions: [
        { extension: extensions.opsDesk, selection: "managed", title: "Ops Desk", description: "Reviewed logs and incident summaries." },
        { extension: extensions.incidentAgent, selection: "managed", title: "Incident agent", description: "Isolated investigation and approval-gated simulated rollout." },
      ],
      jobs: [{
        definition: DeployJob, task: this.deployTask,
        start: async (tx, input) => {
          this.ops.requireAdmission();
          const incident = this.ops.managedIncidentForAgent(session.id, Number(input.conversationId));
          if (!incident || incident.status !== "ready_for_review" || !incident.report.commit)
            throw Error("Only the canonical agent's reviewed incident commit can be deployed");
          return createDeployRun(tx, this.ops, this.deployTask, incident, { ...input, summary: incident.summary });
        },
      }],
      documents: [Deploys, IncidentConversations, IncidentReviewCards].map((token) => ({ token, expose: "none" as const })),
    };
  }
  async ready(session: PackSession) {
    for (const incident of this.ops.incidentRecords()) {
      const managed = await session.findAgent(`incident:${incident.id}`, ctx);
      const mapped = this.ops.managedAgentForIncident(session.id, incident.id);
      if (mapped !== undefined && (!managed || managed.summary.id !== mapped)) throw Error(`Canonical incident identity missing for ${session.id}/${incident.id}`);
      if (managed) {
        this.ops.bindManagedIncidentAgent(session.id, managed.summary.id, incident.id);
        if ((await managed.conversation.agent(ctx)).cwd !== incident.worktree)
          await session.configureAgent(`incident:${incident.id}`, { cwd: incident.worktree }, ctx);
      }
    }
    await this.recoverDeploys(session.harness);
    for (const [id, pending] of this.pendingBriefs) {
      if (!this.ops.acceptingWork) break;
      await pending.conversation.submit({
        type: "input", content: incidentPlaybook(pending.incident),
        requestId: `incident-${id}-brief`, whenBusy: "followUp",
      }, ctx);
      this.pendingBriefs.delete(id);
    }
  }

  private async recover() {
    await this.recoverDeploys();
    const conversations = await this.harness.snapshot(IncidentConversations, ctx);
    for (const incident of this.ops.incidentRecords()) {
      ensureWorktree(this.repo, incident.branch, incident.worktree);
      if (incident.conversationId || conversations?.items[incident.id]) await this.restoreIncident(incident);
    }
  }

  prepareIncidentWorktree(incident: OpsIncident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
  }
  private async recoverDeploys(harness = this.harness) {
    const deploys = await harness.snapshot(Deploys, ctx);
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
  /** Ensure the durable ownerless incident conversation exists (created atomically with its record) and queue its brief. */
  async kickoffIncident(incident: OpsIncident) { return this.restoreIncident(incident); }
  private async restoreIncident(incident: OpsIncident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
    let conversation: Conversation | undefined;
    if (incident.conversationId) conversation = await this.harness.conversation(incident.conversationId as never, ctx);
    if (incident.conversationId && !conversation) throw Error(`Missing legacy incident conversation ${incident.conversationId}`);
    if (!conversation) {
      const model = this.host.models.resolve();
      const conversationId = await this.harness.commit(async (tx) => {
        const conversations = await tx.doc(IncidentConversations);
        const existing = conversations.items[incident.id];
        if (existing) return existing;
        const created = await tx.createConversation({ ownership: { kind: "ownerless" } });
        await configure(tx, created.id, {
          model, thinkingLevel: "low",
          extensions: [...(this.ops.toolAllowed("bash") ? [CodingTools] : []), this.extension.incidentAgent], cwd: incident.worktree,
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
    if (!conversation) throw Error(`Missing legacy incident conversation for ${incident.id}`);
    this.pendingBriefs.set(incident.id, { incident, conversation });
    return incident.conversationId;
  }
  async requestDeploy(incidentId: string, commit: string, summary: string) {
    this.ops.requireAdmission();
    const incident = this.ops.incident(incidentId);
    if (incident.status !== "ready_for_review" || incident.report.commit !== commit)
      throw new Error("Only the reviewed incident commit can be deployed.");
    const taskId = await this.harness.commit(async (tx) => {
      const deploys = await tx.doc(Deploys);
      const existing = Object.values(deploys.items).find((entry) => entry.incidentId === incidentId && entry.status !== "declined");
      if (existing) return existing.id;
      const id = await createDeployRun(tx, this.ops, this.deployTask, incident, {
        conversationId: this.root.id, summary, startedBy: "you", now: Date.now(),
      });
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
  async decideManaged(row: PackSession, incidentId: string, approved: boolean, note: string | null) {
    const incident = this.ops.incident(incidentId);
    const h = row.harness;
    const deploys = await h.snapshot(Deploys, ctx);
    const request = Object.values(deploys?.items ?? {}).find((item) => item.incidentId === incidentId && item.status === "awaiting_approval");
    if (!request) throw new Error("Incident has no pending deploy approval in this session");
    const currentTask = await h.getTask(request.id as never, ctx);
    const replace = !currentTask || (currentTask.state.status === "terminal" && currentTask.state.outcome.status !== "completed");
    const agentId = this.ops.managedAgentForIncident(row.id, incidentId);
    if (agentId === undefined) throw new Error("Incident agent is not mapped in this session");
    await h.commit(async (tx) => {
      const doc = await tx.doc(Deploys);
      const pending = doc.items[String(request.id)];
      if (!pending || pending.status !== "awaiting_approval") throw new Error("Deploy is no longer awaiting approval");
      if (approved && replace) {
        const id = await createDeployRun(tx, this.ops, this.deployTask, incident, {
          conversationId: agentId as ConversationId, summary: pending.summary,
          startedBy: "you", now: Date.now(), replace: true,
        });
        pending.status = "failed";
        pending.note = "Previous durable task was orphaned; restarted after approval.";
        doc.items[String(id)] = { ...pending, id: Number(id), status: "deploying", decidedAt: Date.now(), note };
        await setDeployJobState(tx, agentId as ConversationId, id, "running", "rollout", Date.now());
      } else {
        pending.status = approved ? "deploying" : "declined";
        pending.decidedAt = Date.now();
        pending.note = note;
        await setDeployJobState(tx, agentId as ConversationId, request.id as TaskId, approved ? "running" : "declined", approved ? "rollout" : "approval", Date.now());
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
}

async function createDeployRun(
  tx: Tx, ops: FleetWatcher, task: DeployTask, incident: OpsIncident,
  input: { conversationId: ConversationId; summary: string; startedBy: "agent" | "you"; owner?: TaskId; toolCallId?: string; now: number; replace?: boolean },
): Promise<TaskId<DeployResult>> {
  const doc = await tx.doc(Deploys);
  if (!input.replace) {
    const existing = Object.values(doc.items).find((item) => item.incidentId === incident.id && item.commit === incident.report.commit &&
      ["awaiting_approval", "deploying", "verifying", "deployed"].includes(item.status));
    if (existing) return existing.id as TaskId<DeployResult>;
    ops.requireAdmission();
    if (incident.status !== "ready_for_review") throw Error("Nothing to deploy yet. Run submit_fix first.");
  }
  if (!incident.report.commit) throw Error("Incident has no reviewed commit");
  const id = await startJobRun(tx, {
    ...input, definition: DeployJob, task, values: {}, input: { incidentId: incident.id, commit: incident.report.commit },
  }) as TaskId<DeployResult>;
  doc.items[String(id)] = {
    id: Number(id), incidentId: incident.id, commit: incident.report.commit, summary: input.summary,
    status: "awaiting_approval", revision: null, requestedAt: input.now, decidedAt: null, note: null, verification: null,
  };
  await setDeployJobState(tx, input.conversationId, id, "waiting", "approval", input.now);
  return id;
}

async function setDeployJobState(
  tx: Tx, conversationId: ConversationId, id: TaskId,
  status: "running" | "waiting" | "completed" | "declined" | "aborted", phase: string, now: number,
) {
  const run = (await tx.doc(JobRuns, conversationId)).items[String(id)];
  // Historical ops.deploy tasks predate the standard job document.
  if (!run) return;
  run.status = status;
  run.phase = phase;
  run.updatedAt = now;
  run.approval = status === "waiting" ? "pending" : status === "declined" ? "declined" : status === "aborted" ? "cancelled" : "approved";
  const active = run.phases.findIndex((item) => item.id === phase);
  run.phases.forEach((item, index) => {
    item.status = index < active || status === "completed" ? "done" : index > active ? "pending" : status === "waiting" ? "waiting" : status === "aborted" || status === "declined" ? "aborted" : "running";
    if (index === active && item.startedAt === undefined) item.startedAt = now;
    if (item.status === "done" || item.status === "aborted") item.endedAt = now;
  });
  if (status === "completed" || status === "declined" || status === "aborted") run.endedAt = now;
}

export function createDeployTask(ops: FleetWatcher) {
  return defineTask<DeployInput, DeployCheckpoint, DeployResult>({
    name: "ops.deploy", version: 1, initial: () => ({ phase: "approval" }),
    phases: {
      approval: async (task, runtime, context) => {
        for (;;) {
          let request = (await runtime.snapshot(Deploys, context))?.items[String(task.id)];
          if (!request) throw Error("Durable deploy request is missing");
          const run = (await runtime.snapshot(JobRuns, runtime.conversationId, context))?.items[String(task.id)];
          if (request.status === "awaiting_approval" && (run?.approval === "approved" || run?.approval === "declined")) {
            await runtime.commit(async (tx) => {
              const pending = (await tx.doc(Deploys)).items[String(task.id)];
              if (pending.status === "awaiting_approval") {
                pending.status = run.approval === "approved" ? "deploying" : "declined";
                pending.decidedAt = runtime.now();
              }
              return undefined;
            }, context);
            request = (await runtime.snapshot(Deploys, context))!.items[String(task.id)];
          }
          if (request.status === "declined") {
            await runtime.commit(async (tx) => {
              await setDeployJobState(tx, runtime.conversationId, task.id, "declined", "approval", runtime.now());
              return { status: "terminal", outcome: { status: "completed", result: { approved: false, note: request.note, revision: null, checkouts: 0, errors: 0 } } };
            }, context);
            return;
          }
          if (request?.status === "deploying") {
            const revision = `sim-${task.input.incidentId.toLowerCase()}-${task.input.commit.slice(0, 7)}`;
            await runtime.commit(async (tx) => {
              (await tx.doc(Deploys)).items[String(task.id)].revision = revision;
              await setDeployJobState(tx, runtime.conversationId, task.id, "running", "rollout", runtime.now());
              return { status: "running", checkpoint: { phase: "rollout", revision } };
            }, context);
            return;
          }
          await runtime.sleepUntil(runtime.now() + 400, task.state.checkpoint, context);
          return;
        }
      },
      rollout: async (task, runtime, context) => {
        const revision = task.state.checkpoint.revision;
        const wakeAt = task.state.checkpoint.wakeAt ?? runtime.now() + 1000;
        if (runtime.now() < wakeAt) {
          await runtime.sleepUntil(wakeAt, { ...task.state.checkpoint, wakeAt }, context);
          return;
        }
        await runtime.commit(async (tx) => {
          (await tx.doc(Deploys)).items[String(task.id)].status = "verifying";
          await setDeployJobState(tx, runtime.conversationId, task.id, "running", "verify", runtime.now());
          return { status: "running", checkpoint: { phase: "verify", revision, liveAt: runtime.now() } };
        }, context);
      },
      verify: async (task, runtime, context) => {
        const checkpoint = task.state.checkpoint;
        const wakeAt = checkpoint.wakeAt ?? (checkpoint.liveAt ?? runtime.now()) + 1000;
        if (runtime.now() < wakeAt) {
          await runtime.sleepUntil(wakeAt, { ...checkpoint, wakeAt }, context);
          return;
        }
        const checkouts = 3;
        const errors = 0;
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(Deploys);
          const request = doc.items[String(task.id)];
          request.status = errors === 0 ? "deployed" : "failed";
          request.verification = { checkouts, errors };
          await setDeployJobState(tx, runtime.conversationId, task.id, "completed", "verify", runtime.now());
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
        await setDeployJobState(tx, runtime.conversationId, task.id, "aborted", "approval", runtime.now());
        return { status: "terminal", outcome: { status: "aborted" } };
      }, context);
    },
  });
}

export function createIncidentExtension(
  ops: FleetWatcher,
  deployTask: DeployTask,
  resolveIncident: (conversationId: number) => OpsIncident = (conversationId) => ops.incidentByConversation(conversationId),
): IncidentExtensions {
  const ownIncident = (api: Pick<ToolExecutionApi, "conversationId">) =>
    resolveIncident(Number(api.conversationId));
  const queryLogs = defineTool({
    name: "query_logs",
    description: "Search the reviewed mock production log stream. Returns newest first, with Jev verdicts. Use full=true to inspect the complete reviewed entry.",
    parameters: obj({
      since_minutes: opt(int({ minimum: 1, maximum: 1440 })),
      service: opt(str()),
      route: opt(str()),
      status: opt(int()),
      revision: opt(str()),
      text: opt(str()),
      jev: opt(oneOf(["normal", "suspicious", "incident"])),
      limit: opt(int({ minimum: 1, maximum: 100 })),
      full: opt(bool()),
    }),
    replay: "safe",
    execute: async (args) => ({ output: [{ type: "text", text: JSON.stringify(ops.queryLogs(args), null, 2) }] }),
  });
  const logSummary = defineTool({
    name: "log_summary",
    description: "Aggregate traffic, errors, Jev verdicts, revisions and flagged fingerprints in the mock stream.",
    parameters: obj({ since_minutes: opt(int({ minimum: 1, maximum: 1440 })), service: opt(str()) }),
    replay: "safe",
    execute: async (args) => ({ output: [{ type: "text", text: ops.logSummary(args) }] }),
  });
  const listIncidents = defineTool({
    name: "list_incidents",
    description: "List incidents opened by the watcher, with status and branch.",
    parameters: obj({}),
    replay: "safe",
    execute: async () => ({ output: [{ type: "text", text: JSON.stringify(ops.incidentRecords(), null, 2) }] }),
  });
  const updateIncident = defineTool({
    name: "update_incident",
    description: "Advance your incident through investigating, root_cause_found, and fix_in_progress, in order. Use blocked if progress is impossible.",
    parameters: obj({
      status: oneOf(["investigating", "root_cause_found", "fix_in_progress", "blocked"]),
      summary: str({ description: "One or two sentences for the on-call engineer" }),
      root_cause: opt(str()),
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
      return { output: [{ type: "text", text: `${incident.id} is now ${incident.status}.` }] };
    },
  });
  const submitFix = defineTool({
    name: "submit_fix",
    description: "Require a regression test that fails on main and the full test suite to pass on the incident branch; then commit the fix for review.",
    parameters: obj({
      summary: str(), root_cause: str(), fix: str(),
      commit_message: str({ description: "fix(<area>): <change> (<incident id>)" }),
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
      return { output: [{ type: "text", text: `${incident.id} committed ${proof.head} on ${incident.branch}; ready for review.\n${incident.report.tests}\n${proof.diffStat}` }] };
    },
  });
  const deploy = defineTool({
    name: "deploy",
    description: "Request on-call approval after submit_fix. Runs only the durable simulated rollout and verification task; it cannot deploy externally.",
    parameters: obj({ summary: str({ description: "Why this reviewed fix is safe to simulate" }) }),
    replay: "safe",
    execute: async (args, api, context) => {
      const incident = await ownIncident(api);
      let taskId = await api.commit(async (tx) => {
        const id = await createDeployRun(tx, ops, deployTask, incident, {
          conversationId: api.conversationId, summary: args.summary, startedBy: "agent",
          owner: api.taskId, toolCallId: api.callId, now: Date.now(),
        });
        const request = (await tx.doc(Deploys)).items[String(id)];
        incident.deploy = { status: request.status, ...(request.note ? { note: request.note } : {}), updatedAt: Date.now() };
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
          const id = await createDeployRun(tx, ops, deployTask, incident, {
            conversationId: api.conversationId, summary: previous.summary, startedBy: "agent",
            owner: api.taskId, toolCallId: api.callId, now: Date.now(), replace: true,
          });
          previous.status = "failed";
          previous.note = "Previous durable task was orphaned; a replacement was created.";
          doc.items[String(id)] = {
            ...previous, id: Number(id), status: approved ? "deploying" : "awaiting_approval",
            decidedAt: approved ? previous.decidedAt : null,
          };
          await setDeployJobState(tx, api.conversationId, id, approved ? "running" : "waiting", approved ? "rollout" : "approval", Date.now());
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
        return { output: [{ type: "text", text: `Simulated rollout ${result.revision} verified ${result.checkouts} checkouts with ${result.errors} errors. No external deployment occurred.` }] };
      }
      if (outcome.state.outcome.status === "completed") {
        const note = outcome.state.outcome.result.note;
        return { output: [{ type: "text", text: `The engineer declined${note ? `: ${note}` : ""}. Nothing was deployed.` }] };
      }
      throw Error(`Simulated rollout ${outcome.state.outcome.status}.`);
    },
  });
  const configureWatcher = defineTool({
    name: "configure_watcher",
    description: "View or edit watcher settings: streamCommand, questions, provider, model, thresholds, playbook, toolAllowlist. Passing settings applies validated fields immediately; a changed streamCommand is stored as a pending edit that a human must approve before it takes effect.",
    parameters: obj({ settings: opt(obj({})) }),
    replay: "safe",
    execute: async (args) => {
      const current = ops.getSettings();
      if (!args.settings) return { output: [{ type: "text", text: JSON.stringify({ settings: current, pendingStreamCommand: ops.pendingStreamCommand() }, null, 2) }] };
      const result = ops.applySettings(args.settings);
      return { output: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    },
  });
  const opsDesk = defineExtension({
    name: "proactive-ops-desk",
    tools: [queryLogs, logSummary, listIncidents, configureWatcher],
    sections: [section("ops_desk", () => "You are the Fleet Watcher ops desk. Jev reviews the configured log stream (or the built-in mock stream when no external stream command is set). Use query_logs, log_summary, and list_incidents to answer the on-call engineer, and configure_watcher to view or edit watcher settings; a changed stream command stays pending until a human approves it. You do not edit code or deploy.", { tag: false })],
  });
  const blockedGit = /\bgit\s+(push|merge|rebase|switch|worktree|reset\s+--hard|branch\s+-[dDmM]|checkout\s+(-b|-B|main\b|master\b))/;
  const incidentAgent = defineExtension({
    name: "proactive-incident-agent",
    tools: [queryLogs, logSummary, updateIncident, submitFix, deploy],
    sections: [section("incident_playbook", () => "You investigate a production incident in an isolated reviewed worktree. Follow the initial playbook; never push, merge, rebase, switch branches, or touch main. Use the Ops tools for logs. Deployment is simulator-only.", { tag: false })],
    hooks: [hook(ToolTask, {
      beforeTool: (call) => {
        // Hard pack-layer enforcement of the settings-declared tool allowlist, read live on every call.
        if (!ops.toolAllowed(call.name))
          return { block: `Watcher allowlist: ${call.name} is not enabled for incident agents. The operator can grant it via the toolAllowlist setting.` };
        if (call.name !== "bash") return undefined;
        const command = String((call.arguments as { command?: unknown }).command ?? "");
        if (!blockedGit.test(command)) return undefined;
        return { block: "Incident guard: stay on your incident branch. Push, merge, rebase, branch switching, and worktree changes are forbidden; a human reviews the branch." };
      },
    })],
  });
  return { opsDesk, incidentAgent };
}
export function incidentPlaybook(incident: OpsIncident, playbook?: string) {
  const steps = playbook && playbook.trim()
    ? playbook.trim()
    : `1. Report investigating; summarize logs and query the matching full log rows.\n2. Use git log/show and read the top stack frame to establish root cause.\n3. Report root_cause_found, then fix_in_progress. Make the smallest fix and add a regression test under test/.\n4. Call submit_fix: the test must fail on the baseline and the entire suite must pass on this branch.\n5. Summarize impact/root cause/fix/proof and call deploy; it waits for human approval and performs only a simulated rollout.`;
  return `Investigate ${incident.id}: ${incident.title}. Jev observed repeated ${incident.service} failures near revision ${incident.revision}. Work only in this isolated worktree on branch ${incident.branch}; main is the production baseline. Host shell is available but may not push, merge, rebase, switch branch, or alter worktrees.\n\n${steps}\n\nBe concise. Never deploy externally.`;
}
