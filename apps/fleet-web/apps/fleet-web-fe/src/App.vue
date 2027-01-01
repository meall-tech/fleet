<script setup lang="ts">
import FleetButton from "./design/Button.vue";
import { computed, onBeforeUnmount, onMounted, ref, watch, nextTick } from "vue";
import {
  Check,
  Settings,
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
import HubOperations from "./components/HubOperations.vue";
import SettingsModal from "./components/SettingsModal.vue";
import AgentView from "./components/AgentView.vue";
import MobileConversations from "./components/MobileConversations.vue";
import { mobileTabs } from "./client/mobile-tabs";
import DockLayout from "./components/DockLayout.vue";
import Inspector from "./components/Inspector.vue";
import OfflinePanel from "./components/OfflinePanel.vue";
import ConnectionLost from "./components/ConnectionLost.vue";
import BootOverlay from "./components/BootOverlay.vue";
import ConnectivityPopover from "./components/ConnectivityPopover.vue";
import DeviceOverview from "./components/DeviceOverview.vue";
import NewSessionDialog from "./components/NewSessionDialog.vue";
import PromptDialog from "./components/PromptDialog.vue";
import ModelPicker from "./components/ModelPicker.vue";
import ThreadPushDialog from "./components/ThreadPushDialog.vue";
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
  hubOffline,
  select,
  selected,
  overviewDeviceId,
  sessionHandle,
  stream,
  streamState,
  bootReady,
  dataFallbackAvailable,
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
  dockLayoutActive,
} from "./client/store";
import { appIconUrl, ensureIconReactivity } from "./design/appIcon";
import { createInstallController, manualInstallSteps, type InstallState } from "./pwa/install";
import { clearShareQuery, parseShareQuery, readSharedDraft, SHARE_ERRORS } from "./pwa/share";
import { offlineBannerText } from "./pwa/offline-banner";
import { ScreenWakeLock } from "./client/wake-lock";
import { listenPushOpen } from "./client/push-open";
import { listenPushResync } from "./pwa/notifications";

initTheme();
const themeMode = ref<ThemeMode>(getThemeMode());
const themeColor = ref<ColorTheme>(getColorTheme());
// #70 item 1: per-theme app icon, reactive to the color theme.
ensureIconReactivity();
const brandIcon = appIconUrl;
// Splash-style boot overlay: stays mounted through its own fade-out, then the
// component reports `exited` and the UI behind it is already live (issue 121).
const bootOverlayVisible = ref(true);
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
// issue-121: the offline banner distinguishes an installed PWA whose saved shell is
// showing (server unreachable from the installed app) from generic stream loss.
const installedPwa = ref(
  typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches,
);
const offlineBannerTextValue = computed(() => offlineBannerText(installedPwa.value));
// issue-121 review: when the hub dies, close the open network drawer so the
// sidebar cannot linger stuck on its loading state; it stays closed (and not
// openable — toggleTree is a no-op while offline) until connectivity returns.
watch(hubOffline, (offline) => {
  if (offline) {
    ui.drawer = false;
    ui.inspectorOverlay = false;
  }
});
// Pack panels navigate by event (they are mounted outside App's template).
function onDockNavigate(e: Event) {
  const t = (e as CustomEvent).detail;
  if (t?.deviceId) select({ deviceId: t.deviceId, sessionId: t.sessionId, agentId: t.agentId });
}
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
    // issue-121 review: with the hub unreachable the network sidebar is inactive
    // and cannot be opened — its hotkey is inert (its button is disabled and the
    // whole sidebar is replaced by the connection-lost state).
    if (panel === "tree" && hubOffline.value) return;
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

// Drag either desktop sidebar edge; widths persist through the existing ui-state watcher.
const networkWidthLimit = () => Math.max(220, window.innerWidth - 320);
function setNetworkWidth(width: number) {
  treeWidth.value = Math.max(220, Math.min(networkWidthLimit(), width));
}
let stopTreeResize: (() => void) | undefined;
onBeforeUnmount(() => stopTreeResize?.());
function resize(e: PointerEvent) {
  stopTreeResize?.();
  const handle = e.currentTarget as HTMLElement;
  const start = e.clientX;
  const width = handle.previousElementSibling?.getBoundingClientRect().width ?? treeWidth.value;
  handle.setPointerCapture(e.pointerId);
  let pendingWidth = width;
  let frame = 0;
  const flush = () => { frame = 0; setNetworkWidth(pendingWidth); };
  const move = (m: PointerEvent) => {
    pendingWidth = width + m.clientX - start;
    if (!frame) frame = requestAnimationFrame(flush);
  };
  const up = () => {
    if (frame) { cancelAnimationFrame(frame); flush(); }
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    window.removeEventListener("blur", up);
    if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
    stopTreeResize = undefined;
  };
  stopTreeResize = up;
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  window.addEventListener("blur", up);
}
function resizeNetworkKeyboard(e: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  const step = e.shiftKey ? 50 : 20;
  setNetworkWidth(e.key === "Home" ? 220 : e.key === "End" ? networkWidthLimit()
    : treeWidth.value + (e.key === "ArrowRight" ? step : -step));
}
function resizeInspector(e: PointerEvent) {
  const start = e.clientX;
  const width = inspectorWidth.value;
  // Issue 146: the inspector is freely resizable — no upper bound; flex
  // compression keeps the chat panel usable instead of a hard cap.
  const move = (m: PointerEvent) =>
    (inspectorWidth.value = Math.max(320, width + start - m.clientX));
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
  listenPushOpen();
  document.addEventListener("fleet-dock-navigate", onDockNavigate as EventListener);
  // #95: when the browser rotates the push subscription, re-register with the hub.
  listenPushResync();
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
  document.removeEventListener("fleet-dock-navigate", onDockNavigate as EventListener);
  document.removeEventListener("pointerdown", dismissCreationMenu);
  document.removeEventListener("pointerdown", dismissThemeMenu);
});
</script>

<template>
  <div class="shell">
    <!-- Offline banner (#89 item 8): driven by the existing hub streamState. When
         cached data can be shown, the connectivity popover carries the message instead. -->
    <div
      v-if="streamState === 'offline' && !dataFallbackAvailable"
      class="pwa-offline-banner"
      role="status"
    >
      {{ offlineBannerTextValue }}
    </div>
    <header class="topbar">
      <div class="brand">
        <FleetButton v-if="!dockLayoutActive" variant="icon" icon-only
          class="tree-toggle"
          aria-label="Toggle network"
          :aria-expanded="ui.drawer"
          title="Network"
          :disabled="hubOffline"
          @click="toggleTree()"
        >
          <PanelLeft class="desktop-panel-icon" :size="19" /><X v-if="ui.drawer" class="mobile-panel-icon" :size="19" /><Menu v-else class="mobile-panel-icon" :size="19" /></FleetButton>
        <img class="brandmark" :src="brandIcon" alt="Fleet network of agents" /><strong
          >MeAll Fleet</strong
        >
      </div>
      <div class="creation-menu-wrap">
        <FleetButton variant="icon" icon-only ref="creationTrigger" class="creation-trigger" aria-controls="header-creation-actions" aria-label="Create new session or agent" :aria-expanded="creationMenu" @click="creationMenu = !creationMenu"><Plus :size="20" /></FleetButton>
        <div v-if="creationMenu" id="header-creation-actions" class="creation-menu" role="group" aria-label="Create">
          <FleetButton variant="secondary" @click="closeCreationMenu(); openNewSession()"><strong>New Session</strong><small>Start a separate conversation space.</small></FleetButton>
          <FleetButton variant="secondary" :disabled="!selected || !online || creatingAgent" @click="closeCreationMenu(); newAgent()"><strong>New Agent</strong><small>Create an agent in the selected session.</small></FleetButton>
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
          </div>
        </div>
        <HubOperations />
        <FleetButton variant="icon" icon-only
          class=""
          title="About and settings"
          aria-label="About and settings"
          @click="ui.dialog = { kind: 'settings' }"
        >
          <Settings :size="19" />
        </FleetButton>
        <FleetButton variant="icon" icon-only
          v-if="!dockLayoutActive"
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
    <!-- issue-121 operator follow-up: floating overlay. The zero-height
         layer keeps the banner in its existing position (directly below the
         header) but removes it from flow, so content below never shifts when
         the banner appears or is dismissed. -->
    <div v-if="ui.error" class="error-banner-layer">
      <div class="error-banner" role="alert">
        <Info :size="18" /><span>{{ ui.error }}</span
        ><FleetButton variant="icon" icon-only class="" aria-label="Dismiss error" @click="ui.error = ''">×</FleetButton>
      </div>
    </div>
    <main
      class="net-workspace"
      :style="{ '--tree-w': `${treeWidth}px`, '--inspector-w': `${inspectorWidth}px` }"
    >
      <!-- issue-121 review: when the hub cannot be reached and nothing was ever
           loaded, the whole workspace is replaced by an explicit full-screen
           connection-lost state. Operator design round: when cached data CAN be
           shown, the workspace stays visible under the reconnect popover
           instead — the offline shell is only for "nothing cached to show". -->
      <ConnectivityPopover v-if="hubOffline && dataFallbackAvailable" />
      <ConnectionLost v-else-if="hubOffline" :installed="installedPwa" />
      <template v-else-if="!hubOffline || dataFallbackAvailable">
      <!-- Dock layout (beta): a locked network sidebar plus free-form panels. -->
      <div v-if="dockLayoutActive" class="dock-row">
        <NetworkSidebar class="dock-locked-sidebar" />
        <div v-if="layout.tree" class="tree-resizer" role="separator" tabindex="0"
          aria-orientation="vertical" aria-label="Resize network tree" :aria-valuenow="treeWidth" :aria-valuemin="220"
          @pointerdown.prevent="resize" @keydown="resizeNetworkKeyboard" />
        <DockLayout />
      </div>
      <template v-else>
      <NetworkSidebar />
      <div
        v-if="layout.tree"
        class="tree-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize network tree"
        tabindex="0" :aria-valuenow="treeWidth" :aria-valuemin="220"
        @keydown="resizeNetworkKeyboard"
        @pointerdown.prevent="resize"
      />
      <div v-if="ui.drawer" class="tree-backdrop" @click="ui.drawer = false" />
      <MobileConversations v-if="narrow && (selected || mobileTabs.length)" v-show="!overviewDeviceId" />
      <DeviceOverview
        v-if="overviewDeviceId && device"
        :key="device.id"
        :device="device"
        @select-agent="select"
        @new-session="openNewSession"
      />
      <template v-else-if="!narrow && selected && device && online">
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
      <OfflinePanel v-else-if="!narrow && selected && device" :device="device" />
      <section v-else-if="!narrow || !(selected || mobileTabs.length)" class="welcome">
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
      <template v-if="narrow && selected && !overviewDeviceId">
        <div v-if="ui.inspectorOverlay" class="inspector-backdrop" @click="hideInspector()" />
        <Inspector />
      </template>
      </template>
      </template>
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
    <ModelPicker v-else-if="ui.dialog?.kind === 'models' && !ui.dialog.owner" @close="ui.dialog = undefined" />
    <ThreadPushDialog
      v-else-if="ui.dialog?.kind === 'thread-push'"
      @close="ui.dialog = undefined"
    />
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
    <SettingsModal
      v-else-if="ui.dialog?.kind === 'settings'"
      :initial-section="ui.dialog.section"
      :install="install"
      :install-state="installState"
      :install-steps="installSteps"
      :installing="installing"
      @request-install="requestInstall"
      @close="ui.dialog = undefined"
    />
    <Transition name="toast"
      ><div v-if="ui.toast" class="toast" role="status">
        <Check :size="18" />{{ ui.toast }}
      </div></Transition
    >
    <!-- Issue 121 operator design round: the splash-style boot overlay covers
         the very first UI load — until fresh data arrived, cached data is being
         shown, or the offline shell takes over (nothing at all is available). -->
    <BootOverlay v-if="bootOverlayVisible" @exited="bootOverlayVisible = false" />
  </div>
</template>
