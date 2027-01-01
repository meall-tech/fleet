// Durable jobs in the web client: the device's job definitions, this agent's runs (the `demo.job-runs`
// document), and the actions a run card or the Tasks tab can take.
import { computed, ref } from "vue";
import { JOB_RUNS_DOC, type JobDef, type JobRun, type JobRunsDoc } from "@sdk/jobs";
import {
  agentHandle,
  agentState,
  attempt,
  device,
  hideInspector,
  narrow,
  notify,
  select,
  selected,
  sessionHandle,
} from "./store";

export const jobDefs = computed<JobDef[]>(() => device.value?.info?.jobs ?? []);
export const jobDef = (id: string) => jobDefs.value.find((d) => d.id === id);

/** This agent's runs, newest first. */
export const jobRuns = computed<JobRun[]>(() => {
  const doc = agentState.value.docs[JOB_RUNS_DOC] as JobRunsDoc | undefined;
  return Object.values(doc?.items ?? {}).sort((a, b) => b.id - a.id);
});
export const runById = (id: number) => jobRuns.value.find((r) => r.id === id);
export const runByCall = (callId: string) =>
  callId ? jobRuns.value.find((r) => r.toolCallId === callId) : undefined;

/** One clock for every elapsed timer on the page. */
export const now = ref(Date.now());
setInterval(() => (now.value = Date.now()), 1000);

export const seconds = (ms: number) =>
  ms < 1000 ? `${Math.max(0, Math.round(ms))}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;

export const pending = ref<string>();

async function act<T>(key: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (pending.value) return;
  pending.value = key;
  try {
    return await attempt(fn);
  } finally {
    pending.value = undefined;
  }
}

/** Scroll the chat to a run's card (it renders where the run started). */
export function revealRun(id: number) {
  if (narrow.value) hideInspector();
  setTimeout(() =>
    document
      .querySelector(`[data-job-run="${id}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" }),
  );
}

export async function startJob(def: JobDef) {
  const started = await act(`start:${def.id}`, () => agentHandle.value!.startJob(def.id));
  if (started) {
    notify(`${def.title} started. It runs in the chat.`);
    revealRun(started.taskId);
  }
}

export const decide = (run: JobRun, approved: boolean) =>
  act(`decide:${run.id}`, () => agentHandle.value!.approveJob(run.id, approved));

export const stopRun = (run: JobRun) =>
  act(`stop:${run.id}`, () => sessionHandle.value!.abortTask(run.id));

export function openAgent(conversationId: number) {
  if (selected.value) select({ ...selected.value, agentId: conversationId });
}

// ------------------------------------------------------------------ per-conversation helpers

/** Jobs scoped to one chat scope: a dock conversation panel binds these to its
 * own conversation, so cards and actions always hit the right agent. */
export function scopedJobs(chat: {
  target?: { value?: { deviceId: string; sessionId: string; agentId: number } };
  device: { value?: { info?: { jobs?: JobDef[] } } };
  agentState: { value: { docs?: Record<string, unknown> } };
  agentHandle: { value?: { startJob: (id: string) => Promise<unknown>; approveJob: (id: number, approved: boolean) => Promise<unknown> } };
  sessionHandle: { value?: { abortTask: (id: number) => Promise<unknown> } };
}) {
  const defs = computed<JobDef[]>(() => chat.device.value?.info?.jobs ?? []);
  const jobDef = (id: string) => defs.value.find((d) => d.id === id);
  const jobRuns = computed<JobRun[]>(() => {
    const doc = chat.agentState.value.docs?.[JOB_RUNS_DOC] as JobRunsDoc | undefined;
    return Object.values(doc?.items ?? {}).sort((a: JobRun, b: JobRun) => b.id - a.id);
  });
  const runById = (id: number) => jobRuns.value.find((r) => r.id === id);
  const runByCall = (callId: string) =>
    callId ? jobRuns.value.find((r) => r.toolCallId === callId) : undefined;
  const decide = (run: JobRun, approved: boolean) =>
    act(`decide:${run.id}`, () => chat.agentHandle.value!.approveJob(run.id, approved));
  const stopRun = (run: JobRun) =>
    act(`stop:${run.id}`, () => chat.sessionHandle.value!.abortTask(run.id));
  const openAgent = (agentId: number) => {
    const target = chat.target?.value;
    if (target) select({ ...target, agentId });
  };
  const revealRun = (id: number) => {
    const target = chat.target?.value;
    if (!target) return;
    select({ ...target });
    setTimeout(() => {
      const key = `chat:${target.deviceId}/${target.sessionId}/${target.agentId}`;
      const pane = [...document.querySelectorAll<HTMLElement>("[data-chat-key]")].find((el) => el.dataset.chatKey === key);
      (pane ?? document).querySelector(`[data-job-run="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };
  const startJob = async (def: JobDef) => {
    const handle = chat.agentHandle.value;
    if (!handle) return;
    const started = await act(`start:${def.id}`, () => handle.startJob(def.id));
    if (started) { notify(`${def.title} started. It runs in the chat.`); revealRun((started as { taskId: number }).taskId); }
  };
  return { jobDefs: defs, jobDef, jobRuns, runById, runByCall, decide, stopRun, openAgent, revealRun, startJob, now, seconds, pending };
}
