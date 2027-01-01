<script setup lang="ts">
/**
 * About + Settings modal (#93). Replaces the former help-only dialog as a
 * new `ui.dialog` kind "settings"; the header "?"-slot button (now a
 * gear/about icon) and the `/help` slash command both open it. The old
 * help content survives as the "Getting started" section.
 *
 * Rendered inside the existing dialog system: .modal-backdrop, Escape and
 * Tab-trap handling live in App.vue; this component owns nothing but its
 * sections and actions.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import FleetButton from "../design/Button.vue";
import {
  CircleCheck,
  Download,
  Info,
  Palette,
  Bell,
  CircleHelp,
  ExternalLink,
  X,
} from "@lucide/vue";
import {
  COLOR_THEMES,
  getThemeMode,
  getColorTheme,
  setThemeMode,
  setColorTheme,
  onThemeChange,
  type ThemeMode,
  type ColorTheme,
} from "../design/theme";
import { appIconUrl } from "../design/appIcon";
import { appVersionInfo, fetchRuntimeVersion } from "../version";
import { installUi, autoSubscribeUi, notificationUi, pushUi, subscriptionModeUi, versionLabel } from "../pwa/settingsModel";
import {
  currentPushSubscriptionId,
  fetchPushInstallState,
  notificationPermission,
  pushFeature,
  pushSubscription,
  requestNotificationAccess,
  setPushAutoSubscribe,
  fetchRegisterToken,
  showLocalNotification,
  subscribeToPush,
  type NotificationPermission,
  type PushInstallState,
} from "../pwa/notifications";
import { hub } from "../client/hub";
import type { InstallController, InstallState } from "../pwa/install";
import {
  APP_REPO_URL,
  LEARNING_CALLOUT,
  LEARNING_STEPS,
  SETTINGS_SECTIONS,
  type SettingsSection,
} from "./settingsContent";

const props = defineProps<{
  /** The shared install controller already connected in App.vue (#89 item 4). */
  install: InstallController;
  installState: InstallState;
  installSteps: string[];
  installing: boolean;
  /** Initial active section ("help" when opened by the /help command). */
  initialSection?: string;
}>();
const emit = defineEmits<{ "request-install": []; close: [] }>();

const MODES: Array<{ id: ThemeMode; label: string }> = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];
const mode = ref<ThemeMode>(getThemeMode());
const color = ref<ColorTheme>(getColorTheme());
const detachTheme = onThemeChange((state) => {
  mode.value = state.mode;
  color.value = state.color;
});
function pickMode(next: ThemeMode) {
  setThemeMode(next);
}
function pickColor(next: ColorTheme) {
  setColorTheme(next);
}

// Dock layout (beta): toggled here, applied live by App.vue.
import { dockMode } from "../client/store";
function toggleDock() {
  dockMode.value = !dockMode.value;
}

const active = ref<SettingsSection>(
  isSection(props.initialSection) ? props.initialSection : "about",
);
function isSection(value: string | undefined): value is SettingsSection {
  return SETTINGS_SECTIONS.some((s) => s.id === value);
}
function show(id: SettingsSection) {
  active.value = id;
}

// #193: the About section shows the *deployed* Fleet version, fetched at
// runtime from /healthz, with the build-time identity as the offline fallback.
const runtimeVersion = ref<string | undefined>(undefined);
void fetchRuntimeVersion().then((version) => {
  if (version) runtimeVersion.value = version;
});
const version = computed(() => versionLabel(runtimeVersion.value ?? appVersionInfo().version, appVersionInfo().build));
const installStatus = computed(() => installUi(props.installState));
const standalone = computed(() => props.installState.installed);
function openRepo() {
  window.open(APP_REPO_URL, "_blank", "noopener");
}

const permission = ref<NotificationPermission>(notificationPermission());
const notice = ref("");
const testing = ref(false);
const pushAvailable = ref(false);
const pushActive = ref(false);
const pushBusy = ref(false);
const push = computed(() => pushUi(permission.value, pushAvailable.value, pushActive.value));
const notification = computed(() => notificationUi(permission.value, push.value));

// Per-install push mode + global auto-subscribe toggle (#99), loaded lazily
// when a subscription exists. Failures leave the section's current copy alone.
const installState = ref<PushInstallState>();
const modeSummary = computed(() =>
  installState.value
    ? subscriptionModeUi(installState.value.mode, installState.value.threads.length).label
    : undefined,
);
const autoSub = computed(() =>
  installState.value ? autoSubscribeUi(installState.value.autoSubscribe) : undefined,
);
async function refreshInstallState() {
  try {
    const id = await currentPushSubscriptionId();
    if (!id) return void (installState.value = undefined);
    const management = await hub.management();
    const credential =
      management.enabled && management.operatorKey ? management.operatorKey : "";
    installState.value =
      (await fetchPushInstallState(id, credential)) ??
      (await fetchPushInstallState(id, await fetchRegisterToken()));
  } catch {
    installState.value = undefined;
  }
}
async function toggleAutoSubscribe() {
  if (!installState.value || autoBusy.value) return;
  autoBusy.value = true;
  try {
    const id = await currentPushSubscriptionId();
    if (!id) return;
    const management = await hub.management();
    const credential =
      management.enabled && management.operatorKey ? management.operatorKey : "";
    const next =
      (await setPushAutoSubscribe(id, !installState.value.autoSubscribe, credential)) ??
      (await setPushAutoSubscribe(
        id,
        !installState.value.autoSubscribe,
        await fetchRegisterToken(),
      ));
    if (next) installState.value = next;
  } finally {
    autoBusy.value = false;
  }
}
const autoBusy = ref(false);
async function refreshPush() {
  const feature = await pushFeature();
  pushAvailable.value = feature.available;
  if (!feature.available) {
    pushActive.value = false;
    return;
  }
  pushActive.value = (await pushSubscription()) !== undefined;
}
async function enable() {
  if (testing.value) return;
  testing.value = true;
  try {
    permission.value = await requestNotificationAccess();
    notice.value =
      permission.value === "granted"
        ? "Notifications enabled."
        : permission.value === "no-worker"
          ? "Permission granted, but the service worker is not active yet. Reload the page."
          : "Permission request dismissed. Notifications stay off.";
    if (permission.value === "granted") {
      await refreshPush();
      await subscribe();
    }
  } finally {
    testing.value = false;
  }
}
/** Registers (or re-syncs) this browser install with the hub's push source (#95). */
async function subscribe() {
  if (pushBusy.value) return;
  pushBusy.value = true;
  try {
    const management = await hub.management();
    // #97: with no operator key (remote browser), subscribeToPush falls back
    // to the scoped push-registration token, so the remote path just works.
    const state = await subscribeToPush(
      management.enabled ? (management.operatorKey ?? "") : "",
    );
    await refreshPush();
    notice.value =
      state === "subscribed"
        ? "Push subscribed. You will be notified when work finishes in the background."
        : state === "failed"
          ? "The push subscription could not be registered with the hub."
          : state === "no-feature"
            ? "This hub has no Web Push source yet."
            : "Push could not be enabled.";
  } catch {
    notice.value = "The push subscription could not be registered with the hub.";
  } finally {
    pushBusy.value = false;
  }
}
async function test() {
  if (!notification.value.canTest || testing.value) return;
  testing.value = true;
  try {
    const sent = await showLocalNotification("Fleet", "Local test notification. Routing works.");
    notice.value = sent ? "Test notification sent." : "The test notification could not be shown.";
  } finally {
    testing.value = false;
  }
}

const navEl = ref<HTMLElement>();
function onKeydown(e: KeyboardEvent) {
  // Left/Right move between sections; Escape/close and the Tab trap stay in App.vue.
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  const index = SETTINGS_SECTIONS.findIndex((s) => s.id === active.value);
  const delta = e.key === "ArrowRight" ? 1 : -1;
  const next =
    SETTINGS_SECTIONS[(index + delta + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length];
  show(next.id);
  e.preventDefault();
  navEl.value?.querySelector<HTMLElement>(`[data-section-id="${next.id}"]`)?.focus();
}
onMounted(() => {
  document.addEventListener("keydown", onKeydown);
  void refreshPush();
  void refreshInstallState();
});
onBeforeUnmount(() => document.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <section
      class="modal settings-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <header>
        <div>
          <span class="eyebrow">FLEET SETTINGS</span>
          <h2 id="settings-title">About &amp; settings</h2>
        </div>
        <FleetButton variant="icon" icon-only aria-label="Close settings" @click="emit('close')">
          <X :size="18" />
        </FleetButton>
      </header>

      <div class="settings-body">
        <nav ref="navEl" class="settings-nav" role="tablist" aria-label="Settings sections">
          <FleetButton
            v-for="section in SETTINGS_SECTIONS"
            :key="section.id"
            variant="secondary"
            role="tab"
            :data-section-id="section.id"
            class="settings-nav-item"
            :aria-selected="active === section.id"
            :tabindex="active === section.id ? 0 : -1"
            @click="show(section.id)"
          >
            <strong>{{ section.label }}</strong>
            <small>{{ section.hint }}</small>
          </FleetButton>
        </nav>

        <div class="settings-panel" role="tabpanel" :aria-label="active">
          <!-- About -->
          <section v-if="active === 'about'" class="settings-section about-section">
            <img class="settings-logo" :src="appIconUrl" alt="Fleet network of agents" />
            <div>
              <h3>MeAll Fleet</h3>
              <p class="settings-version">{{ version }}</p>
              <p class="settings-identity">
                A network of durable agents that run on your devices. This page is only a window
                into them.
              </p>
              <p class="settings-identity">
                <FleetButton variant="secondary" class="settings-repo" @click="openRepo">
                  <ExternalLink :size="14" />View on GitHub
                </FleetButton>
              </p>
              <p class="settings-identity" data-test="pwa-standalone">
                <CircleCheck :size="15" />
                {{ standalone ? "Running as an installed app." : "Running in a browser tab." }}
              </p>
            </div>
          </section>

          <!-- Appearance -->
          <section v-else-if="active === 'appearance'" class="settings-section">
            <h3><Palette :size="16" />Appearance</h3>
            <div class="settings-row" role="radiogroup" aria-label="Mode">
              <span class="settings-row-label">Mode</span>
              <div class="settings-options">
                <FleetButton
                  v-for="m in MODES"
                  :key="m.id"
                  variant="secondary"
                  role="radio"
                  :aria-checked="mode === m.id"
                  :class="{ active: mode === m.id }"
                  @click="pickMode(m.id)"
                  >{{ m.label }}</FleetButton
                >
              </div>
            </div>
            <div class="settings-row" role="radiogroup" aria-label="Color theme">
              <span class="settings-row-label">Color theme</span>
              <div class="settings-options">
                <FleetButton
                  v-for="c in COLOR_THEMES"
                  :key="c"
                  variant="secondary"
                  role="radio"
                  :aria-checked="color === c"
                  :class="{ active: color === c }"
                  @click="pickColor(c)"
                  >{{ c }}</FleetButton
                >
              </div>
            </div>
            <div class="settings-row" role="switch" :aria-checked="dockMode">
              <span class="settings-row-label">Dock layout (beta)</span>
              <FleetButton
                variant="secondary"
                role="switch"
                :aria-checked="dockMode"
                :class="{ active: dockMode }"
                data-test="dock-mode-toggle"
                @click="toggleDock()"
                >{{ dockMode ? "On" : "Off" }}</FleetButton
              >
            </div>
            <p class="settings-note">
              Changes apply immediately and persist on this device. The header theme picker shows
              the same choices.
            </p>
          </section>

          <!-- PWA install -->
          <section v-else-if="active === 'pwa'" class="settings-section">
            <h3><Download :size="16" />Install as an app</h3>
            <p class="settings-status" data-test="install-status">{{ installStatus.status }}</p>
            <div v-if="installStatus.showInstall" class="settings-row">
              <FleetButton
                variant="primary"
                :disabled="installing"
                @click="emit('request-install')"
              >
                <strong>Install</strong>
              </FleetButton>
            </div>
            <div v-if="installStatus.showManualSteps" class="settings-manual">
              <strong>Manual installation</strong>
              <ol>
                <li v-for="step in installSteps" :key="step">{{ step }}</li>
              </ol>
            </div>
            <p v-if="installStatus.installed" class="settings-note">
              Fleet is installed on this device.
            </p>
          </section>

          <!-- Notifications -->
          <section v-else-if="active === 'notifications'" class="settings-section">
            <h3><Bell :size="16" />Notifications</h3>
            <p>
              <span
                class="settings-badge"
                :data-tone="notification.tone"
                data-test="permission-badge"
                >{{ notification.badge }}</span
              >
            </p>
            <p class="settings-status" data-test="permission-description">
              {{ notification.description }}
            </p>
            <p class="settings-status" data-test="push-status">{{ push.badge }}</p>
            <div class="settings-actions">
              <FleetButton
                v-if="notification.canEnable"
                variant="primary"
                data-test="enable-notifications"
                @click="enable"
                >Enable notifications</FleetButton
              >
              <FleetButton
                v-if="push.available && permission === 'granted' && !pushActive"
                variant="secondary"
                data-test="subscribe-push"
                :disabled="pushBusy"
                @click="subscribe"
                >Subscribe to push</FleetButton
              >
              <FleetButton
                variant="secondary"
                data-test="test-notification"
                :disabled="!notification.canTest || testing"
                @click="test"
                >Send test notification</FleetButton
              >
            </div>
            <p class="settings-note">{{ push.description }}</p>
            <template v-if="installState">
              <p class="settings-status" data-test="push-mode-summary">
                Notification scope: {{ modeSummary }}
              </p>
              <label class="settings-row" data-test="auto-subscribe-toggle">
                <input
                  type="checkbox"
                  :checked="installState.autoSubscribe"
                  :disabled="autoBusy"
                  @change="toggleAutoSubscribe"
                />
                <span>{{ autoSub?.label }}<br /><small>{{ autoSub?.description }}</small></span>
              </label>
            </template>
            <p v-if="notice" class="settings-note" role="status" data-test="notification-notice">
              {{ notice }}
            </p>
          </section>

          <!-- Getting started (preserved help content) -->
          <section v-else class="settings-section help-section">
            <h3><CircleHelp :size="16" />Getting started</h3>
            <p class="settings-status">What makes this durable?</p>
            <ol class="learning-list">
              <li v-for="step in LEARNING_STEPS" :key="step.n">
                <span>{{ step.n }}</span>
                <div>
                  <strong>{{ step.title }}</strong>
                  <p>{{ step.body }}</p>
                </div>
              </li>
            </ol>
            <div class="callout"><Info :size="18" /><span>{{ LEARNING_CALLOUT }}</span></div>
          </section>
        </div>
      </div>
      <footer>
        <FleetButton variant="secondary" data-test="settings-done" @click="emit('close')"
          >Done</FleetButton
        >
      </footer>
    </section>
  </div>
</template>

<style>
/* Scoped to .modal.settings-modal so the later global .modal width rules in
   style.css cannot shrink this frame; the base .modal overflow:auto is
   overridden so only the section panel scrolls, never the whole modal. */
.modal.settings-modal {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* Fixed frame: sections switch without the modal resizing. The panel
     scrolls only when a section outgrows the body; `stable` reserves the
     scrollbar gutter so nothing shifts when it appears. */
  height: min(720px, calc(100dvh - 48px));
  width: min(880px, calc(100vw - 32px));
  padding: 32px;
}
.modal.settings-modal .settings-body {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 24px;
  overflow: hidden;
  flex: 1;
  min-height: 0;
}
.settings-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow: hidden auto;
  min-height: 0;
  min-width: 0;
}
.settings-nav-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  text-align: left;
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-md, 10px);
  padding: 10px 12px;
  cursor: pointer;
  color: inherit;
  font: inherit;
}
.settings-nav-item:hover {
  /* Neutral low-alpha wash derived from the theme's muted color — subtle in
     both modes; the old solid --neutral-fill gray drowned the subtitle. */
  background: color-mix(in srgb, var(--muted-foreground) 10%, transparent);
}
.settings-nav-item[aria-selected="true"] {
  background: color-mix(in srgb, var(--muted-foreground) 15%, transparent);
  border-color: var(--line);
}
.settings-nav-item strong {
  font-size: 14px;
}
/* The hints are long; let them wrap instead of clipping or overflowing. */
.settings-nav-item {
  white-space: normal;
  min-width: 0;
  width: 100%;
}
.settings-nav-item small {
  color: var(--muted-foreground, color-mix(in srgb, currentColor 60%, transparent));
  font-size: 12px;
  white-space: normal;
}
.settings-panel {
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  min-height: 0;
  min-width: 0;
  padding-right: 4px;
  padding-left: 4px;
  flex: 1;
}
.settings-section h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  margin: 0 0 12px;
}
.about-section {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}
.settings-logo {
  width: 56px;
  height: 56px;
  flex-shrink: 0;
}
.settings-version {
  color: var(--muted-foreground, color-mix(in srgb, currentColor 60%, transparent));
  font-size: 13px;
  margin: 2px 0 10px;
}
.settings-identity {
  margin: 6px 0;
  font-size: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.settings-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 16px;
}
.settings-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 16px;
}
.settings-row-label {
  font-size: 13px;
  color: var(--muted-foreground, color-mix(in srgb, currentColor 60%, transparent));
}
.settings-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
/* Selected radio pills — same accent treatment as the header theme picker. */
.settings-options button[aria-checked="true"] {
  background: rgb(var(--accent-rgb) / 0.14);
  color: var(--accent);
  font-weight: 650;
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
}
.settings-note,
.settings-status {
  font-size: 13px;
  color: var(--muted-foreground, color-mix(in srgb, currentColor 60%, transparent));
  margin: 8px 0;
}
.settings-manual ol {
  margin: 6px 0 0 20px;
  padding: 0;
  font-size: 14px;
}
.settings-badge {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  border: 1px solid var(--line);
  background: var(--neutral-fill);
}
.settings-badge[data-tone="positive"] {
  color: var(--positive-foreground, var(--foreground));
  border-color: color-mix(in srgb, var(--foreground) 35%, transparent);
}
.settings-badge[data-tone="negative"] {
  color: var(--danger-foreground, var(--foreground));
  border-color: color-mix(in srgb, var(--foreground) 45%, transparent);
}
@media (max-width: 720px) {
  /* Match the scoped desktop selectors so these actually win the cascade. */
  .modal.settings-modal {
    height: calc(100dvh - 24px);
    width: calc(100vw - 16px);
    padding: 20px 16px;
  }
  .modal.settings-modal .settings-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 12px;
  }
  /* Horizontal compact pill row: swipeable, no wrap, no jumbo buttons. */
  .modal.settings-modal .settings-nav {
    flex-direction: row;
    flex-wrap: nowrap;
    gap: 6px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    padding-bottom: 2px;
  }
  .modal.settings-modal .settings-nav-item {
    flex: 0 0 auto;
    width: auto;
    max-width: 160px;
    padding: 7px 12px;
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
  }
  .modal.settings-modal .settings-nav-item strong {
    font-size: 13px;
  }
  .modal.settings-modal .settings-nav-item small {
    display: none;
  }
  .modal.settings-modal .settings-panel {
    padding: 0 2px;
  }
  .modal.settings-modal .settings-section {
    font-size: 14px;
  }
}
</style>
