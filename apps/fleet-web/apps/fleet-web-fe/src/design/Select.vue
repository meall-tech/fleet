<script setup lang="ts">
/**
 * Fleet Select primitive (chatcn-pattern, token-styled) (#70 item 3).
 * Native <select> for accessibility; options passed via slot. v-model supported.
 */
defineProps<{ modelValue?: string; label?: string; disabled?: boolean }>();
defineEmits<{ "update:modelValue": [value: string] }>();
</script>

<template>
  <span class="fleet-select">
    <select
      :aria-label="label"
      :disabled="disabled"
      v-bind="$attrs"
      :value="modelValue"
      @change="$emit('update:modelValue', ($event.target as HTMLSelectElement).value)"
    >
      <slot />
    </select>
    <svg class="fleet-select__chevron" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    </svg>
  </span>
</template>

<style>
.fleet-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: var(--control-height-sm);
}
.fleet-select select {
  appearance: none;
  background: var(--elevated);
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--foreground);
  font: inherit;
  font-size: 15px;
  padding: 4px 26px 4px 10px;
  min-height: var(--control-height-sm);
  cursor: pointer;
  transition: border-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}
.fleet-select select:focus-visible {
  outline: none;
  border-color: rgb(var(--accent-rgb) / 0.7);
  box-shadow: var(--ring-soft);
}
.fleet-select select:hover:not(:disabled) {
  border-color: rgb(var(--accent-rgb) / 0.55);
}
.fleet-select__chevron {
  position: absolute;
  right: 7px;
  width: 14px;
  height: 14px;
  color: var(--muted);
  pointer-events: none;
}
</style>
