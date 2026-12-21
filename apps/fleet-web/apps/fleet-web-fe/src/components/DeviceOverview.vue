<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, onUnmounted, ref, watch } from "vue";
import {
  ArrowUpRight, CircleAlert, Copy, ExternalLink, Eye, EyeOff, HardDrive,
  Laptop, Pause, Play, Plus, Server, ShieldCheck, Wifi, WifiOff,
} from "@lucide/vue";
import type { NetworkDevice, SessionSummary } from "@sdk/api";
import { hub, message } from "../client/hub";
import { notify, overviewDeviceId, select } from "../client/store";

const props = defineProps<{ device: NetworkDevice }>();
const emit = defineEmits<{
  "select-agent": [selection: { deviceId: string; sessionId: string; agentId: number }];
  "new-session": [];
}>();

const desktopUrl = ref("");
const desktopPassword = ref("");
const passwordAvailable = ref<boolean>();
const revealed = ref(false);
const desktopBusy = ref(false);
const powerBusy = ref(false);
const refreshedStatus = ref<NetworkDevice["status"]>();
const error = ref("");
const deletionDialog = ref<HTMLDialogElement>();
const confirmation = ref("");
const deleting = ref(false);
const deletionError = ref("");
function openDeletion() {
  generation++;
  desktopBusy.value = false;
  clearPassword();
  confirmation.value = "";
  deletionError.value = "";
  deletionDialog.value?.showModal();
}
function closeDeletion() {
  if (!deleting.value) {
    deletionDialog.value?.close();
    if (!paused.value && !desktopUrl.value) void prefetchDesktop(props.device.id, generation);
  }
}
async function deleteDevice() {
  const id = props.device.id;
  if (confirmation.value !== id || deleting.value) return;
  deleting.value = true;
  deletionError.value = "";
  clearPassword();
  try {
    const result = await hub.deleteDocker(id, confirmation.value, await operatorKey());
    notify(result.warnings?.length ? `Deleted ${id}. ${result.warnings.join(" ")}` : `Deleted ${id} and its container data.`);
    if (overviewDeviceId.value === id) select(undefined);
  } catch (cause) {
    deletionError.value = message(cause);
  } finally {
    deleting.value = false;
  }
}
let generation = 0;
let disposed = false;
const isDocker = computed(() => props.device.kind === "docker");
const status = computed(() => refreshedStatus.value ?? props.device.status);
const statusLabel = computed(() => ({
  online: "Online", offline: "Offline", paused: "Paused", checking: "Checking",
  unauthorized: "Unauthorized", mismatch: "Identity mismatch", incompatible: "Incompatible",
}[status.value] ?? status.value));
const sessions = computed(() => props.device.tree?.sessions ?? []);
const models = computed(() => props.device.info?.models ?? []);
const online = computed(() => status.value === "online");
const paused = computed(() => status.value === "paused");

function clearPassword() {
  desktopPassword.value = "";
  passwordAvailable.value = undefined;
  revealed.value = false;
}
function current(id: string, request: number) {
  return !disposed && generation === request && props.device.id === id;
}
async function operatorKey(): Promise<string> {
  const management = await hub.management();
  if (!management.enabled) throw new Error("Device management is disabled on this hub.");
  if (!management.operatorKey) throw new Error("This hub did not provide a local operator key.");
  return management.operatorKey;
}
async function prefetchDesktop(id: string, request: number) {
  desktopBusy.value = true;
  try {
    const key = await operatorKey();
    if (!current(id, request)) return;
    const result = await hub.desktop(id, key, false);
    if (!current(id, request) || paused.value) return;
    desktopUrl.value = result.url ?? "";
    passwordAvailable.value = result.passwordAvailable;
  } catch (cause) {
    if (current(id, request)) error.value = `Desktop access unavailable: ${message(cause)}`;
  } finally {
    if (current(id, request)) desktopBusy.value = false;
  }
}
watch(() => props.device.id, (id) => {
  const request = ++generation;
  clearPassword();
  desktopUrl.value = "";
  passwordAvailable.value = undefined;
  refreshedStatus.value = undefined;
  error.value = "";
  if (props.device.kind === "docker") void prefetchDesktop(id, request);
}, { immediate: true });
watch(() => props.device.status, () => {
  if (refreshedStatus.value === "paused" && props.device.status !== "paused") return;
  if (refreshedStatus.value === "checking" && ["paused", "checking"].includes(props.device.status)) return;
  refreshedStatus.value = undefined;
  if (paused.value) {
    clearPassword();
    desktopUrl.value = "";
  } else if (isDocker.value && online.value && !desktopUrl.value) {
    void prefetchDesktop(props.device.id, generation);
  }
});
onUnmounted(() => {
  disposed = true;
  generation++;
  clearPassword();
});

async function revealPassword() {
  clearPassword();
  error.value = "";
  const id = props.device.id;
  const request = generation;
  desktopBusy.value = true;
  try {
    const key = await operatorKey();
    if (!current(id, request)) return;
    const result = await hub.desktop(id, key, true);
    if (!current(id, request) || paused.value) return;
    desktopUrl.value = result.url ?? desktopUrl.value;
    desktopPassword.value = result.password ?? "";
    passwordAvailable.value = result.passwordAvailable;
    revealed.value = Boolean(result.password);
    if (!result.password && result.passwordAvailable !== false)
      error.value = "The hub did not return a desktop password.";
  } catch (cause) {
    if (current(id, request)) error.value = `Could not reveal desktop password: ${message(cause)}`;
  } finally {
    if (current(id, request)) desktopBusy.value = false;
  }
}
async function copyPassword() {
  if (!desktopPassword.value) return;
  try {
    await navigator.clipboard.writeText(desktopPassword.value);
  } catch {
    error.value = "Clipboard access failed. Reveal the password and select it to copy.";
  }
}
function hidePassword() {
  clearPassword();
}
async function changePower(pause: boolean) {
  const id = props.device.id;
  const request = ++generation;
  clearPassword();
  desktopBusy.value = false;
  if (pause) desktopUrl.value = "";
  error.value = "";
  powerBusy.value = true;
  try {
    const key = await operatorKey();
    if (!current(id, request)) return;
    await hub.dockerPower(id, pause, key);
    if (!current(id, request)) return;
    refreshedStatus.value = pause ? (props.device.status === "paused" ? undefined : "paused") : "checking";
    if (!pause) {
      const device = await hub.check(id);
      if (!current(id, request)) return;
      refreshedStatus.value = device.status;
      if (device.error) error.value = device.error;
      // The desktop URL may have changed when the container restarted.
      await prefetchDesktop(id, request);
    }
  } catch (cause) {
    if (current(id, request)) error.value = `Could not ${pause ? "pause" : "resume"} Docker device: ${message(cause)}`;
  } finally {
    if (current(id, request)) powerBusy.value = false;
  }
}
function selectSession(session: SessionSummary, agentId: number) {
  emit("select-agent", { deviceId: props.device.id, sessionId: session.id, agentId });
}
function sessionAgentLabel(session: SessionSummary, agentId: number) {
  return session.agents.find((agent) => agent.id === agentId)?.name ?? `Agent ${agentId}`;
}
</script>

<template>
  <section class="device-overview" aria-label="Device overview">
    <header class="hero">
      <div class="hero-icon"><Server :size="24" /></div>
      <div class="hero-copy">
        <p class="eyebrow">DEVICE OVERVIEW <span>·</span> {{ device.kind }}</p>
        <h1>{{ device.name || device.id }}</h1>
        <p class="identity">{{ device.id }} <span>·</span> {{ device.info?.hostname || 'Hostname unavailable' }}</p>
      </div>
      <span class="status" :class="status">
        <i />{{ statusLabel }}
      </span>
    </header>

    <div v-if="device.error" class="alert" role="status">
      <CircleAlert :size="18" /><span>{{ device.error }}</span>
    </div>
    <div v-if="error" class="alert" role="alert">
      <CircleAlert :size="18" /><span>{{ error }}</span>
    </div>

    <section v-if="isDocker" class="card docker-card">
      <div class="docker-heading">
        <div class="card-heading"><Laptop :size="17" /><h2>Docker desktop</h2></div>
        <span class="muted">Sign in as <strong>root</strong></span>
      </div>
      <p class="docker-description">Open the device's desktop in a new tab, or manage its runtime from this hub.</p>
      <div class="docker-actions">
        <a v-if="desktopUrl" class="action-link" :href="desktopUrl" target="_blank" rel="noopener noreferrer"><ExternalLink :size="16" />Open desktop</a>
        <FleetButton variant="primary" v-else class="" type="button" disabled><ExternalLink :size="16" />{{ desktopBusy ? 'Loading desktop…' : 'Desktop unavailable' }}</FleetButton>
        <FleetButton variant="secondary" class="" type="button" :disabled="desktopBusy || paused || !desktopUrl || passwordAvailable === false" @click="revealed ? hidePassword() : revealPassword()">
          <EyeOff v-if="revealed" :size="16" /><Eye v-else :size="16" />{{ revealed ? 'Hide password' : 'Reveal password' }}
        </FleetButton>
        <FleetButton variant="secondary" v-if="revealed && desktopPassword" class="" type="button" @click="copyPassword"><Copy :size="16" />Copy password</FleetButton>
        <FleetButton variant="secondary" v-if="!paused" class="power-button" type="button" :disabled="powerBusy || !online" @click="changePower(true)"><Pause :size="16" />{{ powerBusy ? 'Pausing…' : 'Pause' }}</FleetButton>
        <FleetButton variant="secondary" v-else class="power-button" type="button" :disabled="powerBusy" @click="changePower(false)"><Play :size="16" />{{ powerBusy ? 'Resuming…' : 'Resume' }}</FleetButton>
      </div>
      <p v-if="revealed && desktopPassword" class="password"><span>Password</span><code>{{ desktopPassword }}</code></p>
      <p v-else-if="passwordAvailable === false" class="muted password-note">No desktop password is available for this device.</p>
      <p v-if="!online && !paused" class="muted power-note"><WifiOff :size="15" /> Docker power controls may be unavailable while the device is offline.</p>
      <p v-if="paused" class="muted power-note">The container is paused. Resume it to reload desktop access.</p>
      <p v-if="desktopBusy && !desktopUrl" class="muted power-note">Checking desktop access…</p>
      <details class="terminal-guide">
        <summary>Use Fleet from the desktop terminal</summary>
        <p class="muted">These commands run inside this container, not on the hub machine.</p>
        <pre><code>cd /opt/meall-fleet
./fleet core providers local
./fleet core login local codex
./fleet core status local</code></pre>
        <p class="muted">Core: <code>/opt/meall-fleet/apps/fleet-backend</code> · Persistent data: <code>/var/lib/meall-fleet</code> · Workspace: <code>/workspace</code></p>
      </details>
      <div class="delete-zone">
        <div><strong>Delete this device</strong><p class="muted">Permanently remove this container, its workspaces, conversations, credentials and desktop data.</p></div>
        <FleetButton variant="secondary" class="delete-button" type="button" :disabled="powerBusy" @click="openDeletion">Delete device permanently…</FleetButton>
      </div>
      <Teleport to="body">
        <dialog ref="deletionDialog" class="device-delete-dialog" aria-labelledby="delete-device-title" @cancel.prevent="closeDeletion">
          <form @submit.prevent="deleteDevice">
            <h2 id="delete-device-title">Delete {{ device.id }} permanently?</h2>
            <p>This stops the container and deletes all five persistent volumes, including workspaces, provider credentials, sessions, desktop settings and root files. Its stored desktop password and Fleet connection are removed too.</p>
            <p><strong>This cannot be undone. Detach is different: it keeps the device and its data.</strong></p>
            <label>Type the device ID to confirm
              <input v-model="confirmation" :disabled="deleting" autocomplete="off" spellcheck="false" :placeholder="device.id" autofocus />
            </label>
            <p v-if="deletionError" class="delete-error" role="alert">{{ deletionError }}</p>
            <p v-if="deleting" role="status">Stopping the container and deleting its data. Keep this window open.</p>
            <footer><FleetButton variant="secondary" type="button" class="" :disabled="deleting" @click="closeDeletion">Cancel</FleetButton><FleetButton variant="secondary" type="submit" class="delete-button" :disabled="deleting || confirmation !== device.id">{{ deleting ? 'Deleting…' : 'Delete permanently' }}</FleetButton></footer>
          </form>
        </dialog>
      </Teleport>
    </section>
    <section class="overview-grid" aria-label="Device details">
      <article class="card endpoint-card">
        <div class="card-heading"><Wifi :size="17" /><h2>Connection</h2></div>
        <dl class="details">
          <div><dt>Endpoint</dt><dd class="mono break">{{ device.url }}</dd></div>
          <div><dt>Source</dt><dd>{{ device.source === 'config' ? 'Configuration' : 'Added in hub' }}</dd></div>
          <div><dt>Last seen</dt><dd>{{ device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : 'Not yet seen' }}</dd></div>
          <div><dt>Identity</dt><dd class="mono break">{{ device.info?.uid || device.tree?.uid || 'Unavailable until connected' }}</dd></div>
        </dl>
      </article>
      <article class="card">
        <div class="card-heading"><Laptop :size="17" /><h2>Core</h2></div>
        <dl class="details">
          <div><dt>Platform</dt><dd>{{ device.info?.platform || 'Unavailable' }}</dd></div>
          <div><dt>Fleet API</dt><dd>{{ device.info ? `v${device.info.apiVersion}` : 'Unavailable' }}</dd></div>
          <div><dt>Fleet</dt><dd>{{ device.info?.fleetVersion || 'Unavailable' }}</dd></div>
          <div><dt>Durable</dt><dd>{{ device.info?.durableVersion || 'Unavailable' }}</dd></div>
          <div v-if="device.info?.packSdkVersion"><dt>Pack SDK</dt><dd>v{{ device.info.packSdkVersion }}</dd></div>
        </dl>
      </article>
      <article class="card">
        <div class="card-heading"><HardDrive :size="17" /><h2>Runtime & storage</h2></div>
        <dl class="details">
          <div><dt>Data directory</dt><dd class="mono break">{{ device.info?.storage.dataDir || 'Unavailable' }}</dd></div>
          <div><dt>Catalog</dt><dd class="mono break">{{ device.info?.storage.catalogPath || 'Unavailable' }}</dd></div>
          <div><dt>App state</dt><dd class="mono break">{{ device.info?.storage.appStatePath || 'Unavailable' }}</dd></div>
          <div><dt>Code directory</dt><dd class="mono break">{{ device.info?.codeDir || 'Unavailable' }}</dd></div>
          <div><dt>Session start directories</dt><dd class="path-list"><span v-for="dir in device.info?.startDirs ?? []" :key="dir" class="mono break">{{ dir }}</span><span v-if="!device.info?.startDirs.length">Unavailable</span></dd></div>
        </dl>
      </article>
      <article class="card stats-card">
        <div class="card-heading"><ShieldCheck :size="17" /><h2>Capabilities & inventory</h2></div>
        <div class="stats">
          <div><strong>{{ sessions.length }}</strong><span>Sessions</span></div>
          <div><strong>{{ sessions.reduce((total, session) => total + session.agents.length, 0) }}</strong><span>Agents</span></div>
          <div><strong>{{ models.length }}</strong><span>Models</span></div>
        </div>
        <p class="subheading">Models</p>
        <div v-if="models.length" class="model-list">
          <span v-for="model in models" :key="`${model.provider}/${model.id}`" class="chip" :title="`${model.provider}/${model.id}`">{{ model.name || model.id }}</span>
        </div>
        <p v-else class="muted">Model inventory unavailable.</p>
        <p class="subheading capability-heading">Capabilities</p>
        <div v-if="device.info?.capabilities.length" class="model-list">
          <span v-for="capability in device.info.capabilities" :key="capability" class="chip">{{ capability }}</span>
        </div>
        <p v-else class="muted">Capability inventory unavailable.</p>
      </article>
    </section>


    <section class="card sessions-card">
      <div class="sessions-heading">
        <div><p class="eyebrow">DEVICE ACTIVITY</p><h2>Sessions <span>{{ sessions.length }}</span></h2></div>
        <FleetButton variant="primary" class="" type="button" :disabled="!online" @click="emit('new-session')"><Plus :size="17" />New session</FleetButton>
      </div>
      <p v-if="!sessions.length" class="empty">{{ online ? 'No sessions on this device yet.' : 'No session list is available while this device is offline.' }}</p>
      <div v-else class="session-list">
        <article v-for="session in sessions" :key="session.id" class="session-row">
          <div class="session-main">
            <h3>{{ session.name || 'Untitled session' }}</h3>
            <p class="mono break">{{ session.cwd }}</p>
            <p class="session-meta">{{ session.model || 'Model unavailable' }} <span>·</span> {{ session.busy ? 'Active' : 'Idle' }} <span>·</span> {{ new Date(session.createdAt).toLocaleString() }}</p>
            <p v-if="session.error" class="session-error">{{ session.error }}</p>
          </div>
          <div class="agent-list">
            <FleetButton variant="secondary" v-for="agent in session.agents" :key="agent.id" class="agent-button" type="button" @click="selectSession(session, agent.id)">
              <span>{{ sessionAgentLabel(session, agent.id) }}</span><ArrowUpRight :size="15" />
            </FleetButton>
          </div>
        </article>
      </div>
    </section>
  </section>
</template>

<style scoped>
.device-overview { order: 3; flex: 1; min-width: 0; overflow-y: auto; width: 100%; padding: clamp(20px, 3.2vw, 42px); color: inherit; display: grid; align-content: start; gap: 18px; }
.hero { display: flex; align-items: center; gap: 17px; min-width: 0; padding: 5px 0 13px; }
.hero-icon { width: 54px; height: 54px; flex: 0 0 auto; display: grid; place-items: center; color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, var(--surface)); border: 1px solid var(--line); border-radius: 16px; }
.hero-copy { min-width: 0; flex: 1; }
.eyebrow { color: var(--secondary); font-size: 13px; font-weight: 700; letter-spacing: .1em; }
.eyebrow span { padding: 0 4px; }
h1 { margin: 4px 0 1px; font: 750 clamp(25px, 3vw, 36px)/1.2 var(--font-title); overflow-wrap: anywhere; }
.identity, .muted { color: var(--secondary); }
.identity { font-size: 14px; overflow-wrap: anywhere; }
.identity span { padding: 0 4px; }
.status { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; padding: 8px 12px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); font-size: 14px; font-weight: 650; }
.status i { width: 8px; height: 8px; border-radius: 50%; background: var(--secondary); }
.status.online i { background: var(--accent); box-shadow: var(--shadow-glow-status); }
.status.paused i, .status.checking i { background: var(--warn-dot); }
.status.offline i, .status.unauthorized i, .status.mismatch i, .status.incompatible i { background: var(--danger-muted); }
.overview-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.card { min-width: 0; padding: 20px; border: 1px solid var(--line); border-radius: 15px; background: var(--surface); }
.card-heading { display: flex; align-items: center; gap: 9px; color: var(--accent); }
.card-heading h2, .sessions-heading h2 { color: inherit; font: 650 18px/1.3 var(--font-title); }
.details { display: grid; gap: 13px; margin: 18px 0 0; }
.details > div { min-width: 0; display: grid; grid-template-columns: minmax(105px, .62fr) minmax(0, 1fr); gap: 12px; align-items: start; }
dt { color: var(--secondary); font-size: 14px; }
dd { min-width: 0; margin: 0; font-size: 14px; text-align: right; }
.mono { font-family: "IBM Plex Mono", monospace; font-size: 13px; }
.break { overflow-wrap: anywhere; }
.path-list { display: grid; gap: 5px; text-align: right; }
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 18px 0; }
.stats > div { display: grid; gap: 3px; padding: 12px 9px; border: 1px solid var(--line); border-radius: 11px; text-align: center; }
.stats strong { font: 700 23px/1.1 var(--font-title); }
.stats span, .subheading { color: var(--secondary); font-size: 13px; }
.subheading { margin: 17px 0 8px; font-weight: 650; }
.capability-heading { margin-top: 16px; }
.model-list { display: flex; flex-wrap: wrap; gap: 7px; max-height: 160px; overflow-y: auto; }
.terminal-guide { min-width: 0; border-top: 1px solid var(--line); padding-top: 12px; }
.terminal-guide summary { cursor: pointer; color: var(--accent); font-weight: 600; }
.terminal-guide p { margin-top: 10px; font-size: 13px; overflow-wrap: anywhere; }
.terminal-guide pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 12px 0; font-size: 13px; }
.chip { max-width: 100%; padding: 5px 9px; border: 1px solid var(--line); border-radius: 7px; color: inherit; font-size: 13px; overflow-wrap: anywhere; }
.alert { display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px; color: inherit; background: color-mix(in srgb, var(--danger-line) 13%, var(--surface)); border: 1px solid color-mix(in srgb, var(--danger-line) 45%, var(--line)); border-radius: 11px; overflow-wrap: anywhere; }
.alert svg { flex: 0 0 auto; color: var(--danger-muted); margin-top: 2px; }
.docker-card { display: grid; gap: 12px; }
.docker-heading, .sessions-heading { display: flex; justify-content: space-between; align-items: center; gap: 14px; }
.docker-heading > .muted { font-size: 14px; }
.docker-heading strong { color: inherit; }
.docker-description { color: var(--secondary); }
.docker-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; }
.device-overview :deep(button), .action-link { min-height: 42px; }
.device-overview :deep(button.fleet-btn--secondary) { border: 1px solid var(--line); border-radius: 9px; padding: 8px 12px; color: inherit; background: transparent; }
.device-overview :deep(button.fleet-btn--secondary:disabled) { opacity: .55; }
.device-overview :deep(button.fleet-btn--primary), .action-link { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 9px 14px; border-radius: 9px; background: var(--accent); color: var(--on-accent); font-weight: 700; text-decoration: none; }
.device-overview :deep(button.fleet-btn--primary:disabled) { opacity: .55; }
.password { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 9px; }
.password span { color: var(--secondary); }
.password code { overflow-wrap: anywhere; }
.power-note { display: flex; align-items: center; gap: 7px; font-size: 14px; }
.password-note { font-size: 14px; }
.sessions-card { display: grid; gap: 17px; }
.sessions-heading h2 { display: flex; align-items: center; gap: 8px; margin-top: 3px; }
.sessions-heading h2 span { padding: 2px 8px; border-radius: 99px; color: var(--secondary); background: color-mix(in srgb, var(--surface) 40%, transparent); font-size: 13px; font-weight: 600; }
.empty { padding: 16px 0 4px; color: var(--secondary); }
.session-list { display: grid; }
.session-row { flex-wrap: wrap; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 0; border-top: 1px solid var(--line); }
.session-main { min-width: 0; }
.session-main h3 { margin-bottom: 4px; font-size: 16px; font-weight: 650; overflow-wrap: anywhere; }
.session-main > p { color: var(--secondary); }
.session-main .session-meta { margin-top: 6px; font-size: 13px; }
.session-meta span { padding: 0 3px; }
.session-main .session-error { margin-top: 5px; color: var(--danger-muted); font-size: 13px; }
.agent-list { min-width: 0; max-width: 100%; flex: 1 1 260px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 7px; }
.agent-button { max-width: 100%; overflow-wrap: anywhere; text-align: left; display: inline-flex; align-items: center; gap: 6px; padding: 7px 9px; color: inherit; background: transparent; border: 1px solid var(--line); border-radius: 8px; }
.agent-button:hover { border-color: var(--accent); }
@media (max-width: 760px) {
  .device-overview { padding: 20px 15px; gap: 13px; }
  .overview-grid { grid-template-columns: 1fr; gap: 11px; }
  .card { padding: 17px; }
  .hero { align-items: flex-start; gap: 11px; flex-wrap: wrap; }
  .hero-icon { width: 44px; height: 44px; border-radius: 13px; }
  .hero-copy { flex: 1 1 calc(100% - 60px); }
  .status { margin-left: 55px; }
  .session-row { align-items: flex-start; flex-direction: column; }
  .agent-list { justify-content: flex-start; }
}
@media (max-width: 440px) {
  .docker-heading, .sessions-heading { align-items: flex-start; flex-direction: column; }
  .details > div { grid-template-columns: 1fr; gap: 4px; }
  dd, .path-list { text-align: left; }
  .stats { gap: 6px; }
  .stats > div { padding: 10px 5px; }
}
.delete-zone { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:16px; padding-top:16px; margin-top:6px; border-top:1px solid var(--line); }
.delete-zone p { max-width:65ch; font-size:.875rem; margin-top:5px; }
.delete-button { color:var(--danger-soft) !important; border:1px solid color-mix(in srgb, var(--danger-line) 40%, transparent) !important; border-radius:8px; padding:9px 12px; }
.delete-button:disabled { opacity:.5; }
.device-delete-dialog { color:inherit; background:var(--surface); border:1px solid var(--line); border-radius:14px; width:min(560px,calc(100% - 32px)); padding:24px; max-height:90dvh; overflow:auto; }
.device-delete-dialog::backdrop { background:rgb(var(--scrim-rgb) / 0.73); }
.device-delete-dialog form { display:grid; gap:16px; min-width:0; }
.device-delete-dialog h2 { font:650 1.2rem var(--font-title); overflow-wrap:anywhere; }
.device-delete-dialog p { line-height:1.6; color:var(--secondary); }
.device-delete-dialog label { display:grid; gap:8px; font-size:.875rem; }
.device-delete-dialog footer { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:10px; }
.device-delete-dialog button { min-height:40px; padding:8px 12px; }
.device-delete-dialog .delete-error { color:var(--danger-soft); overflow-wrap:anywhere; }
</style>
