// Per-conversation chat scope. The classic layout binds one scope to the
// globally selected conversation; each dock or mobile conversation creates its own
// scope, so multiple conversations can be open, live and interactive at once.
// Stream slots are generalized to per-scope subscription handles.
import { computed, inject, ref, shallowRef, watch, type ComputedRef, type Ref } from "vue";
import type { AgentDetail, AgentSummary, ModelInfo, SessionSummary, TaskNode } from "@sdk/api";
import type { AgentViewState } from "@sdk/models";
import { sumUsage } from "@sdk/transcript";
import { lineage } from "@sdk/models";
import { deviceClient, message } from "./hub.js";
import { useAgent, useSession, type AgentTarget } from "./composables.js";
import { createHistoryPaging, loadOlderPreservingScroll } from "./history.js";
import type { HubStream } from "./stream.js";

import type { NetworkDevice } from "@sdk/api";

export interface ChatDeps {
  /** Live network devices, for device + session-tree lookups. */
  devices: () => NetworkDevice[];
  notify: (text: string) => void;
  attempt: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
}

let activeChat: ChatScope | undefined;
export const dockChats = new Map<string, ChatScope>();
export const mobileChats = new Map<string, ChatScope>();
export const CHAT_KEY = Symbol("fleet-chat-scope");

/** Register the fallback scope (the classic layout's selected conversation). */
export function setActiveChat(scope: ChatScope) {
  activeChat = scope;
}

/** Inside a conversation panel: the panel's scope. Anywhere else: the globally selected conversation. */
export function useChat(): ChatScope {
  return (inject<ChatScope | undefined>(CHAT_KEY, undefined) ?? activeChat)!;
}

/** Slot handles: one per scope so many conversations subscribe concurrently.
 * The global scope keeps the classic slot names ("agent"/"session"). */
export const chatSlots = (id: string) => ({ agent: `agent:${id}`, session: `session:${id}` });


type AgentFeed = ReturnType<typeof useAgent>;
type SessionFeed = ReturnType<typeof useSession>;
type Paging = ReturnType<typeof createHistoryPaging>;

export interface ChatScope {
  target: Ref<AgentTarget | undefined>;
  device: ComputedRef<NetworkDevice | undefined>;
  online: ComputedRef<boolean>;
  models: ComputedRef<ModelInfo[]>;
  sessionSummary: ComputedRef<SessionSummary | undefined>;
  sessionAgents: ComputedRef<AgentSummary[]>;
  agentSummary: ComputedRef<AgentSummary | undefined>;
  activeLineage: ComputedRef<AgentSummary[]>;
  tasks: ComputedRef<(TaskNode & { effectiveBackground: boolean })[]>;
  busy: ComputedRef<boolean>;
  usage: ComputedRef<ReturnType<typeof sumUsage>>;
  currentModel: ComputedRef<ModelInfo | undefined>;
  agentState: ComputedRef<AgentViewState>;
  agent: AgentFeed;
  session: SessionFeed;
  client: ComputedRef<ReturnType<typeof deviceClient> | undefined>;
  agentHandle: ComputedRef<undefined | ReturnType<ReturnType<typeof deviceClient>["agent"]>>;
  sessionHandle: ComputedRef<undefined | ReturnType<ReturnType<typeof deviceClient>["session"]>>;
  detail: Ref<AgentDetail | undefined>;
  detailError: Ref<string>;
  refreshDetail: () => Promise<void>;
  reconnectAgent: () => void;
  interrupt: () => Promise<void>;
  interrupting: Ref<boolean>;
  draft: Ref<string>;
  historyPaging: Paging;
  loadOlderHistory: () => Promise<void>;
}

export function createChatScope(
  stream: HubStream,
  target: Ref<AgentTarget | undefined>,
  deps: ChatDeps,
  options: { slots?: { agent: string; session: string }; scrollEl?: () => HTMLElement | undefined } = {},
): ChatScope {
  const { agent: agentSlot, session: sessionSlot } = options.slots ?? { agent: "agent", session: "session" };
  const session = useSession(stream, target, sessionSlot);
  const agent = useAgent(stream, target, agentSlot);
  const agentState = agent.state;
  const device = computed(() => deps.devices().find((d) => d.id === target.value?.deviceId));
  const online = computed(() => device.value?.status === "online");
  const models = computed<ModelInfo[]>(() => device.value?.info?.models ?? []);
  const client = computed(() => (target.value ? deviceClient(target.value.deviceId) : undefined));
  const agentHandle = computed(() =>
    target.value && client.value
      ? client.value.agent(target.value.sessionId, target.value.agentId)
      : undefined,
  );
  const sessionHandle = computed(() =>
    target.value && client.value ? client.value.session(target.value.sessionId) : undefined,
  );
  const sessionSummary = computed(() =>
    device.value?.tree?.sessions.find((s) => s.id === target.value?.sessionId),
  );
  const sessionAgents = computed(() =>
    session.state.value.agents.length
      ? session.state.value.agents
      : (sessionSummary.value?.agents ?? []),
  );
  const agentSummary = computed(() =>
    sessionAgents.value.find((a) => a.id === target.value?.agentId),
  );
  const activeLineage = computed(() =>
    target.value ? lineage(sessionAgents.value, target.value.agentId) : [],
  );

  /** Tasks of this agent and every subagent it owns (transitively), with inherited background. */
  const tasks = computed(() => {
    const id = target.value?.agentId;
    if (id === undefined) return [] as (TaskNode & { effectiveBackground: boolean })[];
    const agents = sessionAgents.value;
    const owned = new Set([id]);
    for (let changed = true; changed;) {
      changed = false;
      for (const a of agents)
        if (a.ownerAgentId !== undefined && owned.has(a.ownerAgentId) && !owned.has(a.id)) {
          owned.add(a.id);
          changed = true;
        }
    }
    const all = session.state.value.tasks;
    const byId = new Map(all.map((t) => [t.id, t]));
    const ownerTask = new Map(agents.map((a) => [a.id, a.ownerTaskId]));
    return all
      .filter((t) => owned.has(t.conversationId))
      .map((task) => {
        let current: TaskNode | undefined = task;
        let effectiveBackground = false;
        const seen = new Set<number>();
        while (current && !seen.has(current.id)) {
          seen.add(current.id);
          if (current.background) {
            effectiveBackground = true;
            break;
          }
          const ownerId: number | undefined = current.owner ?? ownerTask.get(current.conversationId);
          current = ownerId === undefined ? undefined : byId.get(ownerId);
        }
        return { ...task, effectiveBackground };
      });
  });
  const busy = computed(
    () =>
      agentState.value.running ||
      tasks.value.some((t) => !t.effectiveBackground && t.conversationId === target.value?.agentId),
  );
  const usage = computed(() => sumUsage(agentState.value.usage));
  const currentModel = computed(() => {
    const m = agentState.value.agent.model;
    return models.value.find((x) => x.provider === m?.provider && x.id === m?.modelId);
  });

  // Tools and extensions come from GET agent (not streamed); refreshed on selection and config changes.
  const detail = shallowRef<AgentDetail>();
  const detailError = ref("");
  let detailSeq = 0;
  async function refreshDetail() {
    const handle = agentHandle.value;
    const seq = ++detailSeq;
    if (!handle || !online.value) {
      detailError.value = "";
      return void (detail.value = undefined);
    }
    try {
      const d = await handle.get();
      if (seq === detailSeq) {
        detailError.value = "";
        detail.value = d;
      }
    } catch (e) {
      if (seq === detailSeq) {
        detail.value = undefined;
        detailError.value = message(e);
      }
    }
  }
  watch([agentHandle, online], () => void refreshDetail(), { immediate: true });
  watch(() => JSON.stringify(agentState.value.agent.extensions), () => void refreshDetail());

  // Retry affordance for the agent-connecting chat state; detail reloads through its watcher.
  function reconnectAgent() {
    if (!target.value) return;
    agent.reconnect();
    void refreshDetail();
  }

  /** This conversation's composer draft: per panel, so two open conversations
   * never mirror each other's typing. */
  const draft = ref("");
  const interrupting = ref(false);
  /** Escape and the Interrupt button: stop foreground work and owned subagents; background jobs continue. */
  async function interrupt() {
    if (!busy.value || interrupting.value || !agentHandle.value) return;
    interrupting.value = true;
    const done = await deps.attempt(() => agentHandle.value!.abort(false));
    if (done) deps.notify("Foreground work interrupted. Background jobs continue.");
    interrupting.value = false;
  }

  const historyPaging = createHistoryPaging({
    handle: () => agentHandle.value,
    state: () => agentState.value,
    prepend: (entries) => agent.model.prependHistory(entries),
    resetKey: () =>
      target.value
        ? `${target.value.deviceId}/${target.value.sessionId}/${target.value.agentId}:${agentState.value.snapshotEpoch}`
        : "",
  });
  const loadOlderHistory = () =>
    loadOlderPreservingScroll(historyPaging, options.scrollEl ?? (() =>
      document.querySelector<HTMLElement>(".chat-scroll") ?? undefined));

  return {
    target,
    draft,
    device,
    online,
    models,
    sessionSummary,
    sessionAgents,
    agentSummary,
    activeLineage,
    tasks,
    busy,
    usage,
    currentModel,
    agentState,
    agent,
    session,
    client,
    agentHandle,
    sessionHandle,
    detail,
    detailError,
    refreshDetail,
    reconnectAgent,
    interrupt,
    interrupting,
    historyPaging,
    loadOlderHistory,
  };
}

/** Release a scope's stream subscriptions when its dock/mobile conversation closes. */
export function releaseChatScope(stream: HubStream, scope: ChatScope) {
  scope.agent.dispose();
  scope.session.dispose();
}
