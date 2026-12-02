<script setup lang="ts">
import FleetButton from "./design/Button.vue";
import { computed, onBeforeUnmount, onMounted, ref, watch, nextTick } from "vue";
import {
  Check,
  CircleHelp,
  Info,
  PanelLeft,
  Menu,
  PanelRight,
  Plus,
  X,
  Database,
  GitFork,
  Activity,
  Wrench,
  Palette,
} from "@lucide/vue";
import {
  initTheme,
  setThemeMode,
  setColorTheme,
  getThemeMode,
  getColorTheme,
  type ThemeMode,
  type ColorTheme,
} from "./design/theme";
import NetworkSidebar from "./components/NetworkSidebar.vue";
import AgentView from "./components/AgentView.vue";
import Inspector from "./components/Inspector.vue";
import OfflinePanel from "./components/OfflinePanel.vue";
import DeviceOverview from "./components/DeviceOverview.vue";
import NewSessionDialog from "./components/NewSessionDialog.vue";
import PromptDialog from "./components/PromptDialog.vue";
import ModelPicker from "./components/ModelPicker.vue";
import {
  attempt,
  boot,
  busy,
  preset,
  device,
  interrupt,
  network,
  notify,
  online,
  select,
  selected,
  overviewDeviceId,
  sessionHandle,
  stream,
  streamState,
  treeWidth,
  inspectorWidth,
  narrow,
  ui,
  layout,
  showInspector,
  hideInspector,
  panelHotkey,
  toggleTree,
  toggleInspector,
} from "./client/store";
import { appIconUrl, ensureIconReactivity } from "./design/appIcon";
import { createInstallController, manualInstallSteps, type InstallState } from "./pwa/install";
import { clearShareQuery, parseShareQuery, readSharedDraft, SHARE_ERRORS } from "./pwa/share";
import { ScreenWakeLock } from "./client/wake-lock";

initTheme();
const themeMode = ref<ThemeMode>(getThemeMode());
const themeColor = ref<ColorTheme>(getColorTheme());
// #70 item 1: per-theme app icon, reactive to the color theme.
ensureIconReactivity();
const brandIcon = appIconUrl;
const themeMenu = ref(false);
function pickThemeMode(next: ThemeMode) {
  setThemeMode(next);
  themeMode.value = getThemeMode();
}
function pickThemeColor(next: ColorTheme) {
  setColorTheme(next);
  themeColor.value = getColorTheme();
}
function dismissThemeMenu(e: PointerEvent) {
  if (!(e.target instanceof Element) || !e.target.closest(".theme-picker")) themeMenu.value = false;
}

const onlineCount = computed(
  () => network.devices.value.filter((d) => d.status === "online").length,
);
const creatingAgent = ref(false);
const creationMenu = ref(false);
const creationTrigger = ref<HTMLButtonElement>();
function closeCreationMenu() {
  creationMenu.value = false;
  creationTrigger.value?.focus();
}
function dismissCreationMenu(e: PointerEvent) {
  if (!(e.target instanceof Element) || !e.target.closest(".creation-menu-wrap")) creationMenu.value = false;
}

async function newAgent() {
  const handle = sessionHandle.value;
  const t = selected.value;
  if (!handle || !t || creatingAgent.value) return;
  creatingAgent.value = true;
  const created = await attempt(() => handle.createAgent({}));
  creatingAgent.value = false;
  if (created) {
    select({ ...t, agentId: created.id });
    notify("New agent. Same session, same shared App State.");
  }
}

function openNewSession() {
  ui.dialog = { kind: "new-session", deviceId: device.value?.id };
}

let overlayReturnFocus: HTMLElement | null = null;
watch(() => ui.drawer || ui.inspectorOverlay, async (open) => {
  if (open) {
    overlayReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    await nextTick();
    if (ui.dialog) return;
    const root = document.querySelector<HTMLElement>(ui.drawer ? ".network-sidebar" : ".inspector");
    Array.from(root?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex="0"]') ?? []).find(el => el.getClientRects().length && el.tabIndex >= 0)?.focus();
  } else {
    const trigger = overlayReturnFocus;
    overlayReturnFocus = null;
    await nextTick();
    // Session shortcuts are remounted when the inspector closes.
    const target = trigger?.isConnected ? trigger : document.getElementById(trigger?.id ?? "");
    target?.focus();
  }
});

watch(() => ui.dialog?.kind === "prompt", (open, _, onCleanup) => {
  if (!open) return;
  const trigger = document.activeElement;
  onCleanup(() => void nextTick(() => {
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
  }));
}, { flush: "sync" });

function keydown(e: KeyboardEvent) {
  if (e.defaultPrevented || document.querySelector("dialog:modal")) return;
  if (e.key === "Tab" && (ui.dialog || ui.drawer || ui.inspectorOverlay)) {
    const root = document.querySelector(ui.dialog ? ".modal-backdrop" : ui.drawer ? ".network-sidebar" : ".inspector");
    const items = Array.from(root?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex="0"]') ?? []).filter(el => el.getClientRects().length && el.tabIndex >= 0);
    const first = items[0], last = items[items.length - 1];
    if (first && (e.shiftKey ? document.activeElement === first : document.activeElement === last) || !root?.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  }
  const panel = ui.dialog ? undefined : panelHotkey(e);
  if (panel) {
    e.preventDefault();
    return panel === "tree" ? toggleTree() : toggleInspector();
  }
  if (e.key === "Escape" && creationMenu.value) { e.preventDefault(); closeCreationMenu(); return; }
  if (e.key !== "Escape") return;
  if (ui.dialog) {
    ui.dialog = undefined;
    return;
  }
  if (ui.drawer || ui.inspectorOverlay) {
    ui.drawer = false;
    hideInspector();
    e.preventDefault();
    return;
  }
  if (!e.repeat && !e.isComposing && busy.value) {
    e.preventDefault();
    void interrupt();
  }
  ui.drawer = false;
  ui.inspectorOverlay = false;
}

// Drag the tree's right edge; the width persists in the hub's ui_state.
function resize(e: PointerEvent) {
  const start = e.clientX;
  const width = treeWidth.value;
  const move = (m: PointerEvent) =>
    (treeWidth.value = Math.max(220, Math.min(560, width + m.clientX - start)));
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
function resizeInspector(e: PointerEvent) {
  const start = e.clientX;
  const width = inspectorWidth.value;
  const move = (m: PointerEvent) =>
    (inspectorWidth.value = Math.max(320, Math.min(560, width + start - m.clientX)));
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

// PWA install affordance (#89 item 4): available when beforeinstallprompt fires,
// with manual guidance otherwise. Lives inside the theme menu.
const install = createInstallController((state: InstallState) => (installState.value = state));
const installState = ref<InstallState>(install.state());
const installSteps = manualInstallSteps(navigator.userAgent);
const installing = ref(false);
async function requestInstall() {
  if (installing.value) return;
  installing.value = true;
  try {
    await install.prompt();
  } finally {
    installing.value = false;
  }
}

// Wake lock (#89 item 8): keep the screen awake only while the focused
// conversation is actively streaming; release as soon as it goes idle.
const wakeLock = new ScreenWakeLock();
watch(busy, (active) => (active ? wakeLock.start() : wakeLock.stop()), { immediate: false });

onMounted(() => {
  document.addEventListener("keydown", keydown);
  document.addEventListener("pointerdown", dismissCreationMenu);
  document.addEventListener("pointerdown", dismissThemeMenu);
  const detachInstall = install.connect(window);
  onBeforeUnmount(detachInstall);
  void boot();
  // Shared text (#89 item 5): drain the SW draft into the composer draft of
  // the currently selected session/agent, then clear the query parameter.
  void (async () => {
    const query = parseShareQuery(location.search);
    if (!query.id && !query.error) return;
    if (query.error) notify(SHARE_ERRORS[query.error]);
    if (query.id) {
      const worker = (await navigator.serviceWorker?.getRegistration())?.active ?? undefined;
      const draft = await readSharedDraft(worker, query.id);
      if (draft?.text) {
        preset(draft.text);
        notify("Shared text added to the composer.");
      } else notify("The share expired. Share it again.");
    }
    clearShareQuery(location, history);
  })();
});
onBeforeUnmount(() => {
  stream.stop();
  wakeLock.stop();
  document.removeEventListener("keydown", keydown);
  document.removeEventListener("pointerdown", dismissCreationMenu);
  document.removeEventListener("pointerdown", dismissThemeMenu);
});
</script>

<template>
  <div class="shell">
    <!-- Offline banner (#89 item 8): driven by the existing hub streamState. -->
    <div v-if="streamState === 'offline'" class="pwa-offline-banner" role="status">
      Offline — reconnecting to the hub. Runs continue on the device.
    </div>
    <header class="topbar">
      <div class="brand">
        <FleetButton variant="icon" icon-only
          class="tree-toggle"
          aria-label="Toggle network"
          :aria-expanded="ui.drawer"
          title="Network"
          @click="toggleTree()"
        >
          <PanelLeft class="desktop-panel-icon" :size="19" /><X v-if="ui.drawer" class="mobile-panel-icon" :size="19" /><Menu v-else class="mobile-panel-icon" :size="19" /></FleetButton>
        <img class="brandmark" :src="brandIcon" alt="Fleet network of agents" /><strong
          >MeAll Fleet</strong
        >
        <div class="creation-menu-wrap">
          <FleetButton variant="icon" icon-only ref="creationTrigger" class="creation-trigger" aria-controls="header-creation-actions" aria-label="Create new session or agent" :aria-expanded="creationMenu" @click="creationMenu = !creationMenu"><Plus :size="20" /></FleetButton>
          <div v-if="creationMenu" id="header-creation-actions" class="creation-menu" role="group" aria-label="Create">
            <FleetButton variant="secondary" @click="closeCreationMenu(); openNewSession()"><strong>New Session</strong><small>Start a separate conversation space.</small></FleetButton>
            <FleetButton variant="secondary" :disabled="!selected || !online || creatingAgent" @click="closeCreationMenu(); newAgent()"><strong>New Agent</strong><small>Create an agent in the selected session.</small></FleetButton>
          </div>
        </div>
      </div>
      <div class="top-actions">
        <div class="theme-picker">
          <FleetButton variant="icon" icon-only class="theme-trigger" aria-controls="theme-picker-menu" aria-label="Theme settings" :aria-expanded="themeMenu" title="Theme settings" @click="themeMenu = !themeMenu"><Palette :size="19" /></FleetButton>
          <div v-if="themeMenu" id="theme-picker-menu" class="theme-menu" role="group" aria-label="Theme">
            <div class="theme-group" role="radiogroup" aria-label="Appearance">
              <FleetButton variant="secondary" role="radio" :aria-checked="themeMode === 'system'" :class="{ active: themeMode === 'system' }" @click="pickThemeMode('system')">System</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeMode === 'light'" :class="{ active: themeMode === 'light' }" @click="pickThemeMode('light')">Light</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeMode === 'dark'" :class="{ active: themeMode === 'dark' }" @click="pickThemeMode('dark')">Dark</FleetButton>
            </div>
            <div class="theme-group" role="radiogroup" aria-label="Color theme">
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'green'" :class="{ active: themeColor === 'green' }" @click="pickThemeColor('green')">Fleet Green</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'amber'" :class="{ active: themeColor === 'amber' }" @click="pickThemeColor('amber')">Amber</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'violet'" :class="{ active: themeColor === 'violet' }" @click="pickThemeColor('violet')">Violet</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'blue'" @click="pickThemeColor('blue')">Blue</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'cyan'" @click="pickThemeColor('cyan')">Cyan</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'teal'" @click="pickThemeColor('teal')">Teal</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'rose'" @click="pickThemeColor('rose')">Rose</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'pink'" @click="pickThemeColor('pink')">Pink</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'orange'" @click="pickThemeColor('orange')">Orange</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'indigo'" @click="pickThemeColor('indigo')">Indigo</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'slate'" @click="pickThemeColor('slate')">Slate</FleetButton>
              <FleetButton variant="secondary" role="radio" :aria-checked="themeColor === 'red'" @click="pickThemeColor('red')">Red</FleetButton>
            </div>
            <!-- PWA install affordance (#89 item 4). -->
            <div v-if="installState.event" class="theme-group">
              <FleetButton variant="primary" :disabled="installing" @click="requestInstall"><strong>Install Fleet</strong><small>Run as an app in its own window.</small></FleetButton>
            </div>
            <div v-else-if="installState.manual && !installState.installed" class="theme-group install-manual">
              <strong>Install Fleet</strong>
              <ol><li v-for="step in installSteps" :key="step">{{ step }}</li></ol>
            </div>
          </div>
        </div>
        <FleetButton variant="icon" icon-only
          class=""
          title="How this works"
          aria-label="How this works"
          @click="ui.dialog = { kind: 'help' }"
        >
          <CircleHelp :size="19" />
        </FleetButton>
        <FleetButton variant="icon" icon-only
          class="inspector-toggle"
          aria-label="Toggle inspector"
          :aria-expanded="ui.inspectorOverlay"
          title="Inspector"
          :disabled="!selected || !online"
          @click="ui.inspectorOverlay ? hideInspector() : showInspector()"
        >
          <PanelRight class="desktop-panel-icon" :size="19" /><X v-if="ui.inspectorOverlay" class="mobile-panel-icon" :size="19" /><Wrench v-else class="mobile-panel-icon" :size="19" />
        </FleetButton>
      </div>
    </header>
    <div v-if="ui.error" class="error-banner" role="alert">
      <Info :size="18" /><span>{{ ui.error }}</span
      ><FleetButton variant="icon" icon-only class="" aria-label="Dismiss error" @click="ui.error = ''">×</FleetButton>
    </div>
    <main
      class="net-workspace"
      :style="{ '--tree-w': `${treeWidth}px`, '--inspector-w': `${inspectorWidth}px` }"
    >
      <NetworkSidebar />
      <div
        v-if="layout.tree"
        class="tree-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize network tree"
        @pointerdown.prevent="resize"
      />
      <div v-if="ui.drawer" class="tree-backdrop" @click="ui.drawer = false" />
      <DeviceOverview
        v-if="overviewDeviceId && device"
        :key="device.id"
        :device="device"
        @select-agent="select"
        @new-session="openNewSession"
      />
      <template v-else-if="selected && device && online">
        <AgentView :key="`${selected.deviceId}/${selected.sessionId}`" />
        <div v-if="ui.inspectorOverlay" class="inspector-backdrop" @click="hideInspector()" />
        <div
          v-if="layout.inspector && !narrow"
          class="inspector-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize tabs panel"
          @pointerdown.prevent="resizeInspector"
        />
        <Inspector />
      </template>
      <OfflinePanel v-else-if="selected && device" :device="device" />
      <section v-else class="welcome">
        <img class="welcome-symbol" :src="brandIcon" alt="Fleet network of agents" />
        <span class="eyebrow">MEALL FLEET NETWORK</span>
        <h1>Close the tab.<br />The work continues.</h1>
        <p>Agents run on your devices. This page is only a window into them.</p>
        <FleetButton variant="primary" class="" :disabled="!onlineCount" @click="openNewSession">
          <Plus :size="18" />{{
            network.devices.value.length ? "Create a session" : "Add a device to fleet-network.yaml"
          }}
        </FleetButton>
        <div class="welcome-features">
          <span><Database :size="18" />SQLite on each device</span
          ><span><GitFork :size="18" />Branch any agent</span
          ><span><Activity :size="18" />Watch from anywhere</span>
        </div>
      </section>
    </main>

    <NewSessionDialog
      v-if="ui.dialog?.kind === 'new-session'"
      :device-id="ui.dialog.deviceId"
      @close="ui.dialog = undefined"
    />
    <PromptDialog
      v-else-if="ui.dialog?.kind === 'prompt'"
      :dialog="ui.dialog"
      @close="ui.dialog = undefined"
    />
    <ModelPicker v-else-if="ui.dialog?.kind === 'models'" @close="ui.dialog = undefined" />
    <div
      v-else-if="ui.dialog?.kind === 'path'"
      class="modal-backdrop"
      @click.self="ui.dialog = undefined"
    >
      <section
        class="modal path-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="path-title"
      >
        <header>
          <h2 id="path-title">Working directory</h2>
          <FleetButton variant="icon" icon-only
            class=""
            aria-label="Close working directory"
            @click="ui.dialog = undefined"
          >
            <X :size="18" />
          </FleetButton>
        </header>
        <code class="full-directory">{{ ui.dialog.path }}</code>
        <footer><FleetButton variant="secondary" class="" @click="ui.dialog = undefined">Close</FleetButton></footer>
      </section>
    </div>
    <div
      v-else-if="ui.dialog?.kind === 'help'"
      class="modal-backdrop"
      @click.self="ui.dialog = undefined"
    >
      <section class="modal help-modal">
        <header>
          <div>
            <span class="eyebrow">LEARN BY DOING</span>
            <h2>What makes this durable?</h2>
          </div>
          <FleetButton variant="icon" icon-only class="" aria-label="Close help" @click="ui.dialog = undefined">
            <X :size="18" />
          </FleetButton>
        </header>
        <ol class="learning-list">
          <li>
            <span>01</span>
            <div>
              <strong>Pick a device, start a session</strong>
              <p>
                Every device in the tree runs the Fleet backend. A session gets its own SQLite
                database on that device, in the directory you choose.
              </p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <strong>Send work, then close the browser</strong>
              <p>
                The device owns the run. Reopening restores committed messages, state and live
                progress.
              </p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <strong>Change state and fork</strong>
              <p>
                Edit App State by hand or through the agent. Every session and fork on a device
                shares it.
              </p>
            </div>
          </li>
          <li>
            <span>04</span>
            <div>
              <strong>Interrupt deliberately</strong>
              <p>
                Interrupt stops foreground work and owned subagents. Background jobs continue. Stop
                all includes them.
              </p>
            </div>
          </li>
          <li>
            <span>05</span>
            <div>
              <strong>Explore the boundaries</strong>
              <p>
                Queue a follow-up, steer after tools, wait for approval, compact context, reset or
                inspect raw state.
              </p>
            </div>
          </li>
          <li>
            <span>06</span>
            <div>
              <strong>Restart a device</strong>
              <p>
                Its tree dims and shows the restart command. Checkpointed jobs recover on boot.
                Replay-safe tools may rerun. Other interrupted tools return an error.
              </p>
            </div>
          </li>
        </ol>
        <div class="callout">
          <Info :size="18" /><span
            >Durable does not mean exactly-once external effects. Checkpoints protect progress.
            Tools still need their own idempotency.</span
          >
        </div>
      </section>
    </div>
    <Transition name="toast"
      ><div v-if="ui.toast" class="toast" role="status">
        <Check :size="18" />{{ ui.toast }}
      </div></Transition
    >
  </div>
</template>
