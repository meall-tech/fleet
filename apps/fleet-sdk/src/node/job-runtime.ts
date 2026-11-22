import type { JsonValue } from "@earendil-works/chord/json";
import { defineDoc, type AnyTask, type ConversationId, type JsonObject, type Task, type TaskId, type Tx } from "@earendil-works/pi-durable";
import { JOB_RUNS_DOC, type JobDef, type JobInputValue, type JobRunsDoc } from "../jobs.js";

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
  const terminal = Object.values(doc.items).filter((run) => run.status !== "running" && run.status !== "waiting").sort((a, b) => a.id - b.id);
  for (const old of terminal.slice(0, Math.max(0, Object.keys(doc.items).length - 30))) delete doc.items[String(old.id)];
  return id;
}
