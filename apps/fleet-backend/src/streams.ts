// Server-Sent Event streams. Three scopes share one frame envelope (see fleet-sdk/src/api.ts):
// device (tree + activity), session (agents, tasks, usage) and agent (initial transcript + incremental revisions).
// Streams are viewers only: closing one never aborts work or closes a harness.
import type { Request, Response } from "express";
import { type Conversation, type ConversationView, type Harness, type InboxState, type LiveState, type ConversationWatch } from "@earendil-works/pi-durable";
import type { WatchCall } from "@earendil-works/chord/watch";
import type { WatchEnd } from "@earendil-works/chord/watch";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type {
  Activity,
  DeviceTree,
  Frame,
  StreamScope,
  WireAgentState,
  WireUsageState,
  WireEntry,
  WireSnapshotEvent,
} from "../../fleet-sdk/src/api.js";
import { DEVICE_DOC_KINDS, type SessionRow, type Store } from "./store.js";
import { invalid } from "./errors.js";
import { agentEvents } from "./agent-events.js";

const MAX_BUFFER = 2_000_000;

export interface Sse {
  send(frame: Frame): void;
  readonly closed: boolean;
  onClose(fn: () => void): void;
  sendIfChanged(key: string, frame: Frame): void;
}

export function openSse(res: Response, scope: StreamScope): Sse {
  res.status(200).set({
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.flushHeaders();
  res.socket?.setNoDelay(true);
  let seq = 0;
  let closed = false;
  const cleanups: Array<() => void> = [];
  const last = new Map<string, string>();
  const ping = setInterval(() => {
    if (!closed) res.write(": ping\n\n");
  }, 15_000);
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    for (const fn of cleanups.splice(0)) {
      try {
        fn();
      } catch {}
    }
  };
  res.on("close", close);
  const send = (frame: Frame) => {
    if (closed) return;
    if (res.writableLength > MAX_BUFFER) {
      // A slow viewer reconnects to a fresh snapshot instead of buffering without bound.
      res.end();
      close();
      return;
    }
    res.write(`id: ${++seq}\nevent: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`);
  };
  send({ type: "hello", apiVersion: 1, serverTime: Date.now(), scope });
  return {
    send,
    get closed() {
      return closed;
    },
    onClose(fn) {
      if (closed) fn();
      else cleanups.push(fn);
    },
    sendIfChanged(key, frame) {
      const json = JSON.stringify(frame);
      if (last.get(key) === json) return;
      last.set(key, json);
      send(frame);
    },
  };
}

/** Run `fn` at most once per `ms`, never concurrently, always catching up on the latest trigger. */
export function coalesce(fn: () => Promise<void>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  const run = async () => {
    timer = undefined;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await fn();
    } catch (e) {
      console.error("[Fleet backend] stream update failed:", e instanceof Error ? e.message : e);
    } finally {
      running = false;
      if (again) {
        again = false;
        trigger();
      }
    }
  };
  const trigger = () => {
    if (!timer) timer = setTimeout(() => void run(), ms);
  };
  return Object.assign(trigger, { now: run, cancel: () => timer && clearTimeout(timer) });
}

/** Reject a promise that has not settled within `ms`, so one stuck read cannot stall a caller forever. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => timer !== undefined && clearTimeout(timer));
}

export const DOC_TIMEOUT_MS = 10_000;

/**
 * Deliver each requested agent document independently: one read per kind, raced against a timeout, so a single hung
 * `agentDoc` call (seen live on a huge active conversation) can never block the other docs of that connection. A read
 * that fails or times out is logged explicitly — and, once a value is known, the last stored value is served instead of
 * leaving the viewer without the document at all.
 */
export function docDelivery(sse: Pick<Sse, "sendIfChanged">, docs: readonly string[], read: (kind: string) => Promise<unknown>, timeoutMs = DOC_TIMEOUT_MS) {
  const lastGood = new Map<string, unknown>();
  const deliverOne = async (kind: string) => {
    try {
      const value = await withTimeout(read(kind), timeoutMs);
      lastGood.set(kind, value);
      sse.sendIfChanged(`doc:${kind}`, { type: "doc", kind, value });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[Fleet backend] stream doc ${kind} ${message.includes("timed out") ? "timed out" : "failed"}: ${message}`);
      if (lastGood.has(kind)) sse.sendIfChanged(`doc:${kind}`, { type: "doc", kind, value: lastGood.get(kind) });
    }
  };
  const deliverAll = async () => {
    await Promise.all(docs.map((kind) => deliverOne(kind)));
  };
  return Object.assign(() => deliverAll(), { deliverAll });
}

/**
 * Settle at once with a watch's terminal result if the handle has already ended, else undefined.
 * A settled `closed` resolves in a microtask queued at race time, which always beats the zero-delay timer.
 */
export async function ifWatchEnded(watch: { closed: Promise<WatchEnd> }): Promise<WatchEnd | undefined> {
  const timer = new Promise<undefined>((resolve) => {
    const t = setTimeout(() => resolve(undefined), 0);
    t.unref?.();
  });
  return Promise.race([watch.closed, timer]);
}

export function describeWatchEnd(end: WatchEnd): string {
  return end.kind === "listener_error" || end.kind === "failed"
    ? `${end.kind}: ${end.error instanceof Error ? end.error.message : String(end.error)}`
    : end.kind;
}

export function parseDocs(raw: unknown, allowed: readonly string[]): string[] {
  if (raw === undefined || raw === "") return [];
  if (typeof raw !== "string") throw invalid("docs must be a comma-separated list");
  const kinds = [...new Set(raw.split(",").map((k) => k.trim()).filter(Boolean))];
  for (const kind of kinds)
    if (!allowed.includes(kind)) throw invalid(`Unknown document ${kind}. Allowed: ${allowed.join(", ")}`);
  return kinds;
}

export function diffActivity(prev: DeviceTree | undefined, next: DeviceTree): Activity[] {
  if (!prev) return [];
  const before = new Map(prev.sessions.flatMap((s) => s.agents.map((a) => [`${s.id}/${a.id}`, a.busy] as const)));
  return next.sessions.flatMap((s) =>
    s.agents.flatMap((a): Activity[] => {
      const was = before.get(`${s.id}/${a.id}`) ?? false;
      if (was === a.busy) return [];
      return [{ type: a.busy ? "agent.started" : "agent.finished", sessionId: s.id, agentId: a.id, at: next.at }];
    }),
  );
}

// ---------------------------------------------------------------- device scope

export function deviceStream(store: Store, req: Request, res: Response) {
  const docs = parseDocs(req.query.docs, DEVICE_DOC_KINDS);
  const sse = openSse(res, { kind: "device" });
  let previous: DeviceTree | undefined;
  let packRevision = -1;
  const push = coalesce(async () => {
    if (sse.closed) return;
    if (packRevision !== store.packs.revision) {
      packRevision = store.packs.revision;
      sse.send({ type: "device-info", info: store.deviceInfo() });
    }
    const tree = await store.tree();
    const { at: _at, ...stable } = tree;
    const items = diffActivity(previous, tree);
    previous = tree;
    sse.sendIfChanged("tree", { type: "tree", tree: { ...stable, at: 0 } });
    if (items.length) {
      for (const item of items)
        if (item.type === "agent.finished") {
          const row = store.list().find((r) => r.id === item.sessionId);
          if (row) item.preview = await store.preview(row, item.agentId).catch(() => undefined);
        }
      sse.send({ type: "activity", items });
    }
    for (const kind of docs) {
      const doc = await store.deviceDoc(kind);
      sse.sendIfChanged(`doc:${kind}`, { type: "doc", kind, value: doc.value, revision: doc.revision });
    }
  }, 250);
  sse.onClose(store.subscribe(push));
  sse.onClose(() => push.cancel());
  void push.now();
}

// ---------------------------------------------------------------- session scope

export async function sessionStream(store: Store, row: SessionRow, res: Response) {
  const h = store.harness(row);
  const sse = openSse(res, { kind: "session", sessionId: row.id });
  const watch = await h.watchTaskGraph(ctx);
  const tasksOf = (value: { tasks: Readonly<Record<string, unknown>> }) =>
    Object.values(value.tasks).map((t) => store.taskNode(t));
  let tasks = await store.labelTasks(h, tasksOf(watch.value));
  sse.send({ type: "session", agents: await store.agents(row, "active", tasks), tasks, usage: await store.usage(h) });
  watch.start(async (call) => {
    if (sse.closed || call.kind !== "value") return;
    tasks = await store.labelTasks(h, tasksOf(call.value));
    sse.sendIfChanged("tasks", { type: "tasks", tasks });
    push();
  });
  const push = coalesce(async () => {
    if (sse.closed || !store.opened.has(row.id)) return;
    sse.sendIfChanged("agents", { type: "agents", agents: await store.agents(row, "active", tasks) });
    sse.sendIfChanged("usage", { type: "usage", usage: await store.usage(h) });
  }, 250);
  const observation = h.observeCommits({ advance: () => push(), end() {} });
  // Agent names live in the device catalog, not the harness: a rename only fires the store's change feed.
  const offCatalog = store.subscribe(() => push());
  sse.onClose(() => {
    observation.detach();
    offCatalog();
    push.cancel();
    void watch.stop();
  });
}

// ---------------------------------------------------------------- agent scope

type ConversationWatchCall = WatchCall<ConversationView>;

/**
 * #162(c): start a conversation watch knowing the handle may have been stopped before or while the (possibly slow)
 * initial snapshot was assembled — after headers are already sent, a throwing `start()` used to escape
 * `agentStream` as an unhandled error and flood the log ("Watch is stopped", 150k+ occurrences live). Attempt one
 * re-acquisition like the #114 pre-start path; a handle that cannot be started at all reports one real fault frame
 * and returns undefined (the caller ends the response). Never throws.
 */
export async function startAgentWatch(
  watch: ConversationWatch,
  acquire: () => Promise<ConversationWatch>,
  onCall: (call: ConversationWatchCall) => void | Promise<void>,
  fault: (message: string) => void,
  log: (message: string) => void = console.error,
): Promise<ConversationWatch | undefined> {
  const listen = (call: ConversationWatchCall) => Promise.resolve(onCall(call));
  try {
    watch.start(listen);
    return watch;
  } catch (error) {
    log(`[Fleet backend] agent stream watch ended before start (${error instanceof Error ? error.message : String(error)}); re-acquiring`);
  }
  const reAcquired = await acquire();
  try {
    reAcquired.start(listen);
    return reAcquired;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log(`[Fleet backend] agent stream re-acquired watch is already ended (${reason}); faulting the stream`);
    fault(`agent stream watch ended: ${reason}`);
    return undefined;
  }
}

export type AgentSnapshot = WireSnapshotEvent;

/** #162(a): one initial snapshot frame must stay far under the hub's 4 MB writable cap (the SSE line itself is what
 *  the hub measures), so a huge conversation can load at all. Older history stays retrievable via the existing
 *  `GET /v1/sessions/:s/agents/:a/entries` cursor paging; the snapshot reports what was dropped. */
export const SNAPSHOT_ENTRY_BUDGET = 512_000;

/** Keep the most recent entries whose serialized size fits `budget` (always at least the newest entry, even if it
 *  alone exceeds it, so the head of the transcript is never lost). Pure and unit-testable. */
export function boundSnapshotEntries(
  entries: readonly WireEntry[],
  budget: number = SNAPSHOT_ENTRY_BUDGET,
): { entries: readonly WireEntry[]; dropped: number; oldestDropped?: number } {
  if (entries.length <= 1) return { entries, dropped: 0 };
  const sizes = entries.map((entry) => JSON.stringify(entry).length);
  let total = 0;
  let start = entries.length - 1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (i < entries.length - 1 && total + sizes[i] > budget) break;
    total += sizes[i];
    start = i;
  }
  const kept = entries.slice(start);
  const dropped = start;
  return dropped
    ? { entries: kept, dropped, oldestDropped: entries[0].id }
    : { entries: kept, dropped: 0 };
}

/** Borrow immutable view values; only an initial/resync frame reads the full active transcript. */
export async function agentSnapshot(c: Conversation, view: ConversationView, agent: WireAgentState, includeHistory = true): Promise<AgentSnapshot> {
  const live = view.docs["pi.live"] as LiveState | undefined;
  const inbox = view.docs["pi.inbox"] as InboxState | undefined;
  const lastEntry = view.entries.at(-1)?.id;
  const bounded = includeHistory
    ? boundSnapshotEntries((await c.context(ctx, lastEntry === undefined ? undefined : { at: lastEntry })).entries)
    : { entries: view.entries as readonly WireEntry[], dropped: 0, oldestDropped: undefined as number | undefined };
  return {
    type: "snapshot",
    entries: bounded.entries,
    ...(bounded.dropped ? { historyTruncated: { oldestDropped: bounded.oldestDropped as number, dropped: bounded.dropped } } : {}),
    run: live?.run ? { inputs: live.run.inputs } : undefined,
    // pi-durable's retry presentation carries only {from, at, error}; the attempt number comes from the
    // generation itself and matches the `auto_retry_start` event, so clients can show a countdown per attempt.
    generation: live?.generation
      ? {
        attempt: live.generation.attempt,
        ...(live.generation.message ? { message: live.generation.message } : {}),
        ...(live.generation.retry
          ? { retry: { at: live.generation.retry.at, error: live.generation.retry.error, attempt: live.generation.attempt } }
          : {}),
        ...(live.generation.deferred ? { deferred: { pollAt: live.generation.deferred.pollAt } } : {}),
      }
      : undefined,
    runFailure: live?.runFailure ? {
      taskId: live.runFailure.taskId,
      reason: live.runFailure.reason,
      ...(live.runFailure.detail ? { detail: live.runFailure.detail.slice(0, 1000) } : {}),
      inputs: live.runFailure.inputs,
    } : undefined,
    compactionFailure: live?.compactionFailure ? {
      taskId: live.compactionFailure.taskId,
      trigger: live.compactionFailure.trigger,
      error: live.compactionFailure.error.slice(0, 1000),
    } : undefined,
    tools: live?.tools ?? [],
    nestedTools: live?.nestedTools ?? [],
    compactions: (live?.compactions ?? []).map(task => ({
      taskId: task.taskId, reason: task.trigger, blocking: task.blocking, attempt: task.attempt, retry: task.retry,
    })),
    inbox: (inbox?.items ?? []).map(({ id, mode }) => ({ id, mode })),
    agent,
    usage: (view.docs["pi.usage"] as unknown as WireUsageState | undefined) ?? { models: {}, tools: {} },
  };
}

export async function agentStream(
  store: Store,
  target: { row: SessionRow; h: Harness; c: Conversation },
  req: Request,
  res: Response,
) {
  const { row, h, c } = target;
  const docs = parseDocs(req.query.docs, store.agentDocKinds(h));
  const sse = openSse(res, { kind: "agent", sessionId: row.id, agentId: c.id as number });
  let watch = await c.watch(ctx);
  sse.onClose(() => { void watch.stop(); });
  // A watch handle can already be terminated when we get here (e.g. its acquisition context was aborted); `start()` on
  // such a handle throws "Watch is stopped" and the stream used to loop hello → snapshot → disconnected. Detect the
  // ended handle before start and re-acquire a fresh watch once; if that is dead too, send one real fault frame instead.
  const preStartEnd = await ifWatchEnded(watch);
  if (preStartEnd) {
    console.error(`[Fleet backend] agent stream watch already ended before start (${describeWatchEnd(preStartEnd)}); re-acquiring`);
    watch = await c.watch(ctx);
    const again = await ifWatchEnded(watch);
    if (again) {
      console.error(`[Fleet backend] agent stream re-acquired watch is already ended (${describeWatchEnd(again)}); faulting the stream`);
      sse.send({ type: "fault", error: { code: "unavailable", message: `agent stream watch ended: ${describeWatchEnd(again)}` } });
      res.end();
      return;
    }
  }
  let cachedAgentDoc = watch.value.docs["pi.agent"];
  let cachedRegistry = store.opened.get(row.id)?.registry.snapshot();
  const readAgent = async (): Promise<WireAgentState> => {
    const agent = await c.agent(ctx);
    return {
      model: agent.model, thinkingLevel: agent.thinkingLevel, maxTurns: agent.maxTurns,
      extensions: agent.extensions.map(extension => extension.name), tools: agent.tools.map(tool => tool.name),
      instructions: agent.instructions, cwd: agent.cwd,
    };
  };
  let agent = await readAgent();
  let previous = await agentSnapshot(c, watch.value, agent);
  let lastEntry = previous.entries.at(-1)?.id ?? 0;
  sse.send({ type: "snapshot", snapshot: previous, inbox: await store.inbox(h, c) });
  // Per-doc delivery: one hanging agentDoc read must not block the other requested docs of this connection.
  const pushDocs = coalesce(docDelivery(sse, docs, (kind) => store.agentDoc(h, c, kind)), 150);
  await pushDocs.now();
  const handleWatchCall = async (call: ConversationWatchCall) => {
    if (sse.closed) return;
    if (call.kind === "failed") {
      sse.send({ type: "fault", error: { code: "unavailable", message: call.error instanceof Error ? call.error.message : String(call.error) } });
      res.end();
      return;
    }
    try {
      const view = call.value;
      const registry = store.opened.get(row.id)?.registry.snapshot();
      if (cachedAgentDoc !== view.docs["pi.agent"] || cachedRegistry !== registry) {
        agent = await readAgent();
        cachedAgentDoc = view.docs["pi.agent"];
        cachedRegistry = registry;
      }
      const resync = (view.before !== undefined && view.before > lastEntry)
        || view.entries.some(entry => entry.id > lastEntry && entry.head !== undefined);
      const next = await agentSnapshot(c, view, agent, resync);
      if (resync) sse.send({ type: "snapshot", snapshot: next, inbox: await store.inbox(h, c) });
      else {
        const events = agentEvents(previous, next, call.ops, lastEntry);
        if (events.length) sse.send({ type: "batch", events });
        if (previous.inbox.length || next.inbox.length) sse.sendIfChanged("inbox", { type: "inbox", items: await store.inbox(h, c) });
      }
      lastEntry = Math.max(lastEntry, next.entries.at(-1)?.id ?? 0);
      previous = next;
    } catch (error) {
      sse.send({ type: "fault", error: { code: "unavailable", message: error instanceof Error ? error.message : String(error) } });
      res.end();
    }
  };
  // #162(c): `start()` after headers were sent must never throw out of this handler; the helper reports one fault
  // frame instead (also re-acquiring a watch that was stopped while the large snapshot was being assembled).
  const started = await startAgentWatch(watch, () => c.watch(ctx), handleWatchCall, (message) => {
    sse.send({ type: "fault", error: { code: "unavailable", message } });
    res.end();
  });
  if (!started) return;
  watch = started;
  const observation = docs.length ? h.observeCommits({ advance: () => pushDocs(), end() {} }) : undefined;
  sse.onClose(() => {
    observation?.detach();
    pushDocs.cancel();
  });
  // Report a terminal watch end on the handle actually serving the stream: a re-acquired watch replaces the old
  // handler, so an already-stopped predecessor cannot fault a healthy stream.
  const observed = watch;
  void observed.closed.then(end => {
    if (observed !== watch || sse.closed) return;
    if (end.kind === "failed" || end.kind === "listener_error")
      sse.send({ type: "fault", error: { code: "unavailable", message: end.error instanceof Error ? end.error.message : String(end.error) } });
    res.end();
  });
}
