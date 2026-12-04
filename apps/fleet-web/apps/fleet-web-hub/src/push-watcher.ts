// Push event watcher (#95): the hub-side counterpart of the browser's unread
// indicator. It watches, per online device, the same upstream frames the
// browser tabs subscribe to — the device tree for completed replies and the
// per-agent `demo.job-runs` document for durable-job completions — and polls
// operator-input endpoints for sessions whose agents are busy. Device
// backends are never modified for push.
import { DpiClient } from "../../../../fleet-sdk/src/client.js";
import type { JobRunsDoc } from "../../../../fleet-sdk/src/jobs.js";
import { JOB_RUNS_DOC, type JobRun } from "../../../../fleet-sdk/src/jobs.js";
import type { OperatorInputRequest } from "../../../../fleet-sdk/src/operator-input.js";
import type { NetworkRegistry } from "../../../../fleet-sdk/src/node/registry.js";
import type { DeviceMonitor } from "./monitor.js";
import { shouldDeliver, type TabPresence } from "./push-presence.js";
import {
  conversationKey,
  inputEvents,
  jobEvents,
  parseConversationKey,
  replyEvents,
  type PushEvent,
  type ReplyIndex,
} from "./push-detect.js";
import { buildNotification, sendWebPush, type PushNotification } from "./push.js";
import type { VapidKeys } from "./push-vapid.js";
import type { SubscriptionStore } from "./push-subscriptions.js";
import { shouldDeliverTo } from "./push-subscriptions.js";

export interface PushDeps {
  registry: NetworkRegistry;
  monitor: DeviceMonitor;
  /** Live tab presence for suppression. */
  presences(): TabPresence[];
  store: SubscriptionStore;
  keys: VapidKeys;
  /** One notification per delivery channel; injectable for tests. */
  deliver?: (
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    notification: PushNotification,
  ) => Promise<void>;
  inputIntervalMs?: number;
}

const JOB_UPSTREAM_IDLE = 60_000; // forget an agent's job state this long after it goes idle

/** #103: secret-free per-decision logging. Short install tag (first 8 hex of
 * the subscription id — it is a sha256(endpoint) prefix, not a secret) and a
 * conversation-key suffix (`session/agent`, no device id). */
const installTag = (id: string) => id.slice(0, 8);
const keySuffix = (key: string) => {
  try {
    const { sessionId, agentId } = parseConversationKey(key);
    return `${sessionId}/${agentId}`;
  } catch {
    return "?";
  }
};

interface AgentJobState {
  deviceId: string;
  sessionId: string;
  agentId: number;
  runs: Map<number, JobRun>;
  ctl?: AbortController;
  idleSince?: number;
}

export class PushWatcher {
  private stopped = true;
  private offMonitor?: () => void;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private replyIndexes = new Map<string, ReplyIndex>();
  /** Per conversation key: the agent's durable-job run state and upstream. */
  private agents = new Map<string, AgentJobState>();
  /** Per `deviceId/session`: pending operator-input request ids. */
  private inputs = new Map<string, Set<string>>();

  constructor(private readonly deps: PushDeps) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.offMonitor = this.deps.monitor.onChange(() => this.diffTrees());
    this.diffTrees();
    const interval = this.deps.inputIntervalMs ?? 5_000;
    const poll = () => {
      if (this.stopped) return;
      void this.pollInputs();
      this.timers.push(setTimeout(poll, interval));
    };
    this.timers.push(setTimeout(poll, interval));
  }

  stop(): void {
    this.stopped = true;
    this.offMonitor?.();
    this.offMonitor = undefined;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    for (const agent of this.agents.values()) agent.ctl?.abort();
    this.agents.clear();
    this.replyIndexes.clear();
    this.inputs.clear();
  }

  /** Deliver an event to every persisted subscription, honoring tab presence
   * and the per-install mode/threads/muted matrix (#99; muted always wins).
   * #101: presence suppression is per install — install S misses the push
   * only when one of its own fresh tabs is focused on the conversation. */
  async emit(event: PushEvent): Promise<void> {
    // #101: suppression is per install. There is no global early return; each
    // subscription is checked against fresh presence of ITS OWN install.
    const notification = buildNotification(event);
    const deliver = this.deps.deliver ?? defaultDeliver(this.deps.keys);
    const presences = this.deps.presences();
    // #103: one concise, secret-free console line per decision, with the
    // per-install outcome, so real-device tests are no longer guesswork.
    const outcomes: string[] = [];
    for (const subscription of this.deps.store.list()) {
      const tag = installTag(subscription.id);
      if (!shouldDeliverTo(subscription, event.key)) {
        outcomes.push(`${tag} filtered-thread`);
        continue;
      }
      if (!shouldDeliver(presences, event.key, subscription.id)) {
        outcomes.push(`${tag} suppressed-self`);
        continue;
      }
      outcomes.push(`${tag} delivered`);
      try {
        await deliver(subscription, notification);
      } catch (e) {
        // A 410/404 from the push service means the endpoint is gone: prune it.
        if ((e as { dead?: unknown }).dead) this.deps.store.prune(subscription.id);
        outcomes[outcomes.length - 1] =
          `${tag} delivery-failed${describePushError(e)}`;
        /* one failing install must not block the others */
      }
    }
    console.log(
      `push ${event.kind} ${keySuffix(event.key)}: ${outcomes.join(", ") || "no-subscribers"}`,
    );
  }

  /** One pass over every online device's latest tree. */
  private diffTrees(): void {
    for (const device of this.deps.registry.list()) {
      const tree = this.deps.monitor.state(device.id)?.tree;
      if (!tree) continue;
      let index = this.replyIndexes.get(device.id);
      if (!index) this.replyIndexes.set(device.id, (index = new Map()));
      // replyEvents both detects and re-baselines the index.
      for (const event of replyEvents(index, tree, device.id)) void this.emit(event);
      this.syncJobUpstreams(device, tree);
    }
    for (const [key, agent] of this.agents)
      if (agent.idleSince && Date.now() - agent.idleSince > JOB_UPSTREAM_IDLE) {
        agent.ctl?.abort();
        this.agents.delete(key);
      }
  }

  /** Open/close per-agent `demo.job-runs` upstreams as background work comes and goes. */
  private syncJobUpstreams(
    device: { id: string },
    tree: { sessions: { id: string; agents: { id: number; background: number }[] }[] },
  ): void {
    const live = new Set<string>();
    for (const session of tree.sessions)
      for (const agent of session.agents) {
        if (agent.background <= 0) continue;
        const key = conversationKey(device.id, session.id, agent.id);
        live.add(key);
        let entry = this.agents.get(key);
        if (!entry)
          this.agents.set(
            key,
            (entry = {
              deviceId: device.id,
              sessionId: session.id,
              agentId: agent.id,
              runs: new Map(),
            }),
          );
        entry.idleSince = undefined;
        this.followJobs(entry);
      }
    for (const [key, entry] of this.agents)
      if (entry.deviceId === device.id && !live.has(key)) {
        // Keep the run state for a while so a returning agent re-baselines
        // instead of replaying a stale completion; then forget it.
        if (entry.ctl) {
          entry.ctl.abort();
          entry.ctl = undefined;
        }
        if (!entry.idleSince) entry.idleSince = Date.now();
      }
  }

  private followJobs(entry: AgentJobState): void {
    if (entry.ctl) return;
    const ctl = new AbortController();
    entry.ctl = ctl;
    ctl.signal.addEventListener("abort", () => {
      if (entry.ctl === ctl) entry.ctl = undefined;
    });
    void (async () => {
      const path = `/v1/sessions/${encodeURIComponent(entry.sessionId)}/agents/${entry.agentId}/events?docs=${JOB_RUNS_DOC}`;
      while (!ctl.signal.aborted) {
        const device = this.deps.registry.get(entry.deviceId);
        if (!device?.token) return;
        try {
          for await (const frame of new DpiClient(device.url, device.token).stream(
            path,
            ctl.signal,
          )) {
            if (frame.type !== "doc" || frame.kind !== JOB_RUNS_DOC) continue;
            const doc = frame.value as JobRunsDoc;
            for (const event of jobEvents(
              { deviceId: entry.deviceId, sessionId: entry.sessionId, agentId: entry.agentId },
              entry.runs,
              doc,
            ))
              void this.emit(event);
          }
        } catch {
          /* fall through to the retry below */
        }
        if (ctl.signal.aborted) return;
        await this.deps.monitor.whenOnline(entry.deviceId, ctl.signal);
        if (ctl.signal.aborted) return;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2_000);
          ctl.signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), {
            once: true,
          });
        });
      }
    })();
  }

  /** Poll pending operator inputs for sessions with a busy agent. */
  private async pollInputs(): Promise<void> {
    for (const device of this.deps.registry.list()) {
      const state = this.deps.monitor.state(device.id);
      if (device.lastStatus !== "online" || !device.token) continue;
      if (!state?.info?.capabilities?.includes("operator-input")) continue;
      for (const session of state.tree?.sessions ?? []) {
        if (!session.agents.some((agent) => agent.busy)) {
          this.inputs.delete(`${device.id}/${session.id}`);
          continue;
        }
        const key = `${device.id}/${session.id}`;
        let pending = this.inputs.get(key);
        if (!pending) this.inputs.set(key, (pending = new Set()));
        try {
          const client = new DpiClient(device.url, device.token);
          const requests = await client.request<OperatorInputRequest[]>(
            "GET",
            `/v1/sessions/${encodeURIComponent(session.id)}/operator-inputs`,
            undefined,
            { timeoutMs: 5_000 },
          );
          for (const event of inputEvents(
            { deviceId: device.id, sessionId: session.id },
            pending,
            requests.filter((request) => request.state === "pending"),
          ))
            void this.emit(event);
        } catch {
          /* offline or unsupported; the next tick retries */
        }
      }
    }
  }
}

const defaultDeliver =
  (keys: VapidKeys) =>
  async (
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    notification: PushNotification,
  ) => {
    const result = await sendWebPush(keys, subscription, notification);
    if (result.dead) throw Object.assign(Error("dead subscription"), { dead: true });
  };

/** Short, secret-free status/body prefix so delivery-failed is debuggable from logs. */
function describePushError(e: unknown): string {
  const err = e as { statusCode?: number; body?: unknown; message?: string };
  const status = typeof err.statusCode === "number" ? ` ${err.statusCode}` : "";
  const body =
    typeof err.body === "string" && err.body.length
      ? ` ${err.body.slice(0, 80)}`
      : err.message
        ? ` ${err.message.slice(0, 80)}`
        : "";
  return ` (${status}${body})`.replace(/\s+/g, " ").trimEnd();
}
