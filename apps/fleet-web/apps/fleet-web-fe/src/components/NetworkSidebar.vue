<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import IconChooser from "../design/IconChooser.vue";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Network, Settings2, PanelLeftClose, PanelLeftOpen, X, Archive, ArchiveRestore, Link2, Bookmark, Container, HardDriveDownload, Monitor, Activity } from "@lucide/vue";
import DeviceIcon from "./DeviceIcon.vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";
import { sessionKey, type TreeNode } from "@sdk/models";
import type { JobRun } from "@sdk/jobs";
import SidebarJobs from "./SidebarJobs.vue";
import { sidebarRows, runKey, activeOnlyTree, type SidebarRow } from "../client/sidebar-rows";
import TreeRow from "./TreeRow.vue";
import { deviceClient, hub, type ProvisionStatus } from "../client/hub";
import { watchOwnerRuns, reconcileOwnerRuns } from "../client/run-coordinator";
import { streamState, networkReady } from "../client/store";
import { networkTreeState } from "../client/tree-states";
import {
  attempt,
  hideInspector,
  expanded,
  layout,
  network,
  narrow,
  notify,
  select,
  selected,
  overviewDeviceId,
  openDevice,
  toggle,
  ui,
  panelKeys,
  showArchived,
  showActiveOnly,
  archiveAgent,
  unarchiveAgent,
  displayTree,
  unreadReplies,
} from "../client/store";

import { useInputAttention } from "../client/input-attention";
useInputAttention();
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
const manageTrigger = ref<HTMLButtonElement>();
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

const ownerRuns = ref<Record<string, JobRun[]>>({});
const jobCounts = computed(() => Object.fromEntries(Object.entries(ownerRuns.value).map(([key, runs]) => [key, runs.length])));
// Subscriptions always target the live owner agents (the run catalog lives on them), in both the
// live and the archived view; the per-subscription `archived` flag selects which filter to read.
const pollingOwners = computed(() => {
 const owners: TreeNode[] = [];
 const walk = (nodes: TreeNode[]) => { for (const node of nodes) { if (node.type === "agent") owners.push(node); walk(node.children); } };
 walk(network.tree.value); return owners;
});
// Archived runs are keyed by their owner agent, but in the archive view they render under the
// owning session (the live agent rows are not part of the archived tree).
const archivedRunRows = computed(() => {
  const bySession: Record<string, JobRun[]> = {};
  for (const [agentNodeKey, runs] of Object.entries(ownerRuns.value)) {
    const [deviceId, , sessionId, , agentId] = agentNodeKey.split("/");
    if (!runs.length) continue;
    (bySession[sessionKey(deviceId, sessionId)] ??= []).push(...runs);
    // Remember which live owner agent each archived run belongs to, so the restore action
    // can target the right agent even though the row renders under the session node.
    for (const run of runs)
      runOwners.value[runKey(sessionKey(deviceId, sessionId), run.id)] = {
        deviceId,
        sessionId,
        agentId: Number(agentId),
      };
  }
  return bySession;
});
const runOwners = ref<Record<string, { deviceId: string; sessionId: string; agentId: number }>>({});

// One shared coordinator owns every run fetch: deduped, adaptive, cancellable. Components never
// run their own timers, so terminal runs and collapsed trees generate no recurring requests.
const ownerSubscriptions = new Map<string, () => void>();
function subscribeOwner(nodeKey: string, owner: TreeNode) {
 if (owner.type !== "agent" || ownerSubscriptions.has(nodeKey)) return;
 ownerSubscriptions.set(
  nodeKey,
  watchOwnerRuns(
   { deviceId: owner.deviceId, sessionId: owner.sessionId, agentId: owner.agent.id },
   {
    onRuns: runs => { ownerRuns.value[nodeKey] = runs; },
    visible: () => layout.tree || ui.drawer,
    online: () => isOnline(owner),
    archived: () => showArchived.value,
   },
  ),
 );
}
watch(pollingOwners, owners => {
 const keys = new Set(owners.map(owner => owner.key));
 for (const key of Object.keys(ownerRuns.value)) if (!keys.has(key)) { delete ownerRuns.value[key]; ownerSubscriptions.get(key)?.(); ownerSubscriptions.delete(key); }
 for (const owner of owners) subscribeOwner(owner.key, owner);
});
onMounted(() => { for (const owner of pollingOwners.value) subscribeOwner(owner.key, owner); });
onUnmounted(() => { for (const stop of ownerSubscriptions.values()) stop(); ownerSubscriptions.clear(); });
// Network refreshes, reconnects and tab visibility all reconcile through the coordinator.
watch([network.devices, streamState, showArchived], () => reconcileOwnerRuns());
const hasChildren = (node: TreeNode) => node.children.length > 0 || (!showArchived.value && (jobCounts.value[node.key] ?? 0) > 0);
/** Does this run own worker conversations in the tree (so it is a parent row)? */
const runWorkers = (node: TreeNode, run: JobRun) =>
 node.type === "agent" && node.children.some(c => c.type === "agent" && (c.agent.ownerTaskId === run.id || c.agent.id === run.childConversationId));

type Row = SidebarRow;
/** Which agent's run catalog does this run row belong to? Live rows use their node; archive-view
 * rows render under the session and resolve through the owner map built from the coordinator. */
const rowTarget = (row: Row) =>
  row.node.type === "agent"
    ? { deviceId: row.node.deviceId, sessionId: row.node.sessionId, agentId: row.node.agent.id }
    : runOwners.value[row.key];
const rows = computed(() => {
 // issue 148: active-only is a pure presentation filter on the shown tree; archive view ignores it.
 const shown = showActiveOnly.value && !showArchived.value
  ? activeOnlyTree(displayTree.value, unreadReplies.value)
  : displayTree.value;
 return sidebarRows(shown, expanded.value, showArchived.value ? archivedRunRows.value : ownerRuns.value);
});
const activeOnlyEmpty = computed(
  () =>
    showActiveOnly.value &&
    !showArchived.value &&
    displayTree.value.length > 0,
);
const focusKey = ref<string>();
const list = ref<HTMLElement>();

const deviceOf = (node: TreeNode) =>
  network.devices.value.find(
    (d) => d.id === (node.type === "device" ? node.device.id : node.deviceId),
  );
const isOnline = (node: TreeNode) => deviceOf(node)?.status === "online";
const isSelected = (node: TreeNode) =>
  (node.type === "device" && overviewDeviceId.value === node.device.id) ||
  (node.type === "agent" &&
    selected.value?.deviceId === node.deviceId &&
    selected.value.sessionId === node.sessionId &&
    selected.value.agentId === node.agent.id);

function navigate(target: { deviceId: string; sessionId: string; agentId: number }) {
  const current = selected.value;
  if (narrow.value && (current?.deviceId !== target.deviceId ||
    current?.sessionId !== target.sessionId || current?.agentId !== target.agentId)) hideInspector();
  select(target, false);
}

function activate(node: TreeNode) {
  focusKey.value = node.key;
  if (node.type === "device") return openDevice(node.device.id);
  if (node.type === "agent")
    return navigate({ deviceId: node.deviceId, sessionId: node.sessionId, agentId: node.agent.id });
  const root = node.session.agents.find((a) => a.kind === "root") ?? node.session.agents[0];
  if (root) navigate({ deviceId: node.deviceId, sessionId: node.session.id, agentId: root.id });
}

async function action(node: TreeNode, name: string) {
  focusKey.value = node.key;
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
  else if (name === "archive-agent")
    ui.dialog = {
      kind: "prompt",
      title: `Archive ${a.name}?`,
      hint: `Stops all of its work, including subagents, and hides it from the tree on ${device.id}. Nothing is deleted; unarchive restores it.`,
      submit: "Archive agent",
      danger: true,
      run: () => archiveAgent(device.id, node.sessionId, a.id),
    };
  else if (name === "unarchive-agent") {
    // A cascade-hidden subagent unarchives through its archived parent.
    const target = a.hiddenByCascade ? (a.ownerAgentId ?? a.parentId) : a.id;
    if (target === undefined) return;
    void attempt(() => unarchiveAgent(device.id, node.sessionId, target));
  }
}

/** Archive one durable run: stops its worker and hides the run; nothing is deleted.
 *  Archive is destructive-ish and irreversible-feeling, so it confirms through the
 *  shared prompt dialog first, like session and agent archive. */
function archiveRun(target: { deviceId: string; sessionId: string; agentId: number }, run: JobRun) {
  ui.dialog = {
    kind: "prompt",
    title: `Archive run “${run.title}”?`,
    hint: "Stops its worker and hides the run from the tree. Nothing is deleted.",
    submit: "Archive run",
    danger: true,
    run: async () => {
      await deviceClient(target.deviceId).agent(target.sessionId, target.agentId).archiveRun(run.id);
      notify("Run archived: its worker was stopped and the run is hidden. Nothing was deleted.");
      reconcileOwnerRuns();
    },
  };
}

/** Restore one archived run from the archive view; its history and worker come back. */
async function restoreRun(target: { deviceId: string; sessionId: string; agentId: number }, run: JobRun) {
  await attempt(() => deviceClient(target.deviceId).agent(target.sessionId, target.agentId).unarchiveRun(run.id));
  notify("Run restored; its history and worker are visible again.");
  reconcileOwnerRuns();
}

function move(delta: number) {
  const i = rows.value.findIndex((r) => r.key === focusKey.value);
  const next = rows.value[Math.max(0, Math.min(rows.value.length - 1, (i < 0 ? 0 : i) + delta))];
  if (!next) return;
  focusKey.value = next.key;
  void nextTick(() =>
    list.value
      ?.querySelector(`[data-key="${CSS.escape(next.key)}"]`)
      ?.scrollIntoView({ block: "nearest" }),
  );
}

watch(focusKey, () => { void nextTick(() => {
 const row = rows.value.find(r => r.key === focusKey.value);
 if (!row) return;
 const element = list.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(row.key)}"]`);
 if (row.job) element?.focus({ preventScroll: true });
 else list.value?.focus();
 element?.scrollIntoView({ block: 'nearest' });
}); });

function focusFirst() {
  focusKey.value ??= rows.value[0]?.key;
}

function keydown(e: KeyboardEvent) {
  const row = rows.value.find((r) => r.key === focusKey.value);
  if (e.key === "Home") focusKey.value = rows.value[0]?.key;
  else if (e.key === "End") focusKey.value = rows.value.at(-1)?.key;
  else if (e.key === "ArrowDown") move(1);
  else if (e.key === "ArrowUp") move(-1);
  else if (e.key === "ArrowRight" && row) {
   if (row.job) {
    // Runs are parents like every other node: ArrowRight expands, then walks into children.
    if (runWorkers(row.node, row.job)) { if (expanded.value.has(row.key)) move(1); else toggle(row.key, true); }
    e.preventDefault(); return;
   }
   if (!hasChildren(row.node)) return;
   if (expanded.value.has(row.node.key)) move(1);
   else toggle(row.node.key, true);
  } else if (e.key === "ArrowLeft" && row) {
   const rowOpen = row.job ? expanded.value.has(row.key) : expanded.value.has(row.node.key);
   if (row.job && runWorkers(row.node, row.job) && rowOpen) toggle(row.key, false);
   else if (!row.job && hasChildren(row.node) && rowOpen) toggle(row.node.key, false);
   else if (row.parent) focusKey.value = row.parent;
  } else if ((e.key === "Enter" || e.key === " ") && row) {
   if (row.job) list.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(row.key)}"]`)?.click();
   else activate(row.node);
  }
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
        <span v-if="showArchived"
          ><Archive :size="16" aria-hidden="true" />Archive ({{ network.devices.value.reduce((total, device) => total + (device.tree?.sessions.length ?? 0), 0) }} sessions)</span
        >
        <span v-else
          ><Network :size="16" />NETWORK
          <span class="network-device-count" :title="`${network.devices.value.length} configured devices`"
            >({{ network.devices.value.filter((d) => d.status === "online").length }} online)</span
          ></span
        >
        <FleetButton variant="icon" icon-only
          v-if="!showArchived"
          type="button"
          :aria-label="showActiveOnly ? 'Show all agents' : 'Show only working or unread agents'"
          :aria-pressed="showActiveOnly"
          :title="showActiveOnly ? 'Show all agents' : 'Show only working or unread agents'"
          @click="((showActiveOnly = !showActiveOnly), undefined)"
        >
          <Activity :size="14" aria-hidden="true" />
        </FleetButton>
        <FleetButton variant="icon" icon-only
          class=""
          type="button"
          :aria-label="showArchived ? 'Show active agents' : 'Show archived agents'"
          :aria-pressed="showArchived"
          :title="showArchived ? 'Show active agents' : 'Show archived agents'"
          @click="((showArchived = !showArchived), undefined)"
        >
          <ArchiveRestore v-if="showArchived" :size="14" aria-hidden="true" /><Archive v-else :size="14" aria-hidden="true" />
        </FleetButton>
        <FleetButton variant="secondary"
          aria-label="Manage devices"
          title="Manage devices"
          ref="manageTrigger"
          class="manage-trigger"
          type="button"
          :aria-expanded="manageOpen"
          aria-haspopup="dialog"
          @click="toggleManagement"
        >
          <Settings2 :size="16" aria-hidden="true" />
        </FleetButton>
        <FleetButton variant="icon" icon-only
          class="panel-toggle"
          aria-label="Collapse network"
          :title="`Collapse network (${panelKeys.tree})`"
          @click="((layout.tree = false), (ui.drawer = false))"
        >
          <PanelLeftClose :size="18" />
        </FleetButton>
      </header>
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
      <div
        ref="list"
        class="tree-list"
        role="tree"
        tabindex="0"
        aria-label="Devices, sessions and agents"
        @keydown="keydown"
        @focus="focusFirst"
      >
        <template v-for="row in rows" :key="row.key">
        <TreeRow v-if="!row.job"
          :node="row.node"
          :has-job-children="!showArchived && !!jobCounts[row.node.key]"
          :depth="row.depth"
          :open="expanded.has(row.node.key)"
          :selected="isSelected(row.node)"
          :focused="focusKey === row.node.key"
          :online="isOnline(row.node)"
          @toggle="toggle(row.node.key)"
          @activate="activate(row.node)"
          @action="action(row.node, $event)"
        />
        <SidebarJobs v-if="row.job" :target="rowTarget(row)" :depth="row.depth" :item="row.job" :open="expanded.has(row.key)" :workers="runWorkers(row.node, row.job)" :online="isOnline(row.node)" :archived="showArchived" :focused="focusKey === row.key" :row-key="row.key" @toggle="toggle(row.key)" @archive="archiveRun(rowTarget(row), row.job)" @restore="restoreRun(rowTarget(row), row.job)" />
        </template>
        <div v-if="!rows.length" class="tree-state">
          <div
            v-if="networkTreeState({ rowCount: rows.length, networkReady, activeOnlyEmpty: activeOnlyEmpty }) === 'loading'"
            class="tree-loading"
            role="status"
          >
            <span>Fetching your fleet…</span>
            <TypingEllipsis />
          </div>
          <p
            v-else-if="networkTreeState({ rowCount: rows.length, networkReady, activeOnlyEmpty: activeOnlyEmpty }) === 'empty'"
            class="hint tree-empty"
          >
            No devices yet. Declare them in <code>fleet-network.yaml</code> (start from
            <code>fleet-network.example.yaml</code>), then run
            <code>npm --prefix apps/fleet-sdk run net -- up &lt;id&gt;</code>.
          </p>
          <p
            v-else-if="networkTreeState({ rowCount: rows.length, networkReady, activeOnlyEmpty: activeOnlyEmpty }) === 'activeOnlyEmpty'"
            class="hint tree-empty"
          >
            No active or unread agents.
          </p>
        </div>
      </div>
      <div class="sidebar-connection" role="status">
        <i :class="{ online: streamState === 'live' }" />{{ streamState === "live" ? "Connected" : "Reconnecting" }}
      </div>
    </template>
    <div v-else class="panel-rail" aria-label="Network (collapsed)">
      <FleetButton variant="icon" icon-only
        class="panel-toggle"
        aria-label="Expand network"
        :title="`Expand network (${panelKeys.tree})`"
        @click="layout.tree = true"
      >
        <PanelLeftOpen :size="18" />
      </FleetButton>
      <FleetButton variant="secondary"
        v-for="d in network.devices.value"
        :key="d.id"
        class="rail-device"
        :title="`${d.id} · ${d.status}`"
        :aria-label="`Show ${d.id}`"
        @click="((layout.tree = true), openDevice(d.id))"
      >
        <DeviceIcon :device="d" :size="20" /><i
          class="dot"
          :class="d.status === 'online' ? 'on' : d.status === 'checking' ? 'chk' : d.status === 'offline' ? 'off' : 'err'"
        />
      </FleetButton>
    </div>
  </aside>
</template>
<style scoped>
.manage-trigger {
  margin: 0;
  flex-shrink: 0;
  padding: 4px 6px;
  font-size: 11px;
}
.network-device-count {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}
.tree-head {
  gap: 6px;
  flex-wrap: wrap;
}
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
