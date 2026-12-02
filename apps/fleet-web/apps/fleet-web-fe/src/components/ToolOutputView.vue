<script setup lang="ts">
import { computed } from "vue";
import JsonView from "./JsonView.vue";
import HarnessMessage from "./HarnessMessage.vue";
import { parseHarnessMessage } from "../client/toolOutput";

const props = defineProps<{ text: string; variant?: "json" | "plain" }>();
const harness = computed(() => parseHarnessMessage(props.text ?? ""));
</script>
<template>
  <template v-if="harness">
    <HarnessMessage :level="harness.level" :message="harness.message" />
    <JsonView v-if="variant !== 'plain' && harness.remainder.trim()" :text="harness.remainder" />
    <pre v-else-if="variant === 'plain' && harness.remainder.trim()">{{ harness.remainder }}</pre>
  </template>
  <template v-else-if="variant === 'plain'"><pre>{{ text }}</pre></template>
  <JsonView v-else :text="text" />
</template>
