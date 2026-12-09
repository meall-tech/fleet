import type { JsonValue } from "@earendil-works/chord/json";
import { defineDoc, type AnyTask, type ConversationId, type JsonObject, type Task, type TaskId, type Tx } from "@earendil-works/pi-durable";
import { JOB_RUNS_DOC, jobRunDone, type JobDef, type JobInputValue, type JobRun, type JobRunsDoc } from "../jobs.js";

/**
 * Full-run window: the newest terminal runs keep their complete record (input, phases, steps,
 * result) so their conversation card renders exactly as before (#117 does not change the
 * rendering contract).
 */
export const JOB_RUNS_FULL_RUNS = 30;
/**
 * Total bounded retention of `demo.job-runs` (#117): the newest `JOB_RUNS_FULL_RUNS` terminal
 * runs stay complete; older terminal runs up to this cap are kept as bounded tombstones
 * (identity, ownership and timing, without input/phases/steps/result), and anything older is
 * deleted. Tombstones keep the sidebar able to nest worker threads under pruned runs and keep
 * past runs resolvable through `runById`, without unbounded document growth.
 */
export const JOB_RUNS_RETENTION = 120;

/**
 * Reduce a terminal run beyond the full-run window to its tombstone: ownership (id,
 * childConversationId, toolCall anchoring is dropped so old transcript cards cannot render a
 * degraded card), job identity, status and timing only. The result still satisfies `JobRun`, so
 * consumers never see a second shape.
 */
function tombstone(run: JobRun): JobRun {
  return {
    id: run.id, job: run.job, ...(run.version === undefined ? {} : { version: run.version }),
    title: run.title, run: run.run, input: {}, startedBy: run.startedBy, background: run.background,
    status: run.status, phases: [], resumed: run.resumed,
    ...(run.childConversationId === undefined ? {} : { childConversationId: run.childConversationId }),
    ...(run.error === undefined ? {} : { error: run.error }),
    startedAt: run.startedAt, updatedAt: run.updatedAt, ...(run.endedAt === undefined ? {} : { endedAt: run.endedAt }),
    tombstone: true,
  };
}

/**
 * Bounded retention for `demo.job-runs`: never more than `JOB_RUNS_RETENTION` records (counting
 * the run that just started), of which the newest `JOB_RUNS_FULL_RUNS` are complete and the older
 * terminal ones are tombstones. Non-terminal runs are never pruned or reduced.
 */
export function retainRuns(items: Record<string, JobRun>): void {
  const all = Object.values(items).sort((a, b) => a.id - b.id);
  for (const old of all.slice(0, Math.max(0, all.length - JOB_RUNS_FULL_RUNS)))
    if (jobRunDone(old) && !old.tombstone) items[String(old.id)] = tombstone(old);
  for (const old of all.filter(jobRunDone).slice(0, Math.max(0, all.length - JOB_RUNS_RETENTION)))
    delete items[String(old.id)];
}

/** Stable shared record used by core, packs and every Fleet job consumer. */
export const JobRuns = defineDoc<JobRunsDoc>({ kind: JOB_RUNS_DOC, version: 1, scope: "conversation", history: "latest", fork: "initial", initial: () => ({ counts: {}, items: {} }), checkpointWhen: () => false });
export interface StartJobRun {
  definition: JobDef;
  task: AnyTask;
  conversationId: ConversationId;
  values: Record<string, JobInputValue>;
  /** Task-specific input; defaults to the standard {job,input} shape. */
  input?: JsonObject;
  startedBy: "agent" | "you";
  owner?: TaskId;
  toolCallId?: string;
  now: number;
}
/** Call inside the conversation transaction: task and UI record commit atomically. */
export async function startJobRun(tx: Tx, options: StartJobRun): Promise<TaskId> {
  const { definition: def, now } = options;
  if (!def.phases.length) throw new Error(`Job ${def.id} has no phases`);
  const background = options.owner === undefined;
  const id = await tx.createTask(options.task as Task<JsonObject, { phase: string }, JsonValue, object>, options.input ?? { job: def.id, input: options.values }, {
    conversationId: options.conversationId,
    ownership: options.owner === undefined ? { kind: "conversation" } : { kind: "task", taskId: options.owner }, background,
  });
  const doc = await tx.doc(JobRuns, options.conversationId);
  const n = (doc.counts[def.id] ?? 0) + 1;
  doc.counts[def.id] = n;
  doc.items[String(id)] = {
    id: id as number, job: def.id, version: def.version, title: def.title, run: n, input: options.values,
    startedBy: options.startedBy, ...(options.toolCallId ? { toolCallId: options.toolCallId } : {}), background,
    status: "running", phase: def.phases[0].id,
    phases: def.phases.map((phase) => ({ id: phase.id, label: phase.label, status: "pending", steps: [] })),
    resumed: 0, startedAt: now, updatedAt: now,
  };
  retainRuns(doc.items);
  return id;
}
