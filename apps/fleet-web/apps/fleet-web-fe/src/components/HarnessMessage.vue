<script setup lang="ts">
import { computed } from "vue";
import { CircleX, TriangleAlert, Info } from "@lucide/vue";
import type { HarnessLevel } from "../client/toolOutput";

const props = defineProps<{ level: HarnessLevel; message: string }>();
const icon = computed(() =>
  props.level === "error" ? CircleX : props.level === "warning" ? TriangleAlert : Info,
);
</script>
<template>
  <div class="harness-message" :class="`harness-${level}`" role="status">
    <component :is="icon" :size="16" aria-hidden="true" />
    <span class="harness-text">{{ message }}</span>
  </div>
</template>
<style scoped>
.harness-message {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  padding: 0.45rem 0.6rem;
  border: 1px solid var(--border);
  border-left: 3px solid var(--info);
  border-radius: 6px;
  background: color-mix(in srgb, var(--info) 8%, transparent);
  margin: 0.3rem 0;
  min-width: 0;
}
.harness-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.harness-error {
  border-left-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}
.harness-error :deep(svg),
.harness-error .harness-text {
  color: var(--danger);
}
.harness-warning {
  border-left-color: var(--warn);
  background: color-mix(in srgb, var(--warn) 10%, transparent);
}
.harness-warning :deep(svg),
.harness-warning .harness-text {
  color: var(--warn);
}
.harness-info :deep(svg) {
  color: var(--info);
}
</style>
