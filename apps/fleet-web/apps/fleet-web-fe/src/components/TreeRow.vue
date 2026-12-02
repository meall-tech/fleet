<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed } from "vue";
import {
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  FolderOpen,
  GitFork,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Archive,
  ArchiveRestore,
} from "@lucide/vue";
import DeviceIcon from "./DeviceIcon.vue";
import type { TreeNode } from "@sdk/models";
import { ago, showArchived, archivedCount, unreadReplies, replyKey } from "../client/store";

import { inputAttention, inputSessionKey } from "../client/input-attention";
const needsInput = computed(() => {
  if (showArchived.value) return false;
 const n = props.node;
 if (n.type === "device") return false;
 const ids = inputAttention.value[inputSessionKey(n.deviceId, n.type === "session" ? n.session.id : n.sessionId)] ?? [];
 return n.type === "session" ? ids.length > 0 : ids.includes(String(n.agent.id));
});
const props = defineProps<{
  node: TreeNode;
  hasJobChildren?: boolean;
  depth: number;
  open: boolean;
  selected: boolean;
  focused: boolean;
  online: boolean;
}>();
const emit = defineEmits<{ toggle: []; activate: []; action: [name: string] }>();

const hasChildren = computed(() => props.node.children.length > 0 || props.hasJobChildren);
const device = computed(() => (props.node.type === "device" ? props.node.device : undefined));
const session = computed(() => (props.node.type === "session" ? props.node.session : undefined));
const agent = computed(() => (props.node.type === "agent" ? props.node.agent : undefined));
const background = computed(() => showArchived.value ? 0 : session.value
  ? session.value.agents.reduce((n, a) => n + a.background, 0)
  : (agent.value?.background ?? 0),
);
const archivedN = computed(() =>
  session.value && props.node.type === "session" ? archivedCount(props.node.deviceId, session.value.id) : 0,
);
const busy = computed(() => !showArchived.value && (session.value?.busy || agent.value?.busy));
const statusText = computed(() => {
  const d = device.value;
  if (!d) return "";
  const count = d.tree?.sessions.length ?? 0;
  switch (d.status) {
    case "online":
      return `${count} session${count === 1 ? "" : "s"}`;
    case "paused":
      return "Paused";
    case "checking":
      return "checking…";
    case "unauthorized":
      return d.hasToken ? "token rejected" : "no token";
    case "mismatch":
      return "identity changed";
    case "incompatible":
      return "incompatible";
    default:
      return `offline · ${ago(d.lastSeenAt)}`;
  }
});
const dot = computed(() => {
  const s = device.value?.status;
  return s === "online" ? "on" : s === "checking" ? "chk" : s === "offline" ? "off" : "err";
});
const label = computed(() => device.value?.id ?? session.value?.name ?? agent.value?.name ?? "");
const title = computed(() => {
  if (device.value)
    return `${device.value.name} · ${device.value.url}${device.value.error ? `\n${device.value.error}` : ""}`;
  if (session.value) return `${session.value.name}\n${session.value.cwd}`;
  const a = agent.value!;
  const archivedSuffix = a.hiddenByCascade ? "\nHidden because its parent agent is archived" : a.archived ? "\nArchived; nothing was deleted" : "";
  return ((a.kind === "fork"
    ? `Fork of agent #${a.parentId} at entry #${a.forkedAt}`
    : a.kind === "subagent"
      ? `Subagent owned by agent #${a.ownerAgentId}`
      : "Root agent") + archivedSuffix);
});
</script>

<template>
  <div
    class="tree-row"
    :class="[node.type, { needsInput, sel: selected, focus: focused, stale: node.stale }]"
    :style="{ '--depth': depth }"
    role="treeitem"
    :aria-level="depth + 1"
    :aria-expanded="hasChildren ? open : undefined"
    :aria-selected="selected"
    :data-key="node.key"
    :title="title"
    @click="emit('activate')"
  >
    <FleetButton variant="secondary"
      v-if="hasChildren"
      class="chev"
      tabindex="-1"
      :aria-label="open ? `Collapse ${label}` : `Expand ${label}`"
      @click.stop="emit('toggle')"
    >
      <ChevronDown v-if="open" :size="16" /><ChevronRight v-else :size="16" />
    </FleetButton>
    <span v-else class="chev" />
    <template v-if="device">
      <i class="dot" :class="dot" />
      <DeviceIcon :device="device" :size="16" />
      <b class="name">{{ label }}</b>
      <span class="badge">{{ device.kind }}</span>
      <span class="meta" :class="{ err: dot === 'err' }">{{ statusText }}</span>
      <span class="acts" @click.stop>
        <FleetButton variant="icon" icon-only
          class=""
          :disabled="!online"
          :aria-label="`New session on ${label}`"
          title="New session on this device"
          @click="emit('action', 'new-session')"
        >
          <Plus :size="16" /></FleetButton>
        ><FleetButton variant="icon" icon-only
          class=""
          :aria-label="`Check ${label}`"
          title="Check connection now"
          @click="emit('action', 'check')"
        >
          <RefreshCw :size="16" />
        </FleetButton>
      </span>
    </template>
    <template v-else-if="session">
      <FolderOpen class="ico" :size="16" />
      <b class="name">{{ label }}</b>
      <span class="path">…/{{ session.cwd.split("/").filter(Boolean).at(-1) }}</span>
      <span v-if="showArchived && !hasChildren" class="meta">No archived agents</span>
      <span v-else-if="!showArchived && archivedN" class="meta" :title="`${archivedN} archived agent(s); toggle Archived to see them`"
        >⌫ {{ archivedN }} archived</span
      >
      <i v-if="busy" class="dot work" title="Working" />
      <span v-if="!showArchived && background" class="bg-count" :title="`${background} background task(s)`"
        ><i class="dot bg" />{{ background }} bg</span
      >
      <span class="acts" @click.stop>
        <FleetButton variant="icon" icon-only
          class=""
          :disabled="!online"
          :aria-label="`New agent in ${label}`"
          title="New agent in this session"
          @click="emit('action', 'new-agent')"
        >
          <Plus :size="16" /></FleetButton>
        ><FleetButton variant="icon" icon-only
          class=""
          :disabled="!online"
          :aria-label="`Rename session ${label}`"
          title="Rename session"
          @click="emit('action', 'rename')"
        >
          <Pencil :size="16" /></FleetButton>
        ><FleetButton variant="icon" icon-only
          class=""
          :disabled="!online"
          :aria-label="`Archive session ${label}`"
          title="Archive session"
          @click="emit('action', 'archive')"
        >
          <Archive :size="16" />
        </FleetButton>
      </span>
    </template>
    <template v-else-if="agent">
      <GitFork v-if="agent.kind === 'fork'" class="ico" :size="16" />
      <CornerDownRight v-else-if="agent.kind === 'subagent'" class="ico" :size="16" />
      <MessageSquare v-else class="ico root" :size="16" />
      <span class="name">{{ label }}</span>
      <span v-if="agent.kind === 'fork' && agent.forkedAt !== undefined" class="meta"
        >@ #{{ agent.forkedAt }}</span
      >
      <span v-if="!showArchived && node.type === 'agent' && !busy && !needsInput && unreadReplies.has(replyKey(node.deviceId, node.sessionId, agent.id))" role="img" aria-label="Unread completed reply" title="Unread completed reply" style="color: var(--accent)">✓</span>
      <i v-if="busy" class="dot work" title="Working" />
      <span v-if="!showArchived && background" class="bg-count" :title="`${background} background task(s)`"
        ><i class="dot bg" />{{ background }}</span
      >
      <span class="acts" @click.stop>
        <FleetButton variant="icon" icon-only
          v-if="agent.archived || agent.hiddenByCascade"
          class=""
          :disabled="!online"
          :aria-label="`Unarchive agent ${label}`"
          :title="agent.hiddenByCascade ? 'Unarchive the archived parent agent' : 'Unarchive agent (nothing was deleted)'"
          @click="emit('action', 'unarchive-agent')"
        >
          <ArchiveRestore :size="16" />
        </FleetButton>
        <FleetButton variant="icon" icon-only
          v-else
          class=""
          :disabled="!online"
          :aria-label="`Archive agent ${label}`"
          title="Archive agent (stops its work, hides it, deletes nothing)"
          @click="emit('action', 'archive-agent')"
        >
          <Archive :size="16" />
        </FleetButton>
        <FleetButton variant="icon" icon-only
          class=""
          :disabled="!online"
          :aria-label="`Rename agent ${label}`"
          title="Rename agent"
          @click="emit('action', 'rename')"
        >
          <Pencil :size="16" />
        </FleetButton>
      </span>
    </template>
  </div>
</template>

<style scoped>
.tree-row.needsInput { color: var(--warn-strong); background: rgb(var(--warn-rgb) / 0.08); }
</style>
