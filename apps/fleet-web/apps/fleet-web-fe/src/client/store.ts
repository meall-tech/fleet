import { observeReply, replyKey } from "./unread-replies.js";
// App-wide state: one hub stream, the network, the selected agent and its session/device feeds,
// plus the command helpers every component shares.
import { computed, reactive, ref, shallowRef, watch } from "vue";
import type { AgentDetail, AgentSummary, ModelInfo, NetworkDevice, TaskNode } from "@sdk/api";
import { sumUsage } from "@sdk/transcript";
import { agentTree, lineage, type TreeNode } from "@sdk/models";
import { HubStream } from "./stream";
import { deviceClient, hub, message } from "./hub";
import { readNetworkCache, saveNetworkCache } from "../pwa/network-cache";
import {
  autoSubscribePushThread,
  currentPushSubscriptionId,
  onPushSubscriptionChange,
  resolvePushCredential,
} from "../pwa/notifications";
import { useAgent, useDevice, useNetwork, useSession, type AgentTarget } from "./composables";
import { createHistoryPaging, loadOlderPreservingScroll } from "./history";

export const stream = new HubStream();
export const streamState = ref(stream.state);
stream.onState((s) => (streamState.value = s));
// #101: presence reports carry this install's push-subscription id so hub
// suppression is per install. Resolution is best-effort: no subscription or a
// transient failure reports anonymously (fail open) and heartbeats retry.
stream.setInstallIdResolver(() => currentPushSubscriptionId());
void stream.refreshInstallId();
onPushSubscriptionChange(() => void stream.refreshInstallId());
export const network = useNetwork(stream);
export const configFile = ref<string>();
// #121: "waiting for data" signal. True only once a network frame arrived AND
// the stream is live; a stream death (offline/connecting) resets the wait so
// the tree can distinguish "fetching the fleet" from "genuinely no devices".
const networkFrameReceived = ref(false);
stream.onNetwork(() => (networkFrameReceived.value = true));
export const networkReady = computed(
  () => streamState.value === "live" && networkFrameReceived.value,
);
// Issue #121 operator design round: cached-data fallback. When the hub is
// unreachable, whatever data was last rendered (a live network frame, or the
// snapshot hydrated from storage at boot) is still real data the UI can show.
// `dataFallbackAvailable` therefore gates the offline shell: with it, the
// workspace stays visible under the reconnect popover; without it (nothing ever
// loaded), the full-screen connection-lost state renders.
const cacheHydrated = ref(false);
export const dataFallbackAvailable = computed(
  () => networkFrameReceived.value || cacheHydrated.value,
);
// Issue #121 operator design round: "first load of fresh-or-cached data"
// signal. True once fresh data arrived (successful boot fetch or the first
// live network frame) or the cache fallback is showing. `bootReady` adds the
// offline shell: the boot overlay yields to the full-screen connection-lost
// state when nothing at all is available, instead of covering it.
const firstContentLoaded = ref(false);
export const bootReady = computed(() => firstContentLoaded.value || hubOffline.value);
// issue-121 review: the hub is unreachable (stream died). While this holds the
// UI must not render the normal workspace — the full-screen connection-lost
// state replaces it and the network sidebar stays inactive/not openable.
export const hubOffline = computed(() => streamState.value === "offline");

// ------------------------------------------------------------------ selection + persisted UI state

export const selected = ref<AgentTarget>();
export const overviewDeviceId = ref<string>();
export const expanded = ref(new Set<string>());
export const treeWidth = ref(300);
export const inspectorWidth = ref(450);
/** Which side panels are expanded (persisted). Collapsed panels shrink to an icon rail. */
export const layout = reactive({ tree: true, inspector: true });
const uiLoaded = ref(false);

export const deviceId = computed(() => overviewDeviceId.value ?? selected.value?.deviceId);
export const device = computed(() => network.devices.value.find((d) => d.id === deviceId.value));
export const online = computed(() => device.value?.status === "online");
export const sessionTarget = computed(() =>
  selected.value
    ? { deviceId: selected.value.deviceId, sessionId: selected.value.sessionId }
    : undefined,
);
export const session = useSession(stream, sessionTarget);
export const agent = useAgent(stream, selected);
export const deviceFeed = useDevice(stream, deviceId);

export const sessionSummary = computed(() =>
  device.value?.tree?.sessions.find((s) => s.id === selected.value?.sessionId),
);
export const client = computed(() => (deviceId.value ? deviceClient(deviceId.value) : undefined));
export const agentHandle = computed(() =>
  selected.value && client.value
    ? client.value.agent(selected.value.sessionId, selected.value.agentId)
    : undefined,
);
export const sessionHandle = computed(() =>
  selected.value && client.value ? client.value.session(selected.value.sessionId) : undefined,
);

export function select(target: AgentTarget | undefined, revealSelection = true) {
  overviewDeviceId.value = undefined;
  selected.value = target;
  ui.drawer = false;
  /* #80 item 8: anything that reveals the conversation (tree entries, job-run
     navigation, right-sidebar links) also closes the inspector overlay when
     narrow, so the conversation is actually visible. */
  if (narrow.value) ui.inspectorOverlay = false;
  pendingReveal = !!target && revealSelection;
  reveal();
}

export function openDevice(id: string) {
  select(undefined);
  overviewDeviceId.value = id;
  toggle(id, true);
}

// Expand the selected agent's device, session and ancestors once it shows up in the tree (a new
// fork or agent appears a moment after the call that created it).
let pendingReveal = false;
function reveal() {
  const t = selected.value;
  if (!pendingReveal || !t) return;
  const agents = network.devices.value
    .find((d) => d.id === t.deviceId)
    ?.tree?.sessions.find((s) => s.id === t.sessionId)?.agents;
  const byId = new Map((agents ?? []).map((a) => [a.id, a]));
  const keys = [
    t.deviceId,
    `${t.deviceId}/s/${t.sessionId}`,
    `${t.deviceId}/s/${t.sessionId}/a/${t.agentId}`,
  ];
  let current = byId.get(t.agentId);
  const seen = new Set<number>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = current.parentId ?? current.ownerAgentId;
    if (parent === undefined) break;
    keys.push(`${t.deviceId}/s/${t.sessionId}/a/${parent}`);
    current = byId.get(parent);
  }
  if (keys.some((k) => !expanded.value.has(k)))
    expanded.value = new Set([...expanded.value, ...keys]);
  if (byId.has(t.agentId)) pendingReveal = false;
}
watch(() => network.devices.value, reveal);

export function toggle(key: string, open?: boolean) {
  const next = new Set(expanded.value);
  if (open ?? !next.has(key)) next.add(key);
  else next.delete(key);
  expanded.value = next;
}

const saveLater = (() => {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  return (key: string, value: unknown) => {
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => void hub.uiSet(key, value).catch(() => {}), 300),
    );
  };
})();
// Selection saves at once so a quick reload restores it; drags (width) debounce.
watch(
  selected,
  (v) => uiLoaded.value && void hub.uiSet("tree.selected", v ?? null).catch(() => {}),
);
watch(
  overviewDeviceId,
  (v) => uiLoaded.value && void hub.uiSet("device.overview", v ?? null).catch(() => {}),
);
watch(treeWidth, (v) => uiLoaded.value && saveLater("tree.width", v));
watch(inspectorWidth, (v) => uiLoaded.value && saveLater("inspector.width", v));
watch(layout, (v) => uiLoaded.value && saveLater("layout.panels", { ...v }));

export async function boot() {
  stream.start();
  try {
    const [net, sel, width, rightWidth, panels, overview] = await Promise.all([
      hub.network(),
      hub.uiGet<AgentTarget>("tree.selected"),
      hub.uiGet<number>("tree.width"),
      hub.uiGet<number>("inspector.width"),
      hub.uiGet<{ tree: boolean; inspector: boolean }>("layout.panels"),
      hub.uiGet<string>("device.overview"),
    ]);
    if (panels) Object.assign(layout, panels);
    if (net.configFile) configFile.value = net.configFile;
    if (!network.model.devices.length)
      network.model.apply({ type: "network", devices: net.devices });
    // Issue #121 operator design round: fresh data arrived — the boot overlay
    // may go, and this snapshot becomes the offline cached-data fallback.
    firstContentLoaded.value = true;
    if (net.devices.length) saveNetworkCache(net.devices, net.configFile);
    // Every device starts folded; select() opens only the active device, workspace and agent.
    expanded.value = new Set();
    if (width) treeWidth.value = width;
    // Issue #146: restore the saved inspector width without an upper clamp;
    // only the 320px minimum still applies.
    if (rightWidth) inspectorWidth.value = Math.max(320, rightWidth);
    if (overview && net.devices.some((d) => d.id === overview)) openDevice(overview);
    else if (sel && net.devices.some((d) => d.id === sel.deviceId)) select(sel);
    else autoSelect(net.devices);
  } catch (e) {
    // Issue #121 operator design round: an offline boot (hub unreachable) still
    // shows the workspace from the last saved snapshot when one exists; only a
    // boot with nothing cached falls through to the offline shell (via the
    // bounded unreachable gate) with the raw error surfaced.
    const cached = readNetworkCache();
    if (cached?.devices.length) {
      if (!network.model.devices.length)
        network.model.apply({ type: "network", devices: cached.devices });
      configFile.value = cached.configFile;
      expanded.value = new Set();
      cacheHydrated.value = true;
      firstContentLoaded.value = true;
      autoSelect(cached.devices);
    } else {
      ui.error = message(e);
    }
  } finally {
    uiLoaded.value = true;
  }
}

/** With nothing saved, open the first agent on the first online device that has a session. */
function autoSelect(devices: NetworkDevice[]) {
  for (const d of devices) {
    const s = d.status === "online" ? d.tree?.sessions[0] : undefined;
    const a = s?.agents.find((x) => x.kind === "root") ?? s?.agents[0];
    if (s && a) return select({ deviceId: d.id, sessionId: s.id, agentId: a.id });
  }
  if (devices[0]) openDevice(devices[0].id);
}

// Issue #121 operator design round: persist the last live snapshot so the next
// offline boot can show cached data. Only while genuinely live (networkReady)
// and only when there is something to show — a cached-empty write would
// otherwise make a later offline boot look like "nothing configured".
watch([networkReady, () => network.devices.value], ([ready, devices]) => {
  if (ready && devices.length) saveNetworkCache(devices, configFile.value);
});

// The device answered "not found" for the selected agent and its session left the tree: it was archived.
watch(
  () => [agent.status.value, sessionSummary.value] as const,
  ([status, summary]) => {
    if (!selected.value || status !== "fault" || summary || !online.value) return;
    notify("That session was archived on its device.");
    select(undefined);
  },
);

// ------------------------------------------------------------------ derived agent views

export const models = computed<ModelInfo[]>(() => device.value?.info?.models ?? []);
export const agentState = agent.state;
export const sessionAgents = computed(() =>
  session.state.value.agents.length
    ? session.state.value.agents
    : (sessionSummary.value?.agents ?? []),
);
export const agentSummary = computed(() =>
  sessionAgents.value.find((a) => a.id === selected.value?.agentId),
);
export const activeLineage = computed(() =>
  selected.value ? lineage(sessionAgents.value, selected.value.agentId) : [],
);

/** Tasks of this agent and every subagent it owns (transitively), with inherited background. */
export const tasks = computed(() => {
  const id = selected.value?.agentId;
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
export const busy = computed(
  () =>
    agentState.value.running ||
    tasks.value.some((t) => !t.effectiveBackground && t.conversationId === selected.value?.agentId),
);
export const usage = computed(() => sumUsage(agentState.value.usage));
export const currentModel = computed(() => {
  const m = agentState.value.agent.model;
  return models.value.find((x) => x.provider === m?.provider && x.id === m?.modelId);
});

/** Tools and extensions come from GET agent (not streamed); refresh on selection and config changes. */
export const detail = shallowRef<AgentDetail>();
// #121: a failed agent-detail fetch is surfaced (inline error + Retry in the
// chat) instead of silently degrading to "no tools/extensions configured".
export const detailError = ref("");
let detailSeq = 0;
export async function refreshDetail() {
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

// #121: Retry affordance for the agent-connecting chat state. Re-arms the
// agent feed for a fresh snapshot; detail reloads through its existing watcher.
export function reconnectAgent() {
  if (!selected.value) return;
  agent.reconnect();
  void refreshDetail();
}

// #162: scroll-up history paging. The initial snapshot is bounded; older entries load from the
// device's cursor-paged /entries endpoint while the reader scrolls to the top of the transcript.
export const historyPaging = createHistoryPaging({
  handle: () => agentHandle.value,
  state: () => agentState.value,
  prepend: (entries) => agent.model.prependHistory(entries),
  // Selection changes and fresh snapshots (reconnect/resync re-window the transcript) re-arm paging.
  resetKey: () =>
    selected.value
      ? `${selected.value.deviceId}/${selected.value.sessionId}/${selected.value.agentId}:${agentState.value.snapshotEpoch}`
      : "",
});
/** Load one older page, prepending it without jumping the reader's scroll position. */
export function loadOlderHistory(): Promise<void> {
  return loadOlderPreservingScroll(historyPaging, () =>
    document.querySelector<HTMLElement>(".chat-scroll") ?? undefined,
  );
}

// ------------------------------------------------------------------ UI chrome

export const ui = reactive({
  error: "",
  toast: "",
  drawer: false,
  /** Narrow screens: the inspector opens over the chat instead of taking a column. */
  inspectorOverlay: false,
  tab: "session",
  composer: "",
  dialog: undefined as Dialog | undefined,
});

export type Dialog =
  | { kind: "new-session"; deviceId?: string }
  | { kind: "models" }
  | { kind: "settings"; section?: string }
  | { kind: "thread-push" }
  | { kind: "path"; path: string }
  | { kind: "compaction" }
  | {
      kind: "prompt";
      title: string;
      label?: string;
      value?: string;
      placeholder?: string;
      hint?: string;
      multiline?: boolean;
      optional?: boolean;
      submit: string;
      danger?: boolean;
      run: (value: string) => Promise<unknown>;
    };

let toastTimer: ReturnType<typeof setTimeout>;
export function notify(text: string) {
  ui.toast = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (ui.toast = ""), 4500);
}

export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  ui.error = "";
  try {
    return await fn();
  } catch (e) {
    ui.error = message(e);
    return undefined;
  }
}

// ------------------------------------------------------------------ per-thread push (#99)

/**
 * Global auto-subscribe hook (#99): called after a message was sent in the
 * selected thread. The hub applies the rule — when the install's toggle is
 * ON, the install switches to mode "selected" and the parent-agent
 * conversation key is added, unless the thread is muted (muted always wins,
 * muted threads are never re-added). Best effort: any failure is ignored,
 * messaging must never depend on push bookkeeping.
 */
export async function autoSubscribeSelectedThread(): Promise<void> {
  const t = selected.value;
  if (!t) return;
  try {
    const id = await currentPushSubscriptionId();
    if (!id) return;
    let credential = "";
    try {
      const management = await hub.management();
      if (management.enabled) credential = management.operatorKey ?? "";
    } catch {
      /* management disabled or unreachable: remote path below */
    }
    if (!credential) credential = await resolvePushCredential("");
    if (!credential) return;
    await autoSubscribePushThread(id, replyKey(t.deviceId, t.sessionId, t.agentId), credential);
  } catch {
    /* push bookkeeping never blocks messaging */
  }
}

export function preset(text: string) {
  ui.composer = text;
  setTimeout(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus());
}

// ------------------------------------------------------------------ archived agents

/** Archived-only tree view. Nothing is deleted by archiving; unarchive restores everything. */
export const showArchived = ref(false);
/** issue 148: active-only sidebar filter (busy or unread-reply agents). Presentation-only, session-scoped:
 * it resets to off on every reload, exactly like `showArchived`, and is forced off in archive view. */
export const showActiveOnly = ref(false);
const archivedLists = ref(new Map<string, AgentSummary[]>());
export const archivedCount = (deviceId: string, sessionId: string) =>
  archivedLists.value.get(`${deviceId}/${sessionId}`)?.length ?? 0;

async function refreshArchived() {
  const next = new Map<string, AgentSummary[]>();
  for (const d of network.devices.value) {
    if (d.status !== "online") continue;
    const device = deviceClient(d.id);
    for (const s of d.tree?.sessions ?? []) {
      try {
        next.set(`${d.id}/${s.id}`, await device.session(s.id).agents("archived"));
      } catch {}
    }
  }
  archivedLists.value = next;
}

watch(showArchived, () => void refreshArchived());
// Keep archived counts and the archived view fresh; network frames carry only active agents.
let lastArchivedRefresh = 0;
watch(network.devices, () => {
  if (Date.now() - lastArchivedRefresh < 10_000) return;
  lastArchivedRefresh = Date.now();
  void refreshArchived();
});

/** The tree as shown: either the live network or, archived-only, the archived agents per session. */
export const displayTree = computed<TreeNode[]>(() => {
  if (!showArchived.value) return network.tree.value;
  return network.tree.value.map((device) =>
    device.type !== "device" || device.status !== "online"
      ? device
      : {
          ...device,
          children: device.children.map((node) => {
            if (node.type !== "session") return node;
            const agents = archivedLists.value.get(`${node.deviceId}/${node.session.id}`) ?? [];
            const next: Extract<TreeNode, { type: "session" }> = {
              ...node,
              children: agentTree(
                node.deviceId,
                { ...node.session, busy: agents.some((a) => a.busy), agents },
                node.stale,
              ),
            };
            return next;
          }),
        },
  );
});

/** Archive an agent: stop its work, hide it (and its subagents) from the default lists. */
export async function archiveAgent(deviceId: string, sessionId: string, agentId: number) {
  await deviceClient(deviceId).agent(sessionId, agentId).archive();
  if (
    selected.value?.deviceId === deviceId &&
    selected.value.sessionId === sessionId &&
    (selected.value.agentId === agentId ||
      lineage(sessionAgents.value, selected.value.agentId).some((a) => a.id === agentId))
  ) {
    const summary = await deviceClient(deviceId).session(sessionId).get();
    const fallback = summary.agents.find((a) => a.kind === "root") ?? summary.agents[0];
    if (fallback) select({ deviceId, sessionId, agentId: fallback.id });
    else select(undefined);
  }
  void refreshArchived();
  notify("Agent archived: its work was stopped and it is hidden. Nothing was deleted.");
}

export async function unarchiveAgent(deviceId: string, sessionId: string, agentId: number) {
  await deviceClient(deviceId).agent(sessionId, agentId).unarchive();
  void refreshArchived();
  notify("Agent unarchived; its history and receipts are back.");
}

// ------------------------------------------------------------------ formatting

export const number = (n: number) =>
  Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const json = (v: unknown) => JSON.stringify(v, null, 2);
export const icon = (modelId = "") =>
  `/icons/${models.value.find((m) => m.id === modelId)?.icon ?? "lab.png"}`;
export const shortPath = (s = "", n = 34) => (s.length > n ? "…" + s.slice(-(n - 1)) : s);
export function ago(ms?: number) {
  if (!ms) return "never";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

// ------------------------------------------------------------------ shared agent commands

export const interrupting = ref(false);
/** Escape and the Interrupt button: stop foreground work and owned subagents; background jobs continue. */
export async function interrupt() {
  if (!busy.value || interrupting.value || !agentHandle.value) return;
  interrupting.value = true;
  const done = await attempt(() => agentHandle.value!.abort(false));
  if (done) notify("Foreground work interrupted. Background jobs continue.");
  interrupting.value = false;
}

// ------------------------------------------------------------------ panel layout

const narrowQuery = window.matchMedia("(max-width: 1100px)");
/** Below 1100px the inspector never takes a column; it opens over the chat. */
export const narrow = ref(narrowQuery.matches);
narrowQuery.addEventListener("change", (e) => {
  narrow.value = e.matches;
  if (!e.matches) {
    ui.drawer = false;
    ui.inspectorOverlay = false;
  }
});
export const inspectorExpanded = computed(() =>
  narrow.value ? ui.inspectorOverlay : layout.inspector,
);

/** Show the inspector, optionally on a tab: expand its column, or open it over the chat when narrow. */
export function showInspector(tab?: string) {
  if (tab) ui.tab = tab;
  /* #80 item 9: at most one sidebar on mobile — opening the inspector overlay
     closes the network drawer. Desktop is unaffected. */
  if (narrow.value) {
    ui.inspectorOverlay = true;
    ui.drawer = false;
  } else layout.inspector = true;
}

export function hideInspector() {
  if (narrow.value) ui.inspectorOverlay = false;
  else layout.inspector = false;
}

export function toggleTree() {
  if (!narrow.value) layout.tree = !layout.tree;
  else {
    /* #80 item 9: at most one sidebar on mobile — opening the network drawer
       closes the inspector overlay. */
    ui.drawer = !ui.drawer;
    if (ui.drawer) {
      layout.tree = true;
      ui.inspectorOverlay = false;
    }
  }
}

export function toggleInspector() {
  if (inspectorExpanded.value) hideInspector();
  else showInspector();
}

// Panel hotkeys. macOS browsers use Cmd for new window/tab, so Ctrl+N and Ctrl+T reach the page;
// elsewhere browsers reserve Ctrl+N and Ctrl+T, so Alt+Shift takes their place.
const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
export const panelKeys = mac
  ? { tree: "Ctrl+N", inspector: "Ctrl+T" }
  : { tree: "Alt+Shift+N", inspector: "Alt+Shift+T" };

export function panelHotkey(e: KeyboardEvent): "tree" | "inspector" | undefined {
  const held = mac
    ? e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
    : e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey;
  if (!held || e.repeat || e.isComposing) return;
  if (e.code === "KeyN") return "tree";
  if (e.code === "KeyT") return "inspector";
}

// Baseline existing replies on connection; only newly observed completions are unread.
export const unreadReplies = ref(new Set<string>());
const replyVersions = new Map<string, number | undefined>();
export { replyKey };
watch([network.devices, selected], () => {
  const unread = new Set(unreadReplies.value);
  for (const d of network.devices.value)
    for (const s of d.tree?.sessions ?? [])
      for (const a of s.agents) {
        const key = replyKey(d.id, s.id, a.id);
        observeReply(replyVersions, unread, key, a.completedReplyId);
        const t = selected.value;
        if (
          t &&
          t.deviceId === d.id &&
          t.sessionId === s.id &&
          t.agentId === a.id &&
          !document.hidden
        )
          unread.delete(key);
      }
  unreadReplies.value = unread;
});

// Returning to a visible tab is viewing its selected conversation, even without a network update.
document.addEventListener("visibilitychange", () => {
  const t = selected.value;
  if (document.hidden) {
    // #103: going hidden must correct presence IMMEDIATELY — background
    // timers are throttled, so the heartbeat cannot be relied on and the
    // stale "focused, viewing K" report would otherwise keep suppressing
    // pushes for the whole TTL. HubStream.reportHidden() sends a focused:false
    // keepalive PUT at once (the call is idempotent; pagehide repeats it).
    stream.reportHidden();
    return;
  }
  if (t) {
    const unread = new Set(unreadReplies.value);
    unread.delete(replyKey(t.deviceId, t.sessionId, t.agentId));
    unreadReplies.value = unread;
  }
  // Background resilience (#99): if the tab was suspended, the EventSource may
  // have sat in CONNECTING and missed frames; recreate it when its last frame
  // is stale. A healthy socket (recent frame) is left alone.
  stream.reportVisible();
  stream.noteVisible();
  reportPresence();
});

// #103: the page is being unloaded (app killed / closed): sendBeacon the
// focused:false report; fetch PUTs may not complete during unload.
document.addEventListener("pagehide", () => stream.reportUnload());

// Focus changes are the suppression basis (#99): focusin/focusout re-report
// so the hub always knows whether some tab is focused on this conversation.
document.addEventListener("focusin", reportPresence);
document.addEventListener("focusout", reportPresence);

// Push suppression (#99, revised by #101): the hub pushes unless one of THIS
// install's own tabs is FOCUSED (document hasFocus) showing the conversation
// with fresh (heartbeat-refreshed) presence. A focused window on another
// machine no longer mutes this install; visibility alone, an unfocused
// window and a closed or backgrounded app all fail open to delivery. Reports
// ride on the stream connection (re-sent on reconnect from this latest
// value); the 12 s cadence lives in HubStream's heartbeat timer. #103: going
// hidden or unloading reports focused:false at once, so a backgrounded or
// killed app stops suppressing its own push immediately.
function reportPresence() {
  const t = selected.value;
  const focused = document.hasFocus();
  stream.presence(focused, focused && t ? replyKey(t.deviceId, t.sessionId, t.agentId) : undefined);
}
watch(selected, reportPresence, { flush: "sync" });
