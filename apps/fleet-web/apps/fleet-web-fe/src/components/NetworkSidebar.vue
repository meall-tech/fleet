<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Network, PanelLeftOpen, PanelLeftClose, ListTree, Archive, Activity } from "@lucide/vue";
import DeviceIcon from "./DeviceIcon.vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";
import { sessionKey, type TreeNode } from "@sdk/models";
import type { JobRun } from "@sdk/jobs";
import SidebarJobs from "./SidebarJobs.vue";
import { sidebarRows, runKey, activeOnlyTree, type SidebarRow } from "../client/sidebar-rows";
import TreeRow from "./TreeRow.vue";
import { deviceClient, hub } from "../client/hub";
import { watchOwnerRuns, reconcileOwnerRuns } from "../client/run-coordinator";
import { streamState, networkReady } from "../client/store";
import { networkTreeState } from "../client/tree-states";
import {
  attempt,
  hideInspector,
  toggleTree,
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
const networkViews = [
  { id: "everything", title: "Everything", description: "All non-archived agents", icon: ListTree },
  { id: "active", title: "Active", description: "Working or unread agents", icon: Activity },
  { id: "archive", title: "Archive", description: "Archived agents and runs", icon: Archive },
] as const;
type NetworkView = typeof networkViews[number]["id"];
const networkView = computed<NetworkView>(() => showArchived.value ? "archive" : showActiveOnly.value ? "active" : "everything");
const viewSwitcher = ref<HTMLElement>();
const sidebarRoot = ref<HTMLElement>();
async function toggleNetworkVisibility() {
  toggleTree();
  await nextTick();
  sidebarRoot.value?.querySelector<HTMLButtonElement>(layout.tree ? ".network-collapse" : ".panel-rail .panel-toggle")?.focus();
}
function chooseNetworkView(view: NetworkView) {
  showActiveOnly.value = view === "active";
  showArchived.value = view === "archive";
}
function navigateViews(event: KeyboardEvent) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const current = networkViews.findIndex(view => view.id === networkView.value);
  const index = event.key === "Home" ? 0 : event.key === "End" ? networkViews.length - 1
    : (current + (event.key === "ArrowRight" ? 1 : -1) + networkViews.length) % networkViews.length;
  chooseNetworkView(networkViews[index].id);
  void nextTick(() => viewSwitcher.value?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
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
    ref="sidebarRoot"
    class="network-sidebar"
    :class="{ open: ui.drawer, collapsed: !layout.tree && !ui.drawer }"
    aria-label="Network"
  >
    <template v-if="layout.tree || ui.drawer">
      <header class="tree-head">
        <div class="network-heading">
          <span><Network :size="16" />NETWORK
            <span class="network-device-count" :title="`${network.devices.value.length} configured devices`">({{ network.devices.value.filter(d => d.status === 'online').length }} online)</span>
          </span>
          <FleetButton v-if="!narrow" variant="icon" icon-only class="panel-toggle network-collapse"
            aria-label="Collapse network" :title="`Collapse network (${panelKeys.tree})`" :aria-expanded="true" @click="toggleNetworkVisibility()">
            <PanelLeftClose :size="17" />
          </FleetButton>
        </div>
        <div ref="viewSwitcher" class="network-header-actions network-view-switcher" role="radiogroup" aria-label="Network views" @keydown="navigateViews">
          <FleetButton v-for="view in networkViews" :key="view.id" variant="ghost" type="button" role="radio"
            :aria-label="view.title" :title="view.description" :aria-checked="networkView === view.id" :tabindex="networkView === view.id ? 0 : -1"
            @click="chooseNetworkView(view.id)">
            <component :is="view.icon" :size="15" aria-hidden="true" /><span>{{ view.title }}</span>
          </FleetButton>
        </div>
      </header>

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
        @click="toggleNetworkVisibility()"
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
.network-device-count {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}
.tree-head {
  gap: 6px;
  flex-wrap: wrap;
}
</style>
