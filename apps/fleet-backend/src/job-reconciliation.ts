import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import type { ConversationId, Harness, TaskId, TaskOutcome, Tx } from "@earendil-works/pi-durable";
import { JobRuns } from "../../fleet-sdk/src/node/job-runtime.js";
import type { JobRun } from "../../fleet-sdk/src/jobs.js";

/** Keep pack-authored detail, but never let a settled engine task leave a live card behind. */
export function reconcileJobRun(run: JobRun, outcome: TaskOutcome<JsonValue>, now: number): boolean {
  const status = outcome.status === "completed"
    ? run.status === "declined" ? "declined" : "completed"
    : outcome.status === "aborted" ? "aborted"
    : outcome.status === "failed" && run.status === "declined" ? "declined" : "failed";
  const compatible = run.status === status;
  const message = outcome.status === "failed" || outcome.status === "faulted" ? outcome.error.message
    : outcome.status === "aborted" ? outcome.reason ?? "Stopped"
    : outcome.status === "orphaned" ? outcome.reason : undefined;
  const error = status === "completed" ? undefined
    : compatible && run.error?.trim() ? run.error : message ?? run.error ?? "Declined";
  let changed = false;
  const set = <T, K extends keyof T>(target: T, key: K, value: T[K]) => {
    if (target[key] !== value) { target[key] = value; changed = true; }
  };
  set(run, "status", status);
  if (error !== undefined) set(run, "error", error);
  else if (run.error !== undefined) { delete run.error; changed = true; }

  // Prefer an explicitly active phase; a throw before the first progress write still fails the first phase.
  let index = run.phases.findIndex((phase) => phase.id === run.phase && (status === "completed" && compatible || phase.status !== "done" && phase.status !== "skipped"));
  if (index < 0) index = run.phases.findIndex((phase) => phase.status === "running" || phase.status === "waiting");
  if (index < 0) index = run.phases.findIndex((phase) => phase.status === "failed" || phase.status === "aborted" || phase.status === "pending");
  if (index < 0) index = Math.max(0, run.phases.length - 1);
  const endedAt = typeof run.endedAt === "number" && Number.isFinite(run.endedAt) && run.endedAt >= run.startedAt ? run.endedAt : now;
  const phaseStatus = status === "completed" ? "done" : status === "aborted" ? "aborted" : "failed";
  const current = run.phases[index];
  if (current) set(run, "phase", current.id);
  run.phases.forEach((phase, i) => {
    if (i === index) {
      // Successful earlier phases remain intact; terminal failure belongs to the current phase.
      set(phase, "status", phaseStatus);
      if (phase.startedAt === undefined) set(phase, "startedAt", run.startedAt);
      if (phase.endedAt === undefined) set(phase, "endedAt", endedAt);
      if (error !== undefined && (!compatible || !phase.summary?.trim())) set(phase, "summary", error);
    } else if (phase.status === "pending" || phase.status === "running" || phase.status === "waiting"
      || status === "completed" && (phase.status === "failed" || phase.status === "aborted")) {
      set(phase, "status", "skipped");
      if (phase.endedAt === undefined) set(phase, "endedAt", endedAt);
    }
    for (const step of phase.steps) {
      if (step.status === "running" || step.status === "waiting") set(step, "status", status === "completed" && i === index ? "done" : "error");
    }
  });
  if (run.approval === "pending") set(run, "approval", status === "declined" ? "declined" : "cancelled");
  set(run, "endedAt", endedAt);
  if (changed) run.updatedAt = Math.max(run.updatedAt, endedAt);
  return changed;
}

async function reconcileConversation(tx: Tx, conversationId: ConversationId, now: number, ids?: ReadonlySet<TaskId>) {
  const doc = await tx.doc(JobRuns, conversationId);
  for (const key of ids ?? Object.keys(doc.items)) {
    const run = doc.items[String(key)];
    if (!run) continue;
    const task = await tx.task(run.id as TaskId);
    if (task?.conversationId === conversationId && task.state.status === "terminal") reconcileJobRun(run, task.state.outcome, now);
  }
}

/** Reconcile historical receipts before recovery, then react only to terminal task publications (not our own writes). */
export async function observeJobRuns(harness: Harness, context: Context): Promise<() => void> {
  let stopped = false;
  let scheduled = false;
  let pending = new Map<ConversationId, Set<TaskId>>();
  const observation = harness.observeCommits({
    advance(publication) {
      for (const change of publication.changes) {
        if (change.type !== "task" || change.value.state.status !== "terminal") continue;
        const task = change.value;
        let ids = pending.get(task.conversationId);
        if (!ids) pending.set(task.conversationId, ids = new Set());
        ids.add(task.id);
      }
      if (!pending.size || scheduled || stopped) return;
      scheduled = true;
      // Commit observers cannot call Session APIs while a publication is being adopted.
      queueMicrotask(async () => {
        try {
          while (!stopped && pending.size) {
            const batch = pending;
            pending = new Map();
            const now = Date.now();
            await harness.commit(async (tx) => {
              for (const [conversationId, ids] of batch) await reconcileConversation(tx, conversationId, now, ids);
            }, context);
          }
        } catch (error) {
          if (!stopped) console.error("[Fleet backend] job reconciliation failed:", error);
        } finally { scheduled = false; }
      });
    },
    end() {},
  });
  const unsubscribe = () => observation.detach();
  try {
    const now = Date.now();
    await harness.commit(async (tx) => {
      let page = await tx.scanConversations({}, 1000);
      for (;;) {
        for (const conversation of page.items) await reconcileConversation(tx, conversation.id, now);
        if (!page.next) break;
        page = await tx.scanConversations({}, 1000, page.next);
      }
    }, context);
  } catch (error) { unsubscribe(); throw error; }
  return () => { stopped = true; pending.clear(); unsubscribe(); };
}
