<script setup lang="ts">
import { computed } from "vue";
import { defaultCompaction } from "@sdk/api";
import FleetButton from "../design/Button.vue";
import { useChat } from "../client/chat";
import { createUsage, contextProgress } from "../client/contextUsage";
import { showInspector } from "../client/store";
const { agentState, currentModel, sessionSummary, usage, detail } = useChat();
const used = createUsage(agentState);
const settings = computed(() => sessionSummary.value?.compaction ?? defaultCompaction(currentModel.value?.contextWindow ?? 0));
const progress = computed(() => contextProgress(used.value, currentModel.value?.contextWindow ?? 0, settings.value));
const label = computed(() => !progress.value.available ? "Context unavailable" : `${progress.value.percent}% ${settings.value.enabled ? 'to compaction' : 'of usable context'}`);
const description = computed(() => !progress.value.available ? "Context size unavailable" :
  `${used.value.toLocaleString()} tokens used. 100% of the bar = reserve boundary (${progress.value.wait.toLocaleString()} tokens). ${settings.value.enabled ? `Next compaction at ${progress.value.next.toLocaleString()} tokens${progress.value.auto !== undefined ? ' (background)' : ''}.` : 'Automatic compaction is off.'}`);
</script>

<template>
  <FleetButton variant="ghost" id="composer-context-shortcut" type="button" aria-label="Open Session context and usage" :title="description" @click="showInspector('session')">
    <span class="composer-context-meter" role="meter" aria-label="Context before reserve" :aria-valuenow="progress.fill" aria-valuemin="0" aria-valuemax="100" :aria-valuetext="description">
      <span class="composer-context-fill" :style="{ width: `${progress.fill}%` }" />
      <span v-if="progress.auto !== undefined" class="composer-context-auto" :style="{ left: `${progress.auto}%` }" aria-hidden="true" />
    </span>
    <span class="context-info">{{ agentState.compactions.length ? 'Compacting · ' : '' }}{{ label }} · ${{ usage.cost.toFixed(4) }} · {{ detail?.tools.length ?? 0 }} tools</span>
  </FleetButton>
</template>
