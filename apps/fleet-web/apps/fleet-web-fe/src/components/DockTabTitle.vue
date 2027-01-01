<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { Activity, Server, X } from "@lucide/vue";
import type { IDockviewPanelHeaderProps } from "dockview-core";
import FleetButton from "../design/Button.vue";
import WorkspaceTabTitle from "./WorkspaceTabTitle.vue";
import { basePanels, panelComponent, panelTitle } from "../client/dock";
import { devicePacks } from "../client/packRuntime";
import { packPanelIcon } from "../design/packIcons";
import { network } from "../client/store";
const props = defineProps<{ params: IDockviewPanelHeaderProps }>();
const title = ref(props.params.api.title ?? "");
const context = ref(props.params.params);
const disposers = [
  props.params.api.onDidTitleChange(e => { title.value = e.title; }),
  props.params.api.onDidParametersChange(e => { context.value = e.params; }),
];
onUnmounted(() => disposers.forEach(d => d.dispose()));
const kind = computed(() => panelComponent(props.params.api.id));
const metadata = computed(() => {
  const p = context.value;
  const device = network.devices.value.find(d => d.id === p.deviceId);
  const session = device?.tree?.sessions.find(s => s.id === p.sessionId);
  const agent = session?.agents.find(a => a.id === Number(p.agentId));
  const custom = kind.value === "pack" ? devicePacks(p.deviceId).find(pack => pack.id === p.packId)?.components.ui.find(c => c.id === p.componentId) : undefined;
  const thing = kind.value === "chat" ? agent?.name ?? `Agent #${p.agentId}`
    : custom?.title ?? p.label ?? (kind.value === "jobrun" ? `Run #${p.runId}` : panelTitle(p.panelId ?? props.params.api.id));
  const icon = kind.value === "jobrun" ? Activity : kind.value === "device" ? Server
    : kind.value === "pack" ? packPanelIcon(custom?.icon) : basePanels.find(panel => panel.id === kind.value)?.icon;
  const displayThing = !["chat", "device"].includes(kind.value) && p.agentId ? `${thing} · ${agent?.name ?? `Agent #${p.agentId}`}` : thing;
  const path = [device?.name ?? p.deviceId, p.sessionId ? session?.name ?? "Session" : undefined, displayThing].filter(Boolean).join(" > ");
  return { thing: displayThing, icon: kind.value === "chat" ? undefined : icon, path };
});
// Keep accessibility labels, overflow entries and serialized titles in sync,
// including tabs whose panel bodies have not mounted yet.
watch(() => metadata.value.path, path => {
  if (path && props.params.api.title !== path) props.params.api.setTitle(path);
}, { immediate: true });
</script>

<template>
  <div class="fleet-tab-content" :title="metadata.path || title">
    <WorkspaceTabTitle :device-id="context.deviceId" :session-id="context.sessionId" :agent-id="Number(context.agentId)"
      :title="metadata.thing" :icon="metadata.icon" />
    <FleetButton variant="icon" icon-only class="dv-default-tab-action" :aria-label="`Close ${metadata.path || title}`"
      @pointerdown.stop @click.stop="params.api.close()"><X :size="14" /></FleetButton>
  </div>
</template>
