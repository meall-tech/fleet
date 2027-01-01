<script setup lang="ts">
import { computed } from "vue";
import type { ToolCallView } from "@sdk/transcript";
import { toolInputPreview, toolErrorPreview } from "../client/toolPreview";
const props = defineProps<{ call: ToolCallView }>();
const input = computed(() => toolInputPreview(props.call.name, props.call.args));
const error = computed(() => toolErrorPreview(props.call));
</script>
<template>
  <span v-if="input || error" class="tool-preview">
    <code v-if="input" class="tool-preview-input" :class="{ 'tool-preview-command': call.name === 'bash' }">{{ input }}</code>
    <span v-if="error" class="tool-preview-error">{{ error }}</span>
  </span>
</template>
