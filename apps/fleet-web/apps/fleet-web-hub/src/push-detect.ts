// Pure detection and identity helpers for hub-side push notifications (#95).
//
// Completed-turn detection mirrors the browser-side unread logic
// (`fleet-web-fe/src/client/unread-replies.ts`): the backend's
// `AgentSummary.completedReplyId` is already the completedReplyId semantics from
// `fleet-backend/src/completed-reply.ts`, so the hub only needs the same
// version-change observation: baseline on first sight, push on a busy→idle
// transition whose reply id changed.
import type { DeviceTree, TaskNode } from "../../../../fleet-sdk/src/api.js";
import type { JobRunsDoc, JobRun } from "../../../../fleet-sdk/src/jobs.js";

export type PushEventKind = "turn" | "job" | "input";

export interface PushEvent {
  kind: PushEventKind;
  deviceId: string;
  sessionId: string;
  agentId: number;
  /** Stable identity of the notification target: the browser's replyKey semantics. */
  key: string;
  /** Extra detail used to build title/body. */
  title?: string;
  detail?: string;
}

/** Same shape as the browser's `replyKey`: JSON `[device, session, agent]`. */
export const conversationKey = (deviceId: string, sessionId: string, agentId: number) =>
  JSON.stringify([deviceId, sessionId, agentId]);

/** Inverse of `conversationKey`; used to validate a presence `viewing` key. */
export function parseConversationKey(key: string): {
  deviceId: string;
  sessionId: string;
  agentId: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(key);
  } catch {
    throw Error("Invalid conversation key");
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 3 ||
    typeof parsed[0] !== "string" ||
    typeof parsed[1] !== "string" ||
    typeof parsed[2] !== "number"
  )
    throw Error("Invalid conversation key");
  return { deviceId: parsed[0], sessionId: parsed[1], agentId: parsed[2] };
}

type ReplyState = { busy: boolean; completedReplyId?: number };

/** Latest agent state per conversation key, keyed by `conversationKey(device, session, agent)`. */
export type ReplyIndex = Map<string, ReplyState>;

export function replyIndexOf(tree: DeviceTree | undefined, deviceId: string): ReplyIndex {
  const index: ReplyIndex = new Map();
  if (!tree) return index;
  for (const session of tree.sessions ?? [])
    for (const agent of session.agents ?? [])
      index.set(conversationKey(deviceId, session.id, agent.id), {
        busy: agent.busy,
        ...(agent.completedReplyId !== undefined
          ? { completedReplyId: agent.completedReplyId }
          : {}),
      });
  return index;
}

/**
 * One diff of a device tree against the previous snapshot. Mirrors
 * `observeReply`: the first sighting of a conversation is a baseline (never a
 * push), and a completed reply is a busy→idle transition onto a new
 * `completedReplyId`. Conversations that disappeared are dropped from the
 * index so a returning agent re-baselines instead of replaying stale state.
 */
export function replyEvents(previous: ReplyIndex, tree: DeviceTree, deviceId: string): PushEvent[] {
  const events: PushEvent[] = [];
  const next = replyIndexOf(tree, deviceId);
  const names = new Map(
    (tree.sessions ?? []).flatMap((s) =>
      (s.agents ?? []).map((a) => [conversationKey(deviceId, s.id, a.id), a.name] as const),
    ),
  );
  for (const [key, state] of next) {
    const before = previous.get(key);
    if (
      before &&
      before.busy &&
      !state.busy &&
      state.completedReplyId !== undefined &&
      before.completedReplyId !== state.completedReplyId
    ) {
      const { sessionId, agentId } = parseConversationKey(key);
      events.push({
        kind: "turn",
        deviceId,
        sessionId,
        agentId,
        key,
        title: names.get(key) ?? undefined,
      });
    }
  }
  previous.clear();
  for (const [key, state] of next) previous.set(key, state);
  return events;
}

// ------------------------------------------------------------------ durable jobs

const RUN_DONE: ReadonlySet<string> = new Set(["completed", "failed", "aborted", "declined"]);

/**
 * Diff one `demo.job-runs` document against the previous runs of the same
 * agent conversation. A run that left `running`/`waiting` for a terminal
 * status always pushes (failures included, per the operator decision);
 * `waiting` with a pending approval is an operator-input event, pushed once
 * per transition.
 */
export function jobEvents(
  context: { deviceId: string; sessionId: string; agentId: number },
  previous: Map<number, JobRun>,
  doc: JobRunsDoc | undefined,
): PushEvent[] {
  const key = conversationKey(context.deviceId, context.sessionId, context.agentId);
  const events: PushEvent[] = [];
  const items = Object.values(doc?.items ?? {});
  for (const run of items) {
    const before = previous.get(run.id);
    if (before?.approval !== "pending" && run.approval === "pending") {
      events.push({
        kind: "input",
        ...context,
        key,
        title: run.title,
        detail: `Run #${run.run} is waiting for you`,
      });
      previous.set(run.id, run);
      continue;
    }
    if (before && !RUN_DONE.has(before.status) && RUN_DONE.has(run.status)) {
      events.push({
        kind: "job",
        ...context,
        key,
        title: run.title,
        detail:
          run.status === "failed"
            ? (run.error ?? "The run failed")
            : run.status === "completed"
              ? (run.result ?? undefined)
              : undefined,
      });
    }
    previous.set(run.id, run);
  }
  // Runs that vanished (agent reset) drop out of the index so a reappearing
  // run id re-baselines instead of replaying a stale state.
  for (const [id, _run] of previous) if (!items.some((item) => item.id === id)) previous.delete(id);
  return events;
}

// ------------------------------------------------------------------ operator input

/**
 * Diff the pending operator-input requests of one session. A brand-new
 * pending request id pushes once; answered/cancelled/gone requests leave the
 * index and a re-ask re-baselines.
 */
export function inputEvents(
  context: { deviceId: string; sessionId: string; agentId?: undefined },
  previous: Set<string>,
  requests: readonly { id: string; agentId: string; title: string }[],
): PushEvent[] {
  const events: PushEvent[] = [];
  for (const request of requests) {
    if (previous.has(request.id)) continue;
    previous.add(request.id);
    events.push({
      kind: "input",
      deviceId: context.deviceId,
      sessionId: context.sessionId,
      agentId: Number(request.agentId) || 0,
      key: conversationKey(context.deviceId, context.sessionId, Number(request.agentId) || 0),
      title: request.title || undefined,
    });
  }
  for (const id of previous)
    if (!requests.some((request) => request.id === id)) previous.delete(id);
  return events;
}

/** True when a task node is a durable-job run (anything but a plain tool call). */
export const isJobTask = (task: TaskNode) => task.kind !== "pi.tool";
