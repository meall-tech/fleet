// One shared, cancellable update coordinator for durable-run rows. Ordinary components never run
// their own timers: owners subscribe here and the coordinator dedupes concurrent fetches, polls
// only while runs are active, suspends for offline cores and hidden views, drops stale responses,
// backs off after errors, and reconciles on demand when a collapsed tree becomes interesting.
import { type JobRun } from "@sdk/jobs";
import { pollJob } from "./job-poll";

export type OwnerTarget = { deviceId: string; sessionId: string; agentId: number };
export const ownerKey = (t: OwnerTarget) => `${t.deviceId}/${t.sessionId}/${t.agentId}`;

export interface RunSubscription {
  onRuns(runs: JobRun[]): void;
  /** Should recurring polling continue right now (panel mounted and shown)? */
  visible: () => boolean;
  /** Is the owner's device currently reachable? */
  online: () => boolean;
  /** Archive view: the caller wants the owner's archived runs instead of the active ones. */
  archived?: () => boolean;
}

const ACTIVE_MS = 2000;
const ERROR_MS = 5000;
const MAX_ERROR_MS = 30_000;

/** One owner's run-summary read. Production uses the hub's per-device client. */
export type RunsReader = (deviceId: string, sessionId: string, agentId: number, filter: "active" | "archived") => Promise<JobRun[]>;
let reader: RunsReader | undefined;
/** Test seam: replace the transport (production keeps the hub device client). */
export function setRunsReader(override?: RunsReader) {
  reader = override;
}
async function runsReader(): Promise<RunsReader> {
  if (!reader) {
    const { deviceClient } = await import("./hub");
    reader = (deviceId, sessionId, agentId, filter) =>
      deviceClient(deviceId).agent(sessionId, String(agentId)).runs(filter);
  }
  return reader;
}

class OwnerPoller {
  readonly target: OwnerTarget;
  private subs = new Set<RunSubscription>();
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private failures = 0;
  private fetched = false;
  private fetching = false;
  private dueAt = 0;
  runs: JobRun[] = [];

  constructor(target: OwnerTarget) {
    this.target = target;
  }

  add(sub: RunSubscription) {
    this.subs.add(sub);
    // Discovery: one fetch per owner as soon as anything wants its runs, whether or not the
    // subtree is expanded, so collapsed trees stay correct without continuous per-owner polling.
    if (!this.fetched) this.schedule(0);
  }

  remove(sub: RunSubscription) {
    this.subs.delete(sub);
    if (!this.subs.size) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.generation++; // A later subscriber must not see a response racing this teardown.
      owners.delete(ownerKey(this.target));
    }
  }

  /** Reconcile now: expansion, visibility, reachability or network changes can make a fetch due. */
  reconcile() {
    if (!this.subs.size || !this.relevant() || this.fetching) return;
    // Terminal-only owners reconcile when something may have changed; active owners follow their
    // cadence. Never more often than the active cadence.
    if (Date.now() < this.dueAt) return;
    this.schedule(0);
  }

  private relevant() {
    return [...this.subs].some((sub) => sub.visible() && sub.online());
  }

  private active() {
    return this.runs.some((run) => run.status === "running" || run.status === "waiting");
  }

  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  private async refresh() {
    this.timer = undefined;
    if (this.fetching || !this.subs.size || !this.relevant()) return;
    const generation = ++this.generation;
    this.fetching = true;
    this.dueAt = Date.now() + ACTIVE_MS;
    try {
      const { deviceId, sessionId, agentId } = this.target;
      const filter = [...this.subs].some((sub) => sub.archived?.()) ? "archived" : "active";
      const runs = await pollJob(async () => (await runsReader())(deviceId, sessionId, agentId, filter));
      if (generation !== this.generation) return; // Stale queued response: discard, never overwrite.
      this.failures = 0;
      this.fetched = true;
      this.runs = runs;
      for (const sub of this.subs) sub.onRuns(this.runs);
      // Active runs poll adaptively; once everything is terminal, recurring polling stops
      // entirely and the next fetch happens only through reconcile().
      if (this.active()) this.schedule(ACTIVE_MS);
    } catch {
      if (generation !== this.generation) return;
      // Retain last-known data; retry with capped backoff while the core stays reachable.
      const backoff = Math.min(MAX_ERROR_MS, ERROR_MS * 2 ** this.failures++);
      this.dueAt = Date.now() + backoff;
      this.schedule(backoff);
    } finally {
      this.fetching = false;
    }
  }
}

const owners = new Map<string, OwnerPoller>();

/** Subscribe one row source to an owner's durable runs; returns its canceller. */
export function watchOwnerRuns(target: OwnerTarget, sub: RunSubscription): () => void {
  const key = ownerKey(target);
  let poller = owners.get(key);
  if (!poller) {
    poller = new OwnerPoller(target);
    owners.set(key, poller);
  }
  poller.add(sub);
  if (poller.runs.length) sub.onRuns(poller.runs);
  return () => poller!.remove(sub);
}

/** Reconcile every owner after a shared event (network refresh, tab visibility, reconnect). */
export function reconcileOwnerRuns() {
  for (const poller of [...owners.values()]) poller.reconcile();
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) reconcileOwnerRuns();
  });
}
