<script setup lang="ts">
import { computed, type Component } from "vue";
import { CornerDownRight, FolderOpen, GitFork, MessageSquare } from "@lucide/vue";
import { network } from "../client/store";
import DeviceIcon from "./DeviceIcon.vue";
const props = defineProps<{ deviceId?: string; sessionId?: string; agentId?: number; title?: string; icon?: Component }>();
const device = computed(() => network.devices.value.find(d => d.id === props.deviceId));
const session = computed(() => device.value?.tree?.sessions.find(s => s.id === props.sessionId));
const agent = computed(() => session.value?.agents.find(a => a.id === props.agentId));
const thing = computed(() => props.title ?? agent.value?.name ?? `Agent #${props.agentId}`);
const thingIcon = computed(() => props.icon ?? (agent.value?.kind === "fork" ? GitFork
  : agent.value?.kind === "subagent" ? CornerDownRight : MessageSquare));
</script>

<template>
  <span class="workspace-tab-title" aria-hidden="true">
    <span v-if="deviceId" class="tab-context-segment"><DeviceIcon :device="device" :size="14" /><span>{{ device?.name ?? deviceId }}</span></span>
    <template v-if="sessionId">
      <span class="tab-context-segment"><FolderOpen :size="14" /><span>{{ session?.name ?? 'Session' }}</span></span>
    </template>
    <span class="tab-context-segment tab-active-segment"><component :is="thingIcon" :size="14" /><span>{{ thing }}</span></span>
  </span>
</template>
