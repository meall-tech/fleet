<script setup lang="ts">
import { jsonTokens } from "../client/jsonPresentation";
defineProps<{ modelValue: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [string] }>();
</script>
<template>
  <p v-if="modelValue.length > 20000" role="status">
    Large draft: highlighting disabled above 20,000 characters; full text remains editable.
  </p>
  <div class="editor">
    <pre
      aria-hidden="true"
    ><template v-if="modelValue.length > 20000">{{ modelValue }}</template><span v-for="(token,i) in modelValue.length <= 20000 ? jsonTokens(modelValue) : []" :key="i" :class="token.type">{{ token.text }}</span>{{ '\n' }}</pre>
    <textarea
      aria-label="App State JSON"
      spellcheck="false"
      :disabled="disabled"
      :value="modelValue"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    />
  </div>
</template>
<style scoped>
.editor {
  position: relative;
  border: 1px solid var(--border);
  border-radius: 6px;
  margin: 1rem 0;
  max-height: 32rem;
  overflow: auto;
  min-height: 16rem;
}
.editor pre,
.editor textarea {
  box-sizing: border-box;
  margin: 0;
  padding: 12px;
  font: 14px/1.5 monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  width: 100%;
  border: 0;
}
.editor textarea {
  position: absolute;
  inset: 0;
  height: 100%;
  resize: none;
  color: transparent;
  background: transparent;
  caret-color: var(--text-primary, currentColor);
  overflow: hidden;
}
.string {
  color: var(--accent);
}
.literal {
  font-weight: bold;
}
</style>
