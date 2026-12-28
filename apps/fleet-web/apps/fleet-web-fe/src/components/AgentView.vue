<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import {
  Activity,
  ArrowUpRight,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  FolderOpen,
  GitFork,
  MessageSquare,
  Pencil,
  Bell,
  Archive,
  ArchiveRestore,
} from "@lucide/vue";
import type { AgentSummary } from "@sdk/api";
import { lineage } from "@sdk/models";
import TranscriptItem from "./TranscriptItem.vue";
import DeviceIcon from "./DeviceIcon.vue";
import Composer from "./Composer.vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";
import { used } from "../client/contextUsage";
import {
  AutoRetryContinue,
  DEFAULT_AUTO_RETRY_CONTINUE,
  countdownSeconds,
  secondsLeft,
  watchRunFailure,
  type AutoRetryContinueState,
} from "../client/autoRetryContinue";
import OperatorInputPanel from "./OperatorInputPanel.vue";
import ModelDropdown from "./ModelDropdown.vue";
import { appIconUrl as brandIcon } from "../design/appIcon";
import {
  detail,
  detailError,
  historyPaging,
  loadOlderHistory,
  inspectorExpanded, showInspector,
  currentModel,
  usage,
  activeLineage,
  agent,
  agentHandle,
  agentState,
  attempt,
  device,
  notify,
  preset,
  reconnectAgent,
  refreshDetail,
  select,
  selected,
  sessionAgents,
  sessionSummary,
  toggle,
  layout,
  ui,
  archiveAgent,
  unarchiveAgent,
} from "../client/store";

const chat = ref<HTMLElement>();
const lineageNav = ref<HTMLElement>();
const picker = ref(false);
const continuing = ref(false);

// #202: automatic continue with exponential backoff when a provider/LLM failure ends the run.
// The continue affordance stays manual at all times; this only removes the unattended wait.
const autoRetryContinue = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, {
  canContinue: () =>
    !!device.value?.info?.capabilities?.includes("continue") &&
    !agentState.value.running &&
    !!agentState.value.runFailure &&
    agentState.value.runFailure.reason !== "nothing_to_answer",
  onFire: () => void continueRun(),
});
watchRunFailure(
  autoRetryContinue,
  computed(() => agentState.value.runFailure),
  computed(() => agentState.value.running),
);
const autoRetry = computed<AutoRetryContinueState | undefined>(() => autoRetryContinue.pending);
const autoRetryIn = countdownSeconds(autoRetry);
const retryIn = ref(0);
let retryTicker: ReturnType<typeof setInterval> | undefined;
watch(
  () => agentState.value.retry?.at,
  (at) => {
    const tick = () => (retryIn.value = at === undefined ? 0 : secondsLeft(at, Date.now()));
    if (retryTicker) clearInterval(retryTicker);
    retryTicker = undefined;
    if (at !== undefined) {
      tick();
      retryTicker = setInterval(tick, 500);
    }
  },
  { immediate: true },
);
onUnmounted(() => {
  if (retryTicker) clearInterval(retryTicker);
  autoRetryContinue.reset();
});
const items = computed(() => agentState.value.items);
/** True while the reader stays near the bottom; scrolled-up reading pauses auto-scroll. */
const pinned = ref(true);
const liveItem = computed(() => items.value.some((i) => i.kind === "assistant" && i.streaming));
const runningTool = computed(() =>
  items.value.some(
    (i) =>
      (i.kind === "tool" &&
        ["pending", "running", "sleeping", "waiting"].includes(i.call.status)) ||
      (i.kind === "assistant" &&
        i.blocks.some(
          (b) =>
            b.type === "tool" &&
            ["pending", "running", "sleeping", "waiting"].includes(b.call.status),
        )),
  ),
);

const source = (a: AgentSummary) =>
  a.kind === "fork"
    ? `Forked from agent #${a.parentId} at entry #${a.forkedAt}`
    : a.kind === "subagent"
      ? `Owned by agent #${a.ownerAgentId}`
      : "Root agent";
const choices = computed(() =>
  sessionAgents.value
    .map((a) => ({ ...a, lineage: lineage(sessionAgents.value, a.id) }))
    .sort((a, b) => {
      for (let i = 0; i < Math.min(a.lineage.length, b.lineage.length); i++)
        if (a.lineage[i].id !== b.lineage[i].id) return a.lineage[i].id - b.lineage[i].id;
      return a.lineage.length - b.lineage.length;
    }),
);
const current = computed(() => activeLineage.value.at(-1));

const kindLabel = (a: AgentSummary) => (a.kind === "root" ? "agent" : a.kind);

/** Device crumb: show it in the network tree. Workspace crumb: open its root agent. */
function revealDevice() {
  if (!selected.value) return;
  layout.tree = true;
  toggle(selected.value.deviceId, true);
}
function openWorkspace() {
  const root = sessionAgents.value.find((a) => a.kind === "root") ?? sessionAgents.value[0];
  if (root) choose(root.id);
}

function choose(id: number) {
  picker.value = false;
  if (selected.value) select({ ...selected.value, agentId: id });
}

async function continueRun(manual = false) {
  const handle = agentHandle.value;
  if (!handle || continuing.value) return;
  continuing.value = true;
  autoRetryContinue.cancelPending();
  // A genuine operator action re-arms the retry budget; the auto-fire path keeps it for the cap.
  if (manual) autoRetryContinue.reset();
  try {
    const result = await attempt(() => handle.continue());
    // A rejected continue call must not silently end auto-retry: while the failure still stands and
    // nothing is running, schedule the next backoff attempt (budget permitting).
    if (!manual && result === undefined && !agentState.value.running && agentState.value.runFailure)
      autoRetryContinue.onRunFailure(agentState.value.runFailure.reason);
  } finally {
    continuing.value = false;
  }
}

function fork(entryId: number) {
  const handle = agentHandle.value;
  const t = selected.value;
  if (!handle || !t) return;
  ui.dialog = {
    kind: "prompt",
    title: "Fork conversation",
    hint: `${current.value?.name ?? `Agent #${t.agentId}`} / entry #${entryId}. Leave the name blank to use Fork #ID.`,
    label: "Fork name",
    optional: true,
    placeholder: "e.g. Alternative approach",
    submit: "Create fork",
    run: async (name) => {
      const created = await handle.fork({ entryId, name: name || undefined });
      select({ ...t, agentId: created.id });
      notify(`Forked at entry #${entryId}. App State stays shared.`);
    },
  };
}

function renameAgent() {
  const handle = agentHandle.value;
  const a = current.value;
  if (!handle || !a) return;
  ui.dialog = {
    kind: "prompt",
    title: "Rename agent",
    label: "Agent name",
    value: a.named ? a.name : "",
    placeholder: a.name,
    submit: "Save name",
    run: (name) => handle.rename(name),
  };
}

/** Per-thread push control (#99): the bell opens the install's state dialog. */
function threadNotifications() {
  if (!selected.value) return;
  ui.dialog = { kind: "thread-push" };
}

const isArchived = computed(() => !!detail.value?.archived);
// #121: installed-PWA affordances. A standalone (installed) app that cannot
// connect gets a distinct "Reload app" action next to the Retry affordance.
const pwaInstalled = computed(
  () => typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches,
);
function reloadApp() {
  location.reload();
}
function archiveCurrent() {
  const target = detail.value;
  if (!target || !selected.value) return;
  ui.dialog = {
    kind: "prompt",
    title: `Archive ${target.name}?`,
    hint: "Stops all of its work, including subagents, and hides it from the tree. Nothing is deleted; unarchive restores it.",
    submit: "Archive agent",
    danger: true,
    run: () => archiveAgent(selected.value!.deviceId, selected.value!.sessionId, selected.value!.agentId),
  };
}
function unarchiveCurrent() {
  if (!selected.value) return;
  void attempt(() => unarchiveAgent(selected.value!.deviceId, selected.value!.sessionId, selected.value!.agentId));
}

watch(selected, () => {
  picker.value = false;
});

// Follow the bottom of the transcript unless the reader scrolled up.
function updatePinned() {
  const el = chat.value;
  if (!el) return;
  pinned.value = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

// #162: at the very top of the rendered transcript, older history is fetched from the device
// (/entries cursor paging) and prepended; scroll position is preserved and the reader keeps
// scrolling to walk back to the start of the conversation.
function maybeLoadOlder() {
  const el = chat.value;
  if (!el || el.scrollTop > 0) return;
  if (!agentState.value.ready || !items.value.length) return;
  if (historyPaging.done.value || historyPaging.loading.value) return;
  void loadOlderHistory();
}
function onChatScroll() {
  updatePinned();
  maybeLoadOlder();
}

/** Scroll to the bottom now, and again whenever late layout (images, pack renderers) grows it. */
function settleToBottom(el: HTMLElement, settleMs = 2000) {
  const scrollTop = () => el.scrollTo({ top: el.scrollHeight, behavior: "instant" });
  scrollTop();
  const deadline = performance.now() + settleMs;
  let last = -1;
  const step = () => {
    if (performance.now() >= deadline) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight > 120) return; // reader scrolled away
    if (el.scrollHeight !== last) {
      last = el.scrollHeight;
      scrollTop();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function jumpToLatest() {
  const el = chat.value;
  if (!el) return;
  pinned.value = true;
  settleToBottom(el);
}

watch(
  agent.version,
  () => {
    const el = chat.value;
    pinned.value = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  },
  { flush: "pre" },
);
watch(agent.version, () => {
  if (pinned.value)
    void nextTick(() =>
      chat.value?.scrollTo({ top: chat.value.scrollHeight, behavior: "instant" }),
    );
});
// A fresh snapshot (initial load, reconnect re-snapshot, conversation switch) always lands at
// the bottom: the pin heuristic cannot distinguish a fresh load at the top from reading history.
// Registered after the pin watchers so its forced jump wins their stale pre-flush measurement.
watch(
  () => (agentState.value.ready ? agentState.value.snapshotEpoch : 0),
  (epoch, was) => {
    if (!agentState.value.ready || (epoch === was && was !== 0)) return;
    const el = chat.value;
    // A reader who scrolled away is not yanked back down: re-snapshots (reconnects,
    // device restarts) must not fight the reader every couple of seconds. Land at
    // the bottom only when the reader is already there or the view is empty; the
    // Jump-to-latest control offers the way down otherwise.
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight > 120) {
      pinned.value = false;
      return;
    }
    pinned.value = true;
    void nextTick(() => el && settleToBottom(el));
  },
);
watch(
  () => activeLineage.value.length,
  () =>
    void nextTick(
      () => lineageNav.value && (lineageNav.value.scrollLeft = lineageNav.value.scrollWidth),
    ),
);
</script>

<template>
  <section class="chat-panel">
    <header class="chat-header">
      <div class="lineage-picker">
        <div class="lineage-toolbar">
          <nav
            ref="lineageNav"
            class="crumbs conversation-lineage"
            aria-label="Conversation lineage"
          >
            <FleetButton variant="ghost" class="crumb" :title="`${device?.name} · ${device?.url}`" @click="revealDevice">
              <span class="crumb-kind">device</span>
              <span class="crumb-main"
                ><DeviceIcon :device="device" :size="18" /><span class="device-chip">{{
                  device?.id
                }}</span></span
              >
            </FleetButton>
            <ChevronRight class="crumb-sep" :size="18" aria-hidden="true" />
            <FleetButton variant="ghost" class="crumb" :title="sessionSummary?.cwd" @click="openWorkspace">
              <span class="crumb-kind">workspace</span>
              <span class="crumb-main"
                ><FolderOpen :size="18" aria-hidden="true" /><span class="crumb-name">{{
                  sessionSummary?.name
                }}</span></span
              >
            </FleetButton>
            <template v-for="c in activeLineage" :key="c.id">
              <ChevronRight class="crumb-sep" :size="18" aria-hidden="true" />
              <FleetButton variant="ghost"
                class="crumb"
                :class="{ current: c.id === selected?.agentId }"
                :aria-current="c.id === selected?.agentId ? 'page' : undefined"
                :title="source(c)"
                @click="choose(c.id)"
              >
                <span class="crumb-kind">{{ kindLabel(c) }}</span>
                <span class="crumb-main"
                  ><GitFork
                    v-if="c.kind === 'fork'"
                    :size="18"
                    aria-hidden="true"
                  /><CornerDownRight
                    v-else-if="c.kind === 'subagent'"
                    :size="18"
                    aria-hidden="true"
                  /><MessageSquare v-else :size="18" aria-hidden="true" /><span
                    class="crumb-name"
                    >{{ c.name }}</span
                  ></span
                >
              </FleetButton>
            </template>
          </nav>
          <FleetButton variant="icon" icon-only
            class=""
            v-if="isArchived"
            aria-label="Unarchive agent"
            title="Unarchive agent (restores it to the tree; nothing was deleted)"
            @click="unarchiveCurrent"
          >
            <ArchiveRestore :size="18" />
          </FleetButton>
          <FleetButton variant="icon" icon-only
            class=""
            v-else
            aria-label="Archive agent"
            title="Archive agent (stops its work, hides it, deletes nothing)"
            :disabled="!current"
            @click="archiveCurrent"
          >
            <Archive :size="18" />
          </FleetButton>
          <FleetButton variant="icon" icon-only
            class=""
            aria-label="Rename agent"
            title="Rename this agent"
            :disabled="!current"
            @click="renameAgent"
          >
            <Pencil :size="18" />
          </FleetButton>
          <FleetButton variant="icon" icon-only
            class=""
            aria-label="Notification options for this thread"
            title="Notifications for this thread (subscribe, mute)"
            aria-haspopup="dialog"
            :disabled="!current"
            @click="threadNotifications"
          >
            <Bell :size="18" />
          </FleetButton>
          <FleetButton variant="ghost" icon-only
            class="conversation-menu-toggle"
            aria-label="Browse conversations"
            aria-haspopup="dialog"
            :aria-expanded="picker"
            aria-controls="conversation-picker"
            title="Browse roots and forks"
            @click="picker = !picker"
          >
            <ChevronDown :size="18" />
          </FleetButton>
        </div>

        <template v-if="picker">
          <FleetButton variant="secondary"
            class="conversation-menu-dismiss"
            aria-label="Close conversation picker"
            @click="picker = false"
          />
          <section
            id="conversation-picker"
            class="conversation-picker"
            role="dialog"
            aria-label="Choose conversation"
          >
            <div class="conversation-picker-heading">Roots &amp; forks</div>
            <FleetButton variant="secondary"
              v-for="c in choices"
              :key="c.id"
              class="conversation-choice"
              :class="{ selected: c.id === selected?.agentId }"
              :aria-label="c.lineage.map((x) => x.name).join(' → ')"
              :aria-current="c.id === selected?.agentId ? 'page' : undefined"
              @click="choose(c.id)"
            >
              <div class="conversation-choice-content">
                <span class="choice-lineage">
                  <template v-for="(ancestor, index) in c.lineage" :key="ancestor.id">
                    <ChevronRight v-if="index" :size="18" aria-hidden="true" />
                    <span :class="{ 'choice-ancestor': index < c.lineage.length - 1 }">{{
                      ancestor.name
                    }}</span>
                  </template>
                </span>
                <span class="choice-source">{{ source(c) }}</span>
              </div>
              <Check v-if="c.id === selected?.agentId" :size="18" aria-hidden="true" />
              <GitFork v-else-if="c.kind === 'fork'" :size="18" aria-hidden="true" />
              <MessageSquare v-else :size="18" aria-hidden="true" />
            </FleetButton>
          </section>
        </template>
      </div>
    </header>
    <div v-if="current?.kind === 'subagent' && current.ownerAgentId != null" class="ownership-bar">
      <CornerDownRight :size="16" aria-hidden="true" />
      <span>Subagent Spawned and Owned by</span>
      <FleetButton variant="ghost" class="ownership-link" @click="choose(current.ownerAgentId)">agent #{{ current.ownerAgentId }}</FleetButton>
    </div>
    <div class="chat-workspace">
    <div class="chat-viewport">
    <div ref="chat" class="chat-scroll" data-testid="chat" @scroll.passive="onChatScroll">
      <div v-if="!agentState.ready" class="chat-empty chat-waiting" role="status">
        <!-- issue-121 operator follow-up: the ellipsis renders BELOW the
             connecting text — icon first, then the heading/copy, then the dots
             with comfortable spacing — instead of between icon and text. -->
        <div class="chat-waiting-icon"><Activity :size="30" /></div>
        <h2 v-if="agent.status.value === 'fault'">This agent is unavailable.</h2>
        <h2 v-else>Connecting to the agent…</h2>
        <p v-if="agent.fault.value" class="message-error">{{ agent.fault.value }}</p>
        <p v-else>The agent keeps working on {{ device?.id }} while this view connects.</p>
        <TypingEllipsis size="lg" />
        <!-- #121: retryable connection. Re-selects/reconnects the agent handle
             (fresh snapshot); installed PWAs can also reload the app shell. -->
        <div class="chat-waiting-actions">
          <FleetButton variant="secondary" :aria-label="agent.status.value === 'fault' ? 'Reconnect to the agent' : 'Retry connecting to the agent'" @click="reconnectAgent">Retry</FleetButton>
          <FleetButton v-if="pwaInstalled" variant="ghost" aria-label="Reload the app" @click="reloadApp">Reload app</FleetButton>
        </div>
      </div>
      <template v-else>

        <!-- #162: scroll-up history loading. Older entries are prepended above this while the
             reader scrolls; when the oldest page reports no continuation the start is reached. -->
        <!-- A failed page stays retryable: the error block is rendered independently of `done`
             (exhaustion), so a transient fetch failure never masquerades as the conversation start. -->
        <div v-if="items.length && historyPaging.error.value" class="history-loader" data-testid="history-loader">
          <p class="message-error" role="alert" data-testid="history-error">
            Could not load older history: {{ historyPaging.error.value }}
            <FleetButton variant="secondary" size="sm" aria-label="Retry loading older history" @click="loadOlderHistory">Retry</FleetButton>
          </p>
        </div>
        <div
          v-else-if="items.length && !historyPaging.done.value"
          class="history-loader"
          data-testid="history-loader"
        >
          <p v-if="historyPaging.loading.value" class="hint" role="status" data-testid="history-loading">Loading older history…</p>
          <FleetButton v-else variant="ghost"
            data-testid="history-load-older"
            aria-label="Load older history"
            title="Load older history"
            @click="loadOlderHistory"
          >
            <ChevronDown :size="16" aria-hidden="true" /><span>Load older history</span>
          </FleetButton>
        </div>
        <div
          v-else-if="items.length"
          class="history-start"
          data-testid="history-start"
          role="status"
        >
          <span>Start of conversation</span>
        </div>

        <div v-if="!items.length" class="chat-empty">
          <div class="agent-orb"><img :src="brandIcon" alt="MeAll Fleet" /><i /></div>
          <span class="eyebrow">YOUR FLEET AGENT IS READY</span>
          <h2>A conversation with continuity.</h2>
          <p>Messages, tools and state live on {{ device?.id }}, beyond this window.</p>
          <div class="starter-grid">
            <FleetButton variant="secondary"
              @click="
                preset(
                  'Inspect this directory using your tools and give me a brief overview. Do not modify any files.',
                )
              "
            >
              <FolderOpen :size="18" /><strong>Explore this directory</strong
              ><span>See coding tools in action</span><ArrowUpRight :size="18" /></FleetButton>
            <FleetButton variant="secondary"
              @click="
                preset(
                  'Use read_state, then update_state to add a field called progress with value 1 and a boolean called ready with value false.',
                )
              "
            >
              <Braces :size="18" /><strong>Make a state change</strong
              ><span>Watch the workspace update</span><ArrowUpRight :size="18" />
            </FleetButton>
          </div>
        </div>
        <TranscriptItem v-for="item in items" :key="item.id" :item="item" @fork="fork" />
        <div v-if="agentState.running && !liveItem && !runningTool" class="entry live-generation">
          <div class="message-label">
            AGENT
            <span class="streaming">{{
              agentState.retry
                ? `auto-retrying (attempt ${agentState.retry.attempt}) in ${retryIn} s`
                : "Working"
            }}</span>
          </div>
          <TypingEllipsis />
        </div>
        <p v-if="agentState.retry" class="hint retry-note" role="status">
          <span class="auto-retry-spinner" aria-hidden="true" />
          <span>
            auto-retrying (attempt {{ agentState.retry.attempt }}) in {{ retryIn }} s:
            {{ agentState.retry.error }}
          </span>
        </p>
        <div v-if="autoRetry" class="entry auto-retry-note" role="status">
          <p>
            <span class="auto-retry-spinner" aria-hidden="true" />
            <strong>
              auto-retrying (attempt {{ autoRetry.attempt }} of {{ autoRetry.of }}) in {{ autoRetryIn }} s
            </strong>
          </p>
          <p class="hint">
            Continuing without a new message automatically; the button below stays available.
          </p>
        </div>
        <div v-if="agentState.runFailure" class="entry" role="status">
          <p>
            <strong>Run stopped: {{ agentState.runFailure.reason.replaceAll("_", " ") }}</strong>
          </p>
          <p v-if="agentState.runFailure.detail" class="message-error">
            {{ agentState.runFailure.detail }}
          </p>
          <FleetButton variant="secondary"
            v-if="
              agentState.runFailure.reason !== 'nothing_to_answer' &&
              device?.info?.capabilities?.includes('continue')
            "
            class=""
            :disabled="continuing || agentState.running"
            @click="continueRun(true)"
          >
            Continue without a new message
          </FleetButton>
        </div>
        <p v-if="agentState.compactionFailure" class="message-error" role="alert">
          Context compaction failed: {{ agentState.compactionFailure.error }}
        </p>
        <p v-for="(n, i) in agentState.notices" :key="i" class="message-error">{{ n }}</p>
        <p v-if="agentState.ready && detailError" class="message-error detail-error" role="alert">
          Could not load agent details: {{ detailError }}
          <FleetButton variant="secondary" size="sm" aria-label="Retry loading agent details" @click="refreshDetail">Retry</FleetButton>
        </p>
      </template>
    </div>
        <FleetButton variant="ghost"
          v-if="agentState.ready && !pinned && items.length"
          class="jump-latest"
          data-testid="jump-latest"
          aria-label="Jump to latest"
          title="Jump to latest"
          @click="jumpToLatest"
        >
          <ChevronDown :size="16" aria-hidden="true" /><span>Jump to latest</span>
        </FleetButton>
    </div>
    <OperatorInputPanel
      :device-id="selected?.deviceId"
      :session-id="selected?.sessionId"
      :supported="device?.status === 'online' && !!device?.info?.capabilities?.includes('operator-input')"
    />
    <Composer>
      <div class="mini-usage">
        <FleetButton variant="ghost" id="composer-context-shortcut" type="button" aria-label="Open Session context and usage" @click="showInspector('session')"><meter :value="used" :max="currentModel?.contextWindow || 1" min="0" /><span class="context-info">{{ agentState.compactions.length ? 'Compacting · ' : '' }}{{ usage.tokens.toLocaleString() }} tokens · ${{ usage.cost.toFixed(4) }} · {{ detail?.tools.length ?? 0 }} tools</span></FleetButton>
        <ModelDropdown />
      </div>
    </Composer>
    </div>
  </section>
</template>
