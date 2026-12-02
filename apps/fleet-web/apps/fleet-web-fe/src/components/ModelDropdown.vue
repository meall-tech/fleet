<script setup lang="ts">
/**
 * Inline composer model selector (#70 item 5).
 *
 * Styled exactly like the queue-mode (Follow-up/Steer) select in Composer.vue
 * and positioned next to it. Selecting a model applies immediately through the
 * same configure flow as the models dialog (which stays available for the
 * full, searchable list).
 */
import { computed } from "vue";
import { ChevronDown } from "@lucide/vue";
import type { ModelInfo } from "@sdk/api";
import { agentHandle, attempt, currentModel, icon, models, notify, refreshDetail } from "../client/store";

const currentModelId = computed(() => {
  const m = currentModel.value;
  return m ? `${m.provider}/${m.id}` : "";
});

async function choose(value: string) {
  const [provider, modelId] = value.split("/");
  const m = models.value.find((x) => x.provider === provider && x.id === modelId) as
    | ModelInfo
    | undefined;
  if (!m || !agentHandle.value) return;
  const done = await attempt(() =>
    agentHandle.value!.configure({ model: { provider: m.provider, modelId: m.id } }),
  );
  if (done) {
    await refreshDetail();
    notify("Model saved. Used on the next turn.");
  }
}
</script>

<template>
  <div
    class="queue-mode model-select"
    :style="{ '--mode-width': currentModel ? `${currentModel.name.length + 2}ch` : '14ch' }"
  >
    <select
      data-testid="composer-model-select"
      aria-label="Choose model"
      title="Model used on the next turn. Full list lives in the Session tab."
      :value="currentModelId"
      :disabled="!models.length"
      @change="choose(($event.target as HTMLSelectElement).value)"
    >
      <option v-if="!currentModel" value="">Model unavailable</option>
      <option v-for="m in models" :key="`${m.provider}/${m.id}`" :value="`${m.provider}/${m.id}`">
        {{ m.name }}
      </option>
    </select>
    <img v-if="currentModel" :src="icon(currentModel.id)" alt="" />
    <ChevronDown :size="24" aria-hidden="true" />
  </div>
</template>

<style>
.model-select img {
  width: 17px;
  height: 17px;
  object-fit: contain;
  pointer-events: none;
}
.model-select select {
  padding-left: 30px;
}
.model-select img {
  position: absolute;
  left: 8px;
}
</style>
