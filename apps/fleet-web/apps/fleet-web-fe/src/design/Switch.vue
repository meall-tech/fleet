<script setup lang="ts">
/**
 * Fleet Switch primitive (chatcn-pattern, token-styled) (#70 item 3).
 * Accessible checkbox-styled toggle; v-model supported.
 */
defineProps<{ modelValue: boolean; label?: string; disabled?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();
</script>

<template>
  <button
    class="fleet-switch"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="label"
    :disabled="disabled"
    @click="emit('update:modelValue', !modelValue)"
  >
    <span class="fleet-switch__track" :class="{ on: modelValue }"><i /></span>
    <span v-if="$slots.default" class="fleet-switch__label"><slot /></span>
  </button>
</template>

<style>
.fleet-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: none;
  border: 0;
  padding: 0;
  cursor: pointer;
  color: inherit;
  font: inherit;
  font-size: 15px;
}
.fleet-switch:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.fleet-switch__track {
  width: 34px;
  height: 20px;
  border-radius: 999px;
  background: var(--neutral-fill);
  border: 1px solid var(--line);
  position: relative;
  flex-shrink: 0;
  transition: background var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard);
}
.fleet-switch__track i {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 100%;
  background: var(--foreground);
  transition: transform var(--duration-fast) var(--ease-standard),
    background var(--duration-fast) var(--ease-standard);
}
.fleet-switch__track.on {
  background: var(--accent);
  border-color: var(--accent);
}
.fleet-switch__track.on i {
  transform: translateX(14px);
  background: var(--on-accent);
}
.fleet-switch:focus-visible .fleet-switch__track {
  outline: var(--focus-ring);
  outline-offset: var(--ring-offset);
}
.fleet-switch__label {
  color: var(--foreground);
}
</style>
