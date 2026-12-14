<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, ref, watch } from "vue";
import { devicePacks, loadDevicePacks, loadPackUi, packUiAvailable } from "../client/packRuntime";
import {
  Activity,
  Braces,
  ChevronDown,
  FolderOpen,
  Pencil,
  Server,
  ShieldCheck,
  Wrench,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
} from "@lucide/vue";
import { THINKING_LEVELS, type ThinkingLevel } from "@sdk/api";
import type { StateChange } from "@sdk/app-state";
import JsonView from "./JsonView.vue";
import HighlightedEditor from "./HighlightedEditor.vue";
const stateMode = ref("Raw JSON");
import StateEditor from "./StateEditor.vue";
import AgentActivity from "./AgentActivity.vue";
import TasksPanel from "./TasksPanel.vue";
import ExtensionsPanel from "./ExtensionsPanel.vue";
import ContextBar from "./ContextBar.vue";
import { packPanelIcon } from "../design/packIcons";
import { message } from "../client/hub";
import { toolSignature } from "../client/signature";
import {
  agentHandle,
  agentState,
  attempt,
  busy,
  currentModel,
  detail,
  device,
  deviceFeed,
  hideInspector,
  icon,
  inspectorExpanded,
  json,
  notify,
  number,
  refreshDetail,
  session,
  sessionHandle,
  sessionSummary,
  showInspector,
  tasks,
  ui,
  usage,
  selected,
  select,
  panelKeys,
} from "../client/store";

// Each tool's parameters as a highlighted TypeScript declaration, rebuilt only when the tools change.
const signatures = computed(
  () => new Map(detail.value?.tools.map((t) => [t.name, toolSignature(t.name, t.parameters)])),
);

watch(
  [() => device.value?.id, () => JSON.stringify(device.value?.info?.packs ?? [])],
  ([id]) => {
    if (id) void loadDevicePacks(id);
  },
  { immediate: true },
);
const activePacks = computed(() => {
  const selectedExtensions = new Set(detail.value?.extensions ?? []);
  return devicePacks(device.value?.id).filter((pack) => packUiAvailable(pack, selectedExtensions));
});
const runtimePanels = computed(() =>
  activePacks.value.flatMap((pack) =>
    pack.runtime?.uiEntry
      ? pack.components.ui
          .filter((component) => !component.transcriptOnly)
          .map((component) => ({ pack, component, id: `pack:${pack.id}:${component.id}` }))
      : [],
  ),
);
const visibleRuntimePanels = computed(() =>
  runtimePanels.value.filter((panel) => panel.id === ui.tab),
);
const uiModules = ref(new Map<string, { panels?: Record<string, string> }>());
let panelLoadSequence = 0;
watch(
  () =>
    [
      device.value?.id,
      activePacks.value
        .map((pack) => `${pack.id}@${pack.version}:${pack.archiveSha256 ?? ""}`)
        .join(","),
    ] as const,
  async ([deviceId]) => {
    const sequence = ++panelLoadSequence;
    uiModules.value = new Map();
    if (!deviceId) return;
    const entries = activePacks.value.filter((pack) => pack.runtime?.uiEntry);
    const results = await Promise.allSettled(entries.map((pack) => loadPackUi(deviceId, pack)));
    if (sequence !== panelLoadSequence) return;
    uiModules.value = new Map(
      entries.flatMap((pack, index) =>
        results[index].status === "fulfilled" ? [[pack.id, results[index].value]] : [],
      ),
    );
  },
  { immediate: true },
);
const tabs = computed(() => [
  { id: "session", label: "Session", icon: FolderOpen },
  ...(device.value?.info?.capabilities.includes("docs")
    ? [{ id: "state", label: "State", icon: Braces }]
    : []),
  ...runtimePanels.value
    .filter(({ pack, component }) => panelTag(pack.id, component.id))
    .map(({ component, id }) => ({ id, label: component.title, icon: packPanelIcon(component.icon) })),
  { id: "tasks", label: "Tasks", icon: Activity },
  { id: "tools", label: "Tools", icon: Wrench },
  { id: "extensions", label: "Extend", icon: Puzzle },
]);
const panelTag = (packId: string, componentId: string) => {
  const panel = runtimePanels.value.find(
    (item) => item.pack.id === packId && item.component.id === componentId,
  );
  return uiModules.value.get(packId)?.panels?.[componentId] ?? panel?.component.element;
};
const navigatePackAgent = (
  event: CustomEvent<{ deviceId: string; sessionId: string; agentId: number }>,
) =>
  select({
    deviceId: event.detail.deviceId,
    sessionId: event.detail.sessionId,
    agentId: event.detail.agentId,
  });
watch(
  tabs,
  (visible) => {
    if (!visible.some((tab) => tab.id === ui.tab)) ui.tab = "session";
  },
  { immediate: true },
);
const usageRows = computed(() => [
  { label: "Input", tokens: usage.value.input, cost: usage.value.inputCost },
  { label: "Output", tokens: usage.value.output, cost: usage.value.outputCost },
  { label: "Cache read", tokens: usage.value.cacheRead, cost: usage.value.cacheReadCost },
  { label: "Cache write", tokens: usage.value.cacheWrite, cost: usage.value.cacheWriteCost },
]);
const background = computed(() => tasks.value.filter((t) => t.background).length);

function navigateTabs(event: KeyboardEvent) {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(event.key)) return;
  const buttons = Array.from(
    (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  );
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.click();
  buttons[next]?.focus();
  buttons[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function configure(
  patch: Parameters<NonNullable<typeof agentHandle.value>["configure"]>[0],
  done?: string,
) {
  void attempt(async () => {
    await agentHandle.value!.configure(patch);
    await refreshDetail();
    if (done) notify(done);
  });
}

function changeTurnLimit(event: Event) {
  const input = event.target as HTMLInputElement;
  if (!input.validity.valid) {
    input.reportValidity();
    return;
  }
  configure(
    { maxTurns: input.value === "" ? null : input.valueAsNumber },
    "Tool-round limit updated.",
  );
}

function renameSession() {
  const handle = sessionHandle.value;
  if (!handle) return;
  ui.dialog = {
    kind: "prompt",
    title: "Rename session",
    label: "Session name",
    value: sessionSummary.value?.name ?? "",
    submit: "Save name",
    run: (name) => handle.rename(name),
  };
}

// ------------------------------------------------------------ App State (device-wide document)

const shared = deviceFeed.sharedState;
const stateDraft = ref("");
const stateBaseline = ref("");
const stateDraftRevision = ref(0);
const stateSaving = ref(false);
const stateError = ref("");
const stateDirty = computed(() => stateDraft.value !== stateBaseline.value);
const stateConflict = computed(
  () => stateDirty.value && shared.value?.revision !== stateDraftRevision.value,
);
function resetStateDraft() {
  stateDraft.value = json(shared.value?.value ?? {});
  stateBaseline.value = stateDraft.value;
  stateDraftRevision.value = shared.value?.revision ?? 0;
  stateError.value = "";
}
watch(shared, () => !stateDirty.value && resetStateDraft(), { immediate: true });

async function editState(change: StateChange) {
  if (stateSaving.value || !agentHandle.value) return;
  stateSaving.value = true;
  stateError.value = "";
  try {
    await agentHandle.value.updateState(change);
  } catch (e) {
    stateError.value = message(e);
  } finally {
    stateSaving.value = false;
  }
}
async function saveStateJson() {
  if (stateSaving.value || !agentHandle.value) return;
  stateError.value = "";
  stateSaving.value = true;
  try {
    const value = JSON.parse(stateDraft.value);
    if (!value || Array.isArray(value) || typeof value !== "object")
      throw Error("App State must be a JSON object.");
    const saved = await agentHandle.value.updateState<{ value: unknown; revision: number }>({
      operation: "update",
      path: "",
      value,
      expectedRevision: stateDraftRevision.value,
    });
    stateDraft.value = json(saved.value);
    stateBaseline.value = stateDraft.value;
    stateDraftRevision.value = saved.revision;
    notify("Shared App State saved.");
  } catch (e) {
    stateError.value = message(e);
  } finally {
    stateSaving.value = false;
  }
}

const readOnly = computed(() => detail.value?.config.readOnly === true);
const offeredTools = computed(() => detail.value?.tools.filter((t) => t.offered).length ?? 0);
</script>

<template>
  <aside class="inspector" :class="{ collapsed: !inspectorExpanded, overlay: ui.inspectorOverlay }">
    <div v-if="!inspectorExpanded" class="panel-rail" aria-label="Inspector (collapsed)">
      <FleetButton variant="icon" icon-only
        class="panel-toggle"
        aria-label="Expand inspector"
        :title="`Expand inspector (${panelKeys.inspector})`"
        @click="showInspector()"
      >
        <PanelLeftOpen :size="18" />
      </FleetButton>
      <FleetButton variant="secondary"
        v-for="t in tabs"
        :key="t.id"
        class="rail-tab"
        :class="{ active: ui.tab === t.id }"
        :aria-label="`Open ${t.label}`"
        :title="t.label"
        @click="showInspector(t.id)"
      >
        <component :is="t.icon" :size="20" /><span
          v-if="t.id === 'tasks' && tasks.length"
          class="count"
          >{{ tasks.length }}</span
        >
      </FleetButton>
    </div>
    <template v-else>
      <div
        class="inspector-tabs"
        role="tablist"
        aria-label="Session details"
        @keydown="navigateTabs"
      >
        <FleetButton variant="secondary"
          v-for="t in tabs"
          :id="`inspector-tab-${t.id}`"
          :key="t.id"
          role="tab"
          :aria-label="t.label"
          aria-controls="inspector-panel"
          :aria-selected="ui.tab === t.id"
          :tabindex="ui.tab === t.id ? 0 : -1"
          :class="{ active: ui.tab === t.id }"
          @click="ui.tab = t.id"
        >
          <component :is="t.icon" :size="18" /><span class="tab-label">{{ t.label }}</span>
          <span v-if="t.id === 'tasks' && tasks.length" class="count">{{ tasks.length }}</span>
        </FleetButton>
        <FleetButton variant="icon" icon-only
          class="panel-toggle"
          aria-label="Collapse inspector"
          :title="`Collapse inspector (${panelKeys.inspector})`"
          @click="hideInspector()"
        >
          <PanelLeftClose :size="18" />
        </FleetButton>
      </div>
      <div
        id="inspector-panel"
        class="inspector-body"
        :class="{ 'session-panel': ui.tab === 'session' }"
        role="tabpanel"
        :aria-labelledby="`inspector-tab-${ui.tab}`"
      >
        <template v-if="ui.tab === 'session'">
          <section class="session-heading">
            <h1>
              <template v-if="sessionSummary"
                ><span>{{ sessionSummary.name }}</span></template
              >
              <span v-else class="inline-wait" role="status">Loading session<TypingEllipsis /></span
              ><FleetButton variant="icon" icon-only
                class=""
                title="Rename session"
                aria-label="Rename session"
                @click="renameSession"
              >
                <Pencil :size="18" />
              </FleetButton>
            </h1>
            <FleetButton variant="secondary"
              class="path cwd-button"
              :title="sessionSummary?.cwd"
              aria-label="Show full working directory"
              @click="ui.dialog = { kind: 'path', path: sessionSummary?.cwd ?? '' }"
            >
              <FolderOpen :size="18" /><span class="cwd-trail" dir="rtl"
                ><bdi dir="ltr">{{ sessionSummary?.cwd }}</bdi></span
              >
            </FleetButton>
            <div class="session-status">
              <span class="status-pill" :class="{ working: busy }"
                ><i />{{ busy ? "Working" : "Idle" }}</span
              ><span v-if="background" class="background-pill">{{ background }} background</span
              ><span class="saved"><Server :size="18" />{{ device?.id }}</span>
            </div>
          </section>
          <section class="model-section">
            <div class="section-label">
              <span>AGENT</span>
            </div>
            <FleetButton variant="secondary" class="model-button" @click="ui.dialog = { kind: 'models' }">
              <img :src="icon(agentState.agent.model?.modelId)" alt="" />
              <div>
                <strong>{{
                  currentModel?.name ?? agentState.agent.model?.modelId ??
                  (agentState.ready ? "No model configured" : "Loading…")
                }}</strong
                ><small
                  >{{ currentModel?.tier ?? "" }} /
                  {{ agentState.agent.model?.provider ?? "" }}</small
                >
              </div>
              <ChevronDown :size="18" />
            </FleetButton>
            <div class="thinking-row">
              <span>Thinking</span
              ><select
                aria-label="Thinking level"
                :value="agentState.agent.thinkingLevel ?? 'low'"
                @change="
                  configure(
                    { thinkingLevel: ($event.target as HTMLSelectElement).value as ThinkingLevel },
                    `Thinking ${($event.target as HTMLSelectElement).value}. Used on the next turn.`,
                  )
                "
              >
                <option v-for="level in THINKING_LEVELS" :key="level">{{ level }}</option>
              </select>
            </div>
            <label v-if="device?.info?.capabilities?.includes('max-turns')" class="thinking-row">
              <span>Tool-round limit</span>
              <input
                class="turn-limit-input"
                type="number"
                min="1"
                step="1"
                :max="Number.MAX_SAFE_INTEGER"
                placeholder="Unlimited"
                :value="detail?.config.maxTurns ?? ''"
                aria-label="Maximum tool rounds per run"
                title="Blank means unlimited. A run at its limit can be continued without adding a message."
                @change="changeTurnLimit"
              />
            </label>
            <ContextBar />
            <section class="stats-section" aria-labelledby="stats-title">
              <div class="section-label"><span id="stats-title">STATS</span></div>
              <div class="metrics">
                <div :title="`${usage.tokens.toLocaleString('en-US')} total tokens`">
                  <span>{{ number(usage.tokens) }}</span><small>total tokens</small>
                </div>
                <div><span>${{ usage.cost.toFixed(4) }}</span><small>agent cost</small></div>
                <div><span>{{ detail?.tools.length ?? 0 }}</span><small>tools</small></div>
              </div>
              <table class="usage-breakdown" aria-label="Agent token and cost breakdown">
                <thead>
                  <tr>
                    <th scope="col">Type</th>
                    <th scope="col">Tokens</th>
                    <th scope="col">Cost (USD)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in usageRows" :key="row.label">
                    <th scope="row">{{ row.label }}</th>
                    <td>{{ row.tokens.toLocaleString("en-US") }}</td>
                    <td>${{ row.cost.toFixed(4) }}</td>
                  </tr>
                </tbody>
              </table>
            </section>
            <AgentActivity />
          </section>
        </template>
        <template v-if="ui.tab === 'state'">
          <div class="panel-heading">
            <h2>App State</h2>
            <Braces :size="18" />
          </div>
          <p class="hint app-state-description">
            One shared JSON object for every agent, session and fork on {{ device?.id }}. You and
            your agents can read, create, update or delete values and fields. Changes appear live
            and persist across closed browsers, interrupted agents and backend restarts.
          </p>
          <div class="state-mode-tabs" role="tablist" aria-label="App State mode" @keydown="navigateTabs">
            <FleetButton variant="secondary"
              role="tab"
              class=""
              v-for="mode in ['Raw JSON', 'Visualizer', 'Editor']"
              :key="mode"
              :aria-selected="stateMode === mode"
              :tabindex="stateMode === mode ? 0 : -1"
              @click="stateMode = mode"
            >
              {{ mode }}
            </FleetButton>
          </div>
          <p v-if="stateDirty" class="hint">Unsaved draft</p>
          <div class="state-workspace" :data-mode="stateMode">
          <JsonView v-if="stateMode === 'Visualizer'" :text="stateDraft" />
          <HighlightedEditor
            v-if="stateMode === 'Raw JSON'"
            v-model="stateDraft"
            :disabled="stateSaving || !shared"
          />
          <div class="state-json-actions">
            <span v-if="stateConflict" class="hint"
              >State changed elsewhere. Load the latest JSON before saving.</span
            >
            <FleetButton variant="secondary"
              v-if="stateDirty"
              class=""
              :disabled="stateSaving"
              @click="resetStateDraft"
            >
              {{ stateConflict ? "Load latest" : "Reset" }}
            </FleetButton>
            <FleetButton variant="primary" size="sm"
              v-if="stateMode === 'Raw JSON'"
              class=""
              :disabled="!stateDirty || stateSaving || stateConflict"
              @click="saveStateJson"
            >
              {{ stateSaving ? "Saving…" : "Save JSON" }}
            </FleetButton>
          </div>
          <p v-if="stateError" class="message-error" role="alert">{{ stateError }}</p>
          <StateEditor
            v-if="stateMode === 'Editor'"
            :value="shared?.value ?? {}"
            :disabled="stateSaving || stateDirty || !shared"
            @change="editState"
          />
          </div>
        </template>
        <TasksPanel v-if="ui.tab === 'tasks'" />
        <ExtensionsPanel v-if="ui.tab === 'extensions'" />
        <component
          v-for="panel in visibleRuntimePanels"
          :key="`${panel.pack.id}@${panel.pack.version}:${panel.component.id}`"
          :is="panelTag(panel.pack.id, panel.component.id)"
          :device-id="device?.id"
          :session-id="sessionSummary?.id"
          :agent-id="selected?.agentId"
          :pack-id="panel.pack.id"
          :pack-version="panel.pack.version"
          @fleet-navigate-agent="navigatePackAgent"
        />
        <template v-if="ui.tab === 'tools'"
          ><div class="panel-heading">
            <h2>Tools</h2>
            <span class="tag">{{ offeredTools }} / {{ detail?.tools.length ?? 0 }}</span>
          </div>
          <p class="hint">
            Every tool this agent's extensions provide. Open one to see its definition.
          </p>
          <div class="hook-card">
            <div>
              <ShieldCheck :size="18" /><strong>Read only</strong
              ><FleetButton variant="secondary"
                class="switch"
                role="switch"
                :aria-checked="readOnly"
                aria-label="Read only"
                :class="{ on: readOnly }"
                @click="
                  configure(
                    { readOnly: !readOnly },
                    readOnly
                      ? 'Read only off. Every tool is back.'
                      : 'Read only on. Tools that write are disabled.',
                  )
                "
              >
                <span />
              </FleetButton>
            </div>
            <p>
              Offers this agent only tools that read. Tools that create, update or delete leave its
              next request, and the choice is stored with the agent.
            </p>
          </div>
          <details
            v-for="tool in detail?.tools"
            :key="tool.name"
            class="tool-row"
            :class="{ disabled: !tool.offered }"
          >
            <summary>
              <Wrench :size="18" /><strong>{{ tool.name }}</strong
              ><span v-if="!tool.offered" class="tag tool-disabled">disabled</span
              ><span class="tag">{{
                tool.replay === "safe" ? "replay safe" : "interrupt on crash"
              }}</span>
            </summary>
            <p>{{ tool.description }}</p>
            <pre
              v-if="tool.parameters"
              class="tool-signature"
              :aria-label="`${tool.name} TypeScript definition`"
            ><code><span v-for="(t, i) in signatures.get(tool.name)" :key="i" :class="`tk-${t.kind}`">{{ t.text }}</span></code></pre>
            <small>{{
              tool.replay === "safe"
                ? "An interrupted execution may run again after recovery."
                : "A crash records an interrupted result instead of rerunning this effect."
            }}</small>
          </details></template
        >
      </div>
    </template>
  </aside>
</template>

<style scoped>
/* issue-121: inline animated wait for the session heading. */
.inline-wait { display: inline-flex; align-items: center; gap: 8px; color: var(--muted); }
.inline-wait .typing { gap: 2.5px; padding-block: 6px; }
.state-mode-tabs { display: flex; gap: .5rem; padding: .35rem; margin-bottom: 1rem; border-bottom: 1px solid var(--border); }
.state-mode-tabs > * { flex: 1; border-radius: 0; min-height: 2.5rem; }
.state-mode-tabs [aria-selected="true"] { border-color: var(--accent); background: var(--bg-hover); }

.state-workspace { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 1rem; min-width: 0; overflow: auto; }
.state-mode-tabs { border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); gap: .25rem; }
.state-mode-tabs > * { border: 0; border-radius: 7px; color: var(--muted-foreground); }
.state-mode-tabs [aria-selected="true"] { background: var(--elevated); color: var(--accent); box-shadow: var(--shadow-1); }
.state-mode-tabs > *:focus-visible { outline: var(--focus-ring); outline-offset: var(--ring-offset); }
.state-json-actions { display: flex; align-items: center; justify-content: flex-end; gap: .5rem; padding-block: .75rem; flex-wrap: wrap; }
.state-workspace :deep(.state-field) { padding: .6rem .75rem; border-inline-start: 2px solid var(--border); margin-block: .3rem; }
.state-workspace :deep(.state-field-heading) { display: flex; align-items: center; gap: .6rem; font-weight: 600; }
.state-workspace :deep(.state-add) { display: flex; flex-wrap: wrap; gap: .5rem; padding-block: .75rem; }
.state-workspace :deep(textarea) { min-height: 18rem; line-height: 1.65; tab-size: 2; }
</style>
