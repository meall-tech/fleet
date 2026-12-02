<script setup lang="ts">
/**
 * Fleet Input primitive (chatcn-pattern, token-styled) (#70 item 3).
 * Renders a native input with the shared field treatment; v-model supported.
 */
defineProps<{ type?: string; modelValue?: string | number; placeholder?: string; invalid?: boolean }>();
defineEmits<{ "update:modelValue": [value: string] }>();
</script>

<template>
  <input
    class="fleet-input"
    :class="{ 'fleet-input--invalid': invalid }"
    :type="type ?? 'text'"
    :value="modelValue"
    :placeholder="placeholder"
    v-bind="$attrs"
    @input="$emit('update:modelValue', ($event.target as HTMLInputElement).value)"
  />
</template>

<style>
.fleet-input {
  background: var(--elevated);
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--foreground);
  padding: 7px 11px;
  min-height: var(--control-height);
  font: inherit;
  transition: border-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}
.fleet-input:focus-visible {
  outline: none;
  border-color: rgb(var(--accent-rgb) / 0.7);
  box-shadow: var(--ring-soft);
}
.fleet-input--invalid {
  border-color: var(--danger);
}
</style>
