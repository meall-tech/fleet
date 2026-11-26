<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from "vue";
import { Network, PanelLeftClose, PanelLeftOpen } from "@lucide/vue";
import DeviceIcon from "./DeviceIcon.vue";
import type { TreeNode } from "@sdk/models";
import TreeRow from "./TreeRow.vue";
import { deviceClient, hub, type ProvisionStatus } from "../client/hub";
import {
  attempt,
  expanded,
  layout,
  network,
  notify,
  select,
  selected,
  toggle,
  ui,
  panelKeys,
} from "../client/store";

const manageOpen = ref(false);
const managementEnabled = ref(false);
const attaching = ref(false);
async function toggleManagement() {
  manageOpen.value = !manageOpen.value;
  desktopPassword.value = "";
  desktopUrl.value = "";
  if (manageOpen.value) managementEnabled.value = (await attempt(hub.management))?.enabled ?? false;
}
async function attachUrl(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form);
  const id = String(fields.get("id"));
  const url = String(fields.get("url"));
  const token = String(fields.get("token"));
  const key = String(fields.get("key"));
  form.reset();
  attaching.value = true;
  try {
    if (await attempt(() => hub.attachUrl(id, url, token, key))) {
      manageOpen.value = false;
      notify(`Attached ${id}.`);
    }
  } finally {
    attaching.value = false;
  }
}

const detaching = ref(false);
async function detach(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form);
  const id = String(fields.get("id"));
  const key = String(fields.get("key"));
  form.reset();
  if (!window.confirm(`Detach ${id}? The core will keep running and its data will be retained.`))
    return;
  detaching.value = true;
  try {
    if (await attempt(() => hub.detach(id, key))) notify(`Detached ${id}.`);
  } finally {
    detaching.value = false;
  }
}

const attachingDocker = ref(false);
async function attachDocker(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form);
  const id = String(fields.get("id"));
  const port = Number(fields.get("port"));
  const desktopPort = Number(fields.get("desktopPort"));
  const key = String(fields.get("key"));
  form.reset();
  attachingDocker.value = true;
  try {
    if (await attempt(() => hub.attachDocker(id, port, desktopPort, key)))
      notify(`Attached ${id}.`);
  } finally {
    attachingDocker.value = false;
  }
}

const changingPower = ref(false);
const dockerDevices = computed(() =>
  network.devices.value.filter((device) => device.kind === "docker"),
);
async function dockerPower(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form, event.submitter);
  const id = String(fields.get("id"));
  const key = String(fields.get("key"));
  const paused = fields.get("action") === "pause";
  form.reset();
  changingPower.value = true;
  try {
    if (await attempt(() => hub.dockerPower(id, paused, key)))
      notify(paused ? `Paused ${id}.` : `Resumed ${id}.`);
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
  const key = String(fields.get("key"));
  const reveal = fields.get("action") === "reveal";
  form.reset();
  desktopPassword.value = "";
  desktopUrl.value = "";
  desktopPasswordAvailable.value = undefined;
  const result = await attempt(() => hub.desktop(id, key, reveal));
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
async function provision(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const fields = new FormData(form);
  const operation = crypto.randomUUID();
  const key = String(fields.get("key"));
  const kind = String(fields.get("kind"));
  const body = {
    operation,
    kind,
    id: String(fields.get("id")),
    port: Number(fields.get("port")),
    desktopPort: Number(fields.get("desktopPort")),
  };
  form.reset();
  lastProvision.value = operation;
  localStorage.setItem("fleet.last-provision", operation);
  polling.value = true;
  const status = await attempt(() => hub.provision(body, key));
  if (status) await followProvision(operation, key, status);
  else polling.value = false;
}
async function resumeProvisionStatus(event: SubmitEvent) {
  const form = event.currentTarget as HTMLFormElement;
  const key = String(new FormData(form).get("key"));
  form.reset();
  await followProvision(lastProvision.value, key);
}

interface Row {
  node: TreeNode;
  depth: number;
  parent?: string;
}

const rows = computed(() => {
  const out: Row[] = [];
  const walk = (nodes: TreeNode[], depth: number, parent?: string) => {
    for (const node of nodes) {
      out.push({ node, depth, parent });
      if (node.children.length && expanded.value.has(node.key))
        walk(node.children, depth + 1, node.key);
    }
  };
  walk(network.tree.value, 0);
  return out;
});
const focusKey = ref<string>();
const list = ref<HTMLElement>();

const deviceOf = (node: TreeNode) =>
  network.devices.value.find(
    (d) => d.id === (node.type === "device" ? node.device.id : node.deviceId),
  );
const isOnline = (node: TreeNode) => deviceOf(node)?.status === "online";
const isSelected = (node: TreeNode) =>
  node.type === "agent" &&
  selected.value?.deviceId === node.deviceId &&
  selected.value.sessionId === node.sessionId &&
  selected.value.agentId === node.agent.id;

function activate(node: TreeNode) {
  focusKey.value = node.key;
  if (node.type === "device") return toggle(node.key);
  if (node.type === "agent")
    return select({ deviceId: node.deviceId, sessionId: node.sessionId, agentId: node.agent.id });
  const root = node.session.agents.find((a) => a.kind === "root") ?? node.session.agents[0];
  toggle(node.key, true);
  if (root) select({ deviceId: node.deviceId, sessionId: node.session.id, agentId: root.id });
}

async function action(node: TreeNode, name: string) {
  const device = deviceOf(node);
  if (!device) return;
  const client = deviceClient(device.id);
  if (node.type === "device") {
    if (name === "new-session") ui.dialog = { kind: "new-session", deviceId: device.id };
    else if (name === "check") await attempt(() => hub.check(device.id));
    return;
  }
  if (node.type === "session") {
    const s = node.session;
    if (name === "new-agent") {
      const created = await attempt(() => client.session(s.id).createAgent({}));
      if (created) {
        select({ deviceId: device.id, sessionId: s.id, agentId: created.id });
        notify("New agent. Same session, same shared App State.");
      }
    } else if (name === "rename")
      ui.dialog = {
        kind: "prompt",
        title: "Rename session",
        label: "Session name",
        value: s.name,
        submit: "Save name",
        run: (value) => client.session(s.id).rename(value),
      };
    else if (name === "archive")
      ui.dialog = {
        kind: "prompt",
        title: `Archive ${s.name}?`,
        hint: `Stops all of its work and moves its files to archive/ on ${device.id}. Nothing is deleted.`,
        submit: "Archive session",
        danger: true,
        run: async () => {
          await client.session(s.id).archive();
          if (selected.value?.sessionId === s.id) select(undefined);
        },
      };
    return;
  }
  const a = node.agent;
  if (name === "rename")
    ui.dialog = {
      kind: "prompt",
      title: "Rename agent",
      label: "Agent name",
      value: a.named ? a.name : "",
      placeholder: a.name,
      submit: "Save name",
      run: (value) => client.agent(node.sessionId, a.id).rename(value),
    };
}

function move(delta: number) {
  const i = rows.value.findIndex((r) => r.node.key === focusKey.value);
  const next = rows.value[Math.max(0, Math.min(rows.value.length - 1, (i < 0 ? 0 : i) + delta))];
  if (!next) return;
  focusKey.value = next.node.key;
  void nextTick(() =>
    list.value
      ?.querySelector(`[data-key="${CSS.escape(next.node.key)}"]`)
      ?.scrollIntoView({ block: "nearest" }),
  );
}

function focusFirst() {
  focusKey.value ??= rows.value[0]?.node.key;
}

function keydown(e: KeyboardEvent) {
  const row = rows.value.find((r) => r.node.key === focusKey.value);
  if (e.key === "ArrowDown") move(1);
  else if (e.key === "ArrowUp") move(-1);
  else if (e.key === "ArrowRight" && row) {
    if (!row.node.children.length) return;
    if (expanded.value.has(row.node.key)) move(1);
    else toggle(row.node.key, true);
  } else if (e.key === "ArrowLeft" && row) {
    if (row.node.children.length && expanded.value.has(row.node.key)) toggle(row.node.key, false);
    else if (row.parent) focusKey.value = row.parent;
  } else if ((e.key === "Enter" || e.key === " ") && row) activate(row.node);
  else return;
  e.preventDefault();
}
</script>

<template>
  <aside
    class="network-sidebar"
    :class="{ open: ui.drawer, collapsed: !layout.tree && !ui.drawer }"
    aria-label="Network"
  >
    <template v-if="layout.tree || ui.drawer">
      <header class="tree-head">
        <span><Network :size="16" />NETWORK</span>
        <button
          class="icon-button panel-toggle"
          aria-label="Collapse network"
          :title="`Collapse network (${panelKeys.tree})`"
          @click="((layout.tree = false), (ui.drawer = false))"
        >
          <PanelLeftClose :size="18" />
        </button>
      </header>
      <button type="button" @click="toggleManagement">Manage devices</button>
      <section v-if="manageOpen" aria-label="Manage devices">
        <p v-if="!managementEnabled">
          Device changes require a loopback hub with an operator key configured.
        </p>
        <form v-else autocomplete="off" @submit.prevent="attachUrl">
          <fieldset :disabled="attaching">
            <legend>Attach existing Fleet endpoint</legend>
            <label>Device ID <input name="id" required pattern="[a-z0-9][a-z0-9\-]{0,31}" /></label>
            <label>Endpoint <input name="url" type="url" required /></label>
            <label>Fleet token <input name="token" type="password" required /></label>
            <label>Operator key <input name="key" type="password" required /></label>
            <button type="submit">{{ attaching ? "Verifying…" : "Attach" }}</button>
          </fieldset>
        </form>
        <form
          v-if="managementEnabled && network.devices.value.length"
          autocomplete="off"
          @submit.prevent="detach"
        >
          <fieldset :disabled="detaching">
            <legend>Detach device</legend>
            <label
              >Device
              <select name="id" required>
                <option v-for="device in network.devices.value" :key="device.id" :value="device.id">
                  {{ device.id }}
                </option>
              </select></label
            >
            <label>Operator key <input name="key" type="password" required /></label>
            <button type="submit">Detach</button>
          </fieldset>
        </form>
        <form v-if="managementEnabled" autocomplete="off" @submit.prevent="attachDocker">
          <fieldset :disabled="attachingDocker">
            <legend>Attach existing local Docker core</legend>
            <label>Device ID <input name="id" required /></label>
            <label
              >Fleet API port <input name="port" type="number" min="1" max="65535" required
            /></label>
            <label
              >Desktop port <input name="desktopPort" type="number" min="1" max="65535" required
            /></label>
            <label>Operator key <input name="key" type="password" required /></label>
            <button type="submit">
              {{ attachingDocker ? "Verifying…" : "Attach Docker core" }}
            </button>
          </fieldset>
        </form>
        <form
          v-if="managementEnabled && dockerDevices.length"
          autocomplete="off"
          @submit.prevent="dockerPower"
        >
          <fieldset :disabled="changingPower">
            <legend>Pause or resume a local Docker device</legend>
            <label
              >Device
              <select name="id" required>
                <option v-for="device in dockerDevices" :key="device.id" :value="device.id">
                  {{ device.id }}
                </option>
              </select></label
            >
            <label>Operator key <input name="key" type="password" required /></label>
            <button type="submit" name="action" value="pause">Pause</button>
            <button type="submit" name="action" value="resume">Resume</button>
          </fieldset>
        </form>
        <form v-if="managementEnabled" autocomplete="off" @submit.prevent="provision">
          <fieldset :disabled="polling">
            <legend>Provision new device</legend>
            <label
              >Provider
              <select v-model="provisionKind" name="kind">
                <option value="docker">Local Docker</option>
                <option value="exe-dev">exe.dev</option>
              </select></label
            >
            <label>Device ID <input name="id" required /></label>
            <label
              >Fleet API port <input name="port" type="number" min="1" max="65535" required
            /></label>
            <label v-if="provisionKind === 'docker'"
              >Desktop port <input name="desktopPort" type="number" min="1" max="65535" required
            /></label>
            <label>Operator key <input name="key" type="password" required /></label>
            <button type="submit">Provision</button>
          </fieldset>
        </form>
        <p v-if="provisionStatus" role="status">
          {{ provisionStatus.input.id }}: {{ provisionStatus.state }}. {{ provisionStatus.message }}
        </p>
        <form
          v-if="managementEnabled && lastProvision && !polling"
          autocomplete="off"
          @submit.prevent="resumeProvisionStatus"
        >
          <label>Operator key <input name="key" type="password" required /></label>
          <button type="submit">Check last provisioning operation</button>
        </form>
        <form
          v-if="managementEnabled && dockerDevices.length"
          autocomplete="off"
          @submit.prevent="desktop"
        >
          <fieldset>
            <legend>Tuxee desktop</legend>
            <label
              >Device
              <select name="id" required>
                <option v-for="device in dockerDevices" :key="device.id" :value="device.id">
                  {{ device.id }}
                </option>
              </select></label
            >
            <label>Operator key <input name="key" type="password" required /></label>
            <button type="submit" name="action" value="open">Check desktop</button>
            <button type="submit" name="action" value="reveal">Reveal password</button>
            <p>
              On a remote computer, forward the hub and the desktop port over SSH before opening.
            </p>
            <a v-if="desktopUrl" :href="desktopUrl" target="_blank" rel="noopener noreferrer"
              >Open Tuxee UI</a
            >
            <p v-if="desktopPasswordAvailable === false">Password unavailable.</p>
            <template v-if="desktopPassword">
              <output>{{ desktopPassword }}</output>
              <button type="button" @click="copyDesktopPassword">Copy</button>
              <button type="button" @click="desktopPassword = ''">Hide</button>
            </template>
          </fieldset>
        </form>
        <p>
          Pause and resume require a matching loopback Docker container. Local services and SSH
          provisioning are not supported here.
        </p>
      </section>
      <div
        ref="list"
        class="tree-list"
        role="tree"
        tabindex="0"
        aria-label="Devices, sessions and agents"
        @keydown="keydown"
        @focus="focusFirst"
      >
        <TreeRow
          v-for="row in rows"
          :key="row.node.key"
          :node="row.node"
          :depth="row.depth"
          :open="expanded.has(row.node.key)"
          :selected="isSelected(row.node)"
          :focused="focusKey === row.node.key"
          :online="isOnline(row.node)"
          @toggle="toggle(row.node.key)"
          @activate="activate(row.node)"
          @action="action(row.node, $event)"
        />
        <p v-if="!rows.length" class="hint tree-empty">
          No devices yet. Declare them in <code>fleet-network.yaml</code> (start from
          <code>fleet-network.example.yaml</code>), then run
          <code>npm --prefix apps/fleet-sdk run net -- up &lt;id&gt;</code>.
        </p>
      </div>
    </template>
    <div v-else class="panel-rail" aria-label="Network (collapsed)">
      <button
        class="icon-button panel-toggle"
        aria-label="Expand network"
        :title="`Expand network (${panelKeys.tree})`"
        @click="layout.tree = true"
      >
        <PanelLeftOpen :size="18" />
      </button>
      <button
        v-for="d in network.devices.value"
        :key="d.id"
        class="rail-device"
        :title="`${d.id} · ${d.status}`"
        :aria-label="`Show ${d.id}`"
        @click="((layout.tree = true), toggle(d.id, true))"
      >
        <DeviceIcon :device="d" :size="20" /><i
          class="dot"
          :class="
            d.status === 'online'
              ? 'on'
              : d.status === 'checking'
                ? 'chk'
                : d.status === 'offline'
                  ? 'off'
                  : 'err'
          "
        />
      </button>
    </div>
  </aside>
</template>
