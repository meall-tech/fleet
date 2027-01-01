<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { Waypoints, X, Link2, Bookmark, Container, HardDriveDownload, Monitor } from "@lucide/vue";
import FleetButton from "../design/Button.vue";
import IconChooser from "../design/IconChooser.vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";
import { hub, type ProvisionStatus } from "../client/hub";
import { attempt, network, notify } from "../client/store";

const manageOpen = ref(false);
const managementSection = ref("");
const managementActions = [
  { key: "attach", title: "Attach endpoint", description: "Connect an existing Fleet endpoint securely.", icon: Link2 },
  { key: "saved", title: "Saved connections", description: "Detach without deleting device data.", icon: Bookmark },
  { key: "docker", title: "Local Docker", description: "Attach, pause or resume a local core.", icon: Container },
  { key: "provision", title: "Provision device", description: "Create a Docker or exe.dev device.", icon: HardDriveDownload },
  { key: "desktop", title: "Workspace desktop", description: "Open a desktop or manage its password.", icon: Monitor },
];
async function chooseManagementSection(section: string) {
  managementSection.value = section;
  desktopPassword.value = "";
  await nextTick();
  document.getElementById("management-title")?.focus();
}
const managementEnabled = ref(false);
const managementLoading = ref(false);
const operatorKey = ref("");
const manageTrigger = ref<InstanceType<typeof FleetButton>>();
const managementDialog = ref<HTMLDialogElement>();
const managementMessage = ref("");
async function toggleManagement() {
  if (manageOpen.value) {
    closeManagement();
    return;
  }
  manageOpen.value = true;
  managementSection.value = "";
  managementLoading.value = true;
  managementMessage.value = "";
  desktopPassword.value = "";
  desktopUrl.value = "";
  await nextTick();
  managementDialog.value?.showModal();
  try {
    const management = await attempt(hub.management);
    if (!management) {
      managementMessage.value = "Could not check this hub's device management status.";
      return;
    }
    managementEnabled.value = management.enabled;
    operatorKey.value = management.enabled ? (management.operatorKey ?? "") : "";
  } finally {
    managementLoading.value = false;
    void nextTick(() => document.getElementById("management-title")?.focus());
  }
}
function closeManagement() {
  managementDialog.value?.close();
  manageOpen.value = false;
  desktopPassword.value = "";
  desktopUrl.value = "";
  void nextTick(() => manageTrigger.value?.focus());
}
function trapManagementFocus(event: KeyboardEvent) {
  const controls = [
    ...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(
      "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled)",
    ),
  ].filter((element) => element.offsetParent !== null);
  const first = controls[0];
  const last = controls.at(-1);
  if (event.shiftKey && !controls.includes(document.activeElement as HTMLElement)) {
    event.preventDefault();
    last?.focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
const attachUrlValue = ref("");
const attachUrlIcon = ref("");
const attaching = ref(false);
const unencryptedRemoteUrl = computed(() => {
  try {
    const url = new URL(attachUrlValue.value);
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const isLoopback =
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname === "::1" ||
      /^127(?:\.\d{1,3}){3}$/.test(hostname);
    return url.protocol === "http:" && !isLoopback;
  } catch {
    return false;
  }
});
async function attachUrl(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form);
  const id = String(fields.get("id"));
  const url = String(fields.get("url"));
  const token = String(fields.get("token"));
  const icon = attachUrlIcon.value;
  form.reset();
  attachUrlValue.value = "";
  attachUrlIcon.value = "";
  attaching.value = true;
  try {
    if (await attempt(() => hub.attachUrl(id, url, token, operatorKey.value, icon))) {
      closeManagement();
      notify(`Attached ${id}.`);
    }
  } finally {
    attaching.value = false;
  }
}

const detaching = ref(false);
async function detach(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const id = String(new FormData(form).get("id"));
  if (!network.devices.value.some((device) => device.id === id)) return;
  if (!window.confirm(`Detach ${id}? The core will keep running and its data will be retained.`))
    return;
  detaching.value = true;
  try {
    if (await attempt(() => hub.detach(id, operatorKey.value))) notify(`Detached ${id}.`);
  } finally {
    detaching.value = false;
  }
}

const attachingDocker = ref(false);
const attachDockerIcon = ref("");
async function attachDocker(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form);
  const id = String(fields.get("id"));
  const port = Number(fields.get("port"));
  const desktopPort = Number(fields.get("desktopPort"));
  const icon = attachDockerIcon.value;
  form.reset();
  attachDockerIcon.value = "";
  attachingDocker.value = true;
  try {
    if (await attempt(() => hub.attachDocker(id, port, desktopPort, operatorKey.value, icon)))
      notify(`Attached ${id}.`);
  } finally {
    attachingDocker.value = false;
  }
}

const changingPower = ref(false);
const dockerDevices = computed(() =>
  network.devices.value.filter((device) => device.kind === "docker"),
);

// Per-device metadata editing (issue 127): a minimal icon setter for any attached
// machine, via POST /network/management/device-icon.
const iconEditId = ref("");
const iconEditValue = ref("");
const savingIcon = ref(false);
watch(iconEditId, () => {
  iconEditValue.value = network.devices.value.find((d) => d.id === iconEditId.value)?.icon ?? "";
});
async function saveDeviceIcon() {
  const id = iconEditId.value;
  if (!id || !network.devices.value.some((device) => device.id === id)) return;
  savingIcon.value = true;
  try {
    const result = await attempt(() => hub.setDeviceIcon(id, iconEditValue.value, operatorKey.value));
    if (result) notify(`Icon saved for ${id}.`);
  } finally {
    savingIcon.value = false;
  }
}
async function dockerPower(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form, event.submitter);
  const id = String(fields.get("id"));
  const action = fields.get("action");
  const device = dockerDevices.value.find((item) => item.id === id);
  if (!device || (action !== "pause" && action !== "resume")) return;
  changingPower.value = true;
  try {
    if (await attempt(() => hub.dockerPower(id, action === "pause", operatorKey.value)))
      notify(action === "pause" ? `Paused ${id}.` : `Resumed ${id}.`);
  } finally {
    changingPower.value = false;
  }
}

const desktopUrl = ref("");
const desktopPassword = ref("");
const desktopPasswordAvailable = ref<boolean>();
const copyDesktopPassword = () =>
  attempt(() => navigator.clipboard.writeText(desktopPassword.value));
async function desktop(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form, event.submitter);
  const id = String(fields.get("id"));
  const action = fields.get("action");
  if (
    !dockerDevices.value.some((device) => device.id === id) ||
    (action !== "open" && action !== "reveal")
  )
    return;
  const reveal = action === "reveal";
  desktopPassword.value = "";
  desktopUrl.value = "";
  desktopPasswordAvailable.value = undefined;
  const result = await attempt(() => hub.desktop(id, operatorKey.value, reveal));
  desktopUrl.value = result?.url ?? "";
  desktopPassword.value = result?.password ?? "";
  desktopPasswordAvailable.value = result?.passwordAvailable;
}

const lastProvision = ref(localStorage.getItem("fleet.last-provision") ?? "");
const provisionKind = ref("docker");
const provisionStatus = ref<ProvisionStatus>();
const polling = ref(false);
let disposed = false;
onUnmounted(() => {
  disposed = true;
});
async function followProvision(operation: string, key: string, initial?: ProvisionStatus) {
  polling.value = true;
  try {
    let status = initial;
    while (!disposed) {
      status ??= await attempt(() => hub.provisionStatus(operation, key));
      provisionStatus.value = status;
      if (!status || status.state === "complete" || status.state === "failed") break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      status = undefined;
    }
  } finally {
    polling.value = false;
  }
}
const provisionIcon = ref("");
async function provision(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form);
  const operation = crypto.randomUUID();
  const kind = String(fields.get("kind"));
  const body = {
    operation,
    kind,
    id: String(fields.get("id")),
    ...(provisionIcon.value ? { icon: provisionIcon.value } : {}),
    ...(fields.get("port") ? { port: Number(fields.get("port")) } : {}),
    ...(kind === "docker" && fields.get("desktopPort")
      ? { desktopPort: Number(fields.get("desktopPort")) }
      : {}),
  };
  form.reset();
  provisionKind.value = "docker";
  provisionIcon.value = "";
  lastProvision.value = operation;
  localStorage.setItem("fleet.last-provision", operation);
  polling.value = true;
  const status = await attempt(() => hub.provision(body, operatorKey.value));
  if (status) await followProvision(operation, operatorKey.value, status);
  else polling.value = false;
}
async function resumeProvisionStatus() {
  if (!lastProvision.value) return;
  await followProvision(lastProvision.value, operatorKey.value);
}

</script>

<template>
  <FleetButton ref="manageTrigger" variant="icon" icon-only class="hub-operations-trigger" aria-label="Hub operations" title="Hub operations"
    :aria-expanded="manageOpen" aria-haspopup="dialog" @click="toggleManagement">
    <Waypoints :size="19" aria-hidden="true" />
  </FleetButton>
      <Teleport to="body">
        <dialog
          v-if="manageOpen"
          ref="managementDialog"
          class="management-dialog"
          aria-labelledby="management-title"
          @cancel.prevent="closeManagement"
          @keydown.tab="trapManagementFocus"
          @click.self="closeManagement"
        >
          <header class="management-header">
            <div>
              <h2 id="management-title" tabindex="-1">Manage devices</h2>
              <p v-if="managementEnabled">Attach, provision, and control devices from this hub.</p>
            </div>
            <FleetButton variant="icon" icon-only
              class=""
              type="button"
              aria-label="Close device management"
              @click="closeManagement"
            >
              <X :size="18" />
            </FleetButton>
          </header>
          <div v-if="managementLoading" class="management-message" role="status">
            Checking hub management…
            <TypingEllipsis />
          </div>
          <div v-else-if="managementMessage" class="management-message" role="alert">
            {{ managementMessage }}
          </div>
          <div v-else-if="!managementEnabled" class="management-disabled" role="status">
            <strong>Device management is disabled on this hub.</strong>
            <p>
              Run the hub on localhost to manage its devices. For remote access, use an SSH tunnel
              to that local hub.
            </p>
          </div>
          <div v-else class="management-content" :class="{ 'management-detail': managementSection }">
            <FleetButton v-if="managementSection" variant="ghost" size="sm" class="management-back" @click="chooseManagementSection('')">← All device actions</FleetButton>
            <nav
              v-if="!managementSection"
              class="management-action-grid"
              aria-label="Device actions"
            >
              <FleetButton variant="secondary"
                v-for="action in managementActions"
                :key="action.key"
                class="management-card management-tile"
                @click="chooseManagementSection(action.key)"
              >
                <span class="management-tile-icon" aria-hidden="true"><component :is="action.icon" :size="22" /></span><strong>{{ action.title }}</strong><span class="management-tile-desc">{{ action.description }}</span><span class="management-access">Open →</span>
              </FleetButton>
            </nav>
            <section v-show="managementSection === 'attach'" class="management-card">
              <h3>Attach an existing endpoint</h3>
              <p>Connect a Fleet device by its endpoint URL and Fleet token.</p>
              <form autocomplete="off" @submit.prevent="attachUrl">
                <fieldset :disabled="attaching">
                  <label
                    >Device ID <input name="id" required pattern="[a-z0-9][a-z0-9-]{0,31}"
                  /></label>
                  <label
                    >Endpoint URL <input v-model="attachUrlValue" name="url" type="url" required
                  /></label>
                  <p v-if="unencryptedRemoteUrl" class="management-warning" role="note">
                    This HTTP endpoint is not loopback: its Fleet token will travel unencrypted. Use
                    only a trusted encrypted network or tunnel, such as Tailscale.
                  </p>
                  <label>Fleet token <input name="token" type="password" required /></label>
                  <div class="management-field">
                    <span class="management-field-label">Icon</span>
                    <IconChooser v-model="attachUrlIcon" :disabled="attaching" />
                  </div>
                  <FleetButton variant="primary" size="sm" class="" type="submit">
                    {{ attaching ? "Verifying…" : "Connect endpoint" }}
                  </FleetButton>
                </fieldset>
              </form>
            </section>
            <section v-show="managementSection === 'saved'" class="management-card">
              <h3>Saved connections</h3>
              <p>Detach a connection without stopping its core or deleting its data.</p>
              <p v-if="!network.devices.value.length" role="status">
                No saved connections yet. Choose Attach a device to add one.
              </p>
              <form v-else autocomplete="off" @submit.prevent="detach">
                <fieldset :disabled="detaching">
                  <label
                    >Device to detach
                    <select name="id" required>
                      <option
                        v-for="device in network.devices.value"
                        :key="device.id"
                        :value="device.id"
                      >
                        {{ device.id }}
                      </option>
                    </select>
                  </label>
                  <FleetButton variant="secondary" class="" type="submit">Detach…</FleetButton>
                </fieldset>
              </form>
              <form
                v-if="network.devices.value.length"
                autocomplete="off"
                class="management-icon-form"
                @submit.prevent="saveDeviceIcon"
              >
                <h4>Change a device's icon</h4>
                <label
                  >Device
                  <select v-model="iconEditId" required>
                    <option value="" disabled>Select a device…</option>
                    <option
                      v-for="device in network.devices.value"
                      :key="device.id"
                      :value="device.id"
                    >
                      {{ device.id }}
                    </option>
                  </select>
                </label>
                <div v-if="iconEditId" class="management-field">
                  <span class="management-field-label">Icon</span>
                  <IconChooser v-model="iconEditValue" :disabled="savingIcon" />
                </div>
                <FleetButton
                  variant="secondary"
                  class=""
                  type="submit"
                  :disabled="!iconEditId || savingIcon"
                >
                  {{ savingIcon ? "Saving…" : "Save icon" }}
                </FleetButton>
              </form>
            </section>
            <section v-show="managementSection === 'docker'" class="management-card">
              <h3>Local Docker cores</h3>
              <p>Attach or control Fleet containers running on this hub's machine.</p>
              <form autocomplete="off" @submit.prevent="attachDocker">
                <fieldset :disabled="attachingDocker">
                  <label
                    >Device ID <input name="id" required pattern="[a-z0-9][a-z0-9-]{0,31}"
                  /></label>
                  <label
                    >Fleet API port <input name="port" type="number" min="1" max="65535" required
                  /></label>
                  <label
                    >Desktop port
                    <input name="desktopPort" type="number" min="1" max="65535" required
                  /></label>
                  <div class="management-field">
                    <span class="management-field-label">Icon</span>
                    <IconChooser v-model="attachDockerIcon" :disabled="attachingDocker" />
                  </div>
                  <FleetButton variant="primary" size="sm" class="" type="submit">
                    {{ attachingDocker ? "Verifying…" : "Attach Docker core" }}
                  </FleetButton>
                </fieldset>
              </form>
              <form v-if="dockerDevices.length" autocomplete="off" @submit.prevent="dockerPower">
                <fieldset :disabled="changingPower">
                  <label
                    >Managed Docker device
                    <select name="id" required>
                      <option v-for="device in dockerDevices" :key="device.id" :value="device.id">
                        {{ device.id }}
                      </option>
                    </select>
                  </label>
                  <div class="management-actions">
                    <FleetButton variant="secondary" class="" type="submit" name="action" value="pause">
                      Pause
                    </FleetButton>
                    <FleetButton variant="secondary" class="" type="submit" name="action" value="resume">
                      Resume
                    </FleetButton>
                  </div>
                </fieldset>
              </form>
            </section>
            <section v-show="managementSection === 'provision'" class="management-card">
              <h3>Provision a device</h3>
              <p>Create a local Docker core or an exe.dev device.</p>
              <form autocomplete="off" @submit.prevent="provision">
                <fieldset :disabled="polling">
                  <label
                    >Provider
                    <select v-model="provisionKind" name="kind">
                      <option value="docker">Local Docker</option>
                      <option value="exe-dev">exe.dev</option>
                    </select>
                  </label>
                  <label
                    >Device ID <input name="id" required pattern="[a-z0-9][a-z0-9-]{0,31}"
                  /></label>
                  <label
                    >Fleet API port (optional)
                    <input
                      name="port"
                      type="number"
                      min="1"
                      max="65535"
                      :placeholder="
                        provisionKind === 'docker'
                          ? 'Automatic — available port'
                          : '4780 on the new VM'
                      "
                  /></label>
                  <label v-if="provisionKind === 'docker'"
                    >Desktop port (optional)
                    <input
                      name="desktopPort"
                      type="number"
                      min="1"
                      max="65535"
                      placeholder="Automatic — available port"
                  /></label>
                  <p class="muted">
                    Leave ports blank for automatic selection at provisioning time. Enter a port
                    only to override it.
                  </p>
                  <div class="management-field">
                    <span class="management-field-label">Icon</span>
                    <IconChooser v-model="provisionIcon" :disabled="polling" />
                  </div>
                  <FleetButton variant="primary" size="sm" class="" type="submit">
                    {{ polling ? "Provisioning…" : "Provision device" }}
                  </FleetButton>
                </fieldset>
              </form>
              <p v-if="provisionStatus" class="management-status" role="status">
                {{ provisionStatus.input.id }}: {{ provisionStatus.state
                }}<template v-if="provisionStatus.message"
                  >. {{ provisionStatus.message }}</template
                >
                <template v-if="provisionStatus.ports">
                  · API {{ provisionStatus.ports.port
                  }}<template v-if="provisionStatus.ports.desktopPort">
                    · Desktop {{ provisionStatus.ports.desktopPort }}</template
                  ></template
                >
              </p>
              <FleetButton variant="secondary"
                v-if="lastProvision && !polling"
                class=""
                type="button"
                @click="resumeProvisionStatus"
              >
                Check last provisioning operation
              </FleetButton>
            </section>
            <section v-show="managementSection === 'desktop'" class="management-card">
              <h3>Workspace desktop</h3>
              <p>Open a managed Docker device desktop or reveal its password.</p>
              <p v-if="!dockerDevices.length" role="status">
                No managed Docker devices yet. Create or provision one first.
              </p>
              <form v-else autocomplete="off" @submit.prevent="desktop">
                <fieldset>
                  <label
                    >Docker device
                    <select name="id" required>
                      <option v-for="device in dockerDevices" :key="device.id" :value="device.id">
                        {{ device.id }}
                      </option>
                    </select>
                  </label>
                  <div class="management-actions">
                    <FleetButton variant="secondary" class="" type="submit" name="action" value="open">
                      Open desktop
                    </FleetButton>
                    <FleetButton variant="secondary" class="" type="submit" name="action" value="reveal">
                      Reveal password
                    </FleetButton>
                  </div>
                  <a
                    v-if="desktopUrl"
                    class="management-link"
                    :href="desktopUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    >Open desktop</a
                  >
                  <p v-if="desktopPasswordAvailable === false" role="status">
                    Password unavailable.
                  </p>
                  <div v-if="desktopPassword" class="management-password">
                    <output>{{ desktopPassword }}</output>
                    <FleetButton variant="secondary" class="" type="button" @click="copyDesktopPassword">
                      Copy
                    </FleetButton>
                    <FleetButton variant="secondary" class="" type="button" @click="desktopPassword = ''">
                      Hide
                    </FleetButton>
                  </div>
                </fieldset>
              </form>
            </section>
          </div>
          <footer class="management-footer">
            <FleetButton variant="secondary" class="" type="button" @click="closeManagement">Close</FleetButton>
          </footer>
        </dialog>
      </Teleport>
</template>

<style scoped>
.management-dialog::backdrop {
  background: rgb(var(--scrim-rgb) / 0.73);
}
.management-dialog:not([open]) {
  display: none;
}
.management-dialog {
  display: flex;
  flex-direction: column;
  width: min(900px, calc(100% - 40px));
  max-width: calc(100% - 40px);
  padding: 0;
  max-height: min(90dvh, 900px);
  overflow: hidden;
  color: var(--foreground-strong);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: var(--shadow-3);
}
.management-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px;
  border-bottom: 1px solid var(--line);
}
.management-header h2 {
  font-size: 20px;
}
.management-header p,
.management-card > p {
  margin-top: 5px;
  color: var(--muted);
  font-size: 14px;
}
.management-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  min-height: 0;
  overflow: auto;
  padding: 16px;
}
.management-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: rgb(var(--border-rgb) / 0.02);
}
.management-card h3 {
  font-size: 16px;
}
.management-card form + form,
.management-card form + button {
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.management-card fieldset {
  display: grid;
  gap: 10px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.management-card label {
  display: grid;
  gap: 5px;
  min-width: 0;
  color: var(--muted);
  font-size: 13px;
}
.management-card input,
.management-card select {
  width: 100%;
  padding: 8px 10px;
}
.management-card .fleet-btn--primary,
.management-card .fleet-btn--secondary {
  justify-self: start;
}
.management-field {
  display: grid;
  gap: 5px;
  min-width: 0;
}
.management-field-label {
  color: var(--muted);
  font-size: 13px;
}
.management-icon-form {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.management-icon-form h4 {
  margin: 0;
  font-size: 13px;
}
.management-actions,
.management-password {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.management-actions .fleet-btn--secondary,
.management-password .fleet-btn--secondary {
  padding: 7px 10px;
  font-size: 14px;
}
.management-link {
  color: var(--accent);
  overflow-wrap: anywhere;
}
.management-warning {
  color: var(--warn-soft);
  font-size: 13px;
  line-height: 1.45;
}
.management-status,
.management-password output {
  overflow-wrap: anywhere;
  font-size: 13px;
}
.management-message,
.management-disabled {
  margin: 16px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.management-disabled {
  border-color: color-mix(in srgb, var(--warn-soft) 33%, transparent);
  background: color-mix(in srgb, var(--warn-soft) 5%, transparent);
}
.management-disabled p {
  margin-top: 6px;
  color: var(--muted);
}
.management-footer {
  display: flex;
  justify-content: flex-end;
  padding: 12px 16px;
  border-top: 1px solid var(--line);
}
@media (max-width: 620px) {
  .management-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    inset: auto 0 0;
    max-height: 94dvh;
    border-radius: 14px 14px 0 0;
  }
  .management-content {
    grid-template-columns: minmax(0, 1fr);
    padding: 12px;
  }
  .management-header {
    padding: 14px 16px;
  }
}
</style>

<style scoped>
.management-action-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:14px; }
/* #80: FleetButton sets white-space:nowrap; the action grid tiles must wrap instead. */
.management-action-grid .management-tile { align-items:flex-start; text-align:left; gap:8px; padding:20px; min-height:0; min-width:0; white-space:normal; }
.management-tile-icon { display:inline-flex; align-items:center; justify-content:center; flex:none; width:44px; height:44px; border-radius:10px; background:color-mix(in srgb, var(--accent) 12%, transparent); color:var(--accent); box-shadow:var(--ring-soft); }
.management-tile strong { font-size:15px; color:var(--foreground-strong); min-width:0; overflow-wrap:anywhere; }
.management-tile .management-tile-desc { color:var(--muted); font-size:13px; line-height:1.45; min-width:0; overflow-wrap:anywhere; }
.management-access { margin-top:auto; color:var(--accent); font-size:13px; }
.management-back { justify-self:start; align-self:start; margin-bottom:2px; color:var(--accent); font-size:13.5px; }
.management-back:hover { text-decoration:underline; }
.management-back:focus-visible { outline:var(--focus-ring); outline-offset:2px; }
</style>
