<script setup lang="ts">
// The full context lives in the tab; headers show only the active item.
import { computed, type Component } from "vue";
import { CornerDownRight, GitFork, MessageSquare } from "@lucide/vue";
import { useChat } from "../client/chat";
const props = defineProps<{ panelTitle?: string; panelIcon?: Component }>();
const { agentSummary, target } = useChat();
const title = computed(() => props.panelTitle ?? agentSummary.value?.name ?? `Agent #${target.value?.agentId ?? ""}`);
const icon = computed(() => props.panelIcon ?? (agentSummary.value?.kind === "fork" ? GitFork
  : agentSummary.value?.kind === "subagent" ? CornerDownRight : MessageSquare));
</script>

<template>
  <div class="conversation-lineage conversation-heading" :class="{ 'panel-crumb': panelTitle }" :title="title" aria-current="page">
    <component :is="icon" :size="17" aria-hidden="true" />
    <span class="active-item-title">{{ title }}</span>
  </div>
</template>
