<script setup lang="ts">
/**
 * Fleet Card primitive (chatcn-pattern, token-styled) (#70 item 3).
 * Surface container with shared border, radius and elevation.
 */
defineProps<{ interactive?: boolean; tone?: "default" | "accent" | "danger" }>();
</script>

<template>
  <div
    class="fleet-card"
    :class="[`fleet-card--${tone ?? 'default'}`, { 'fleet-card--interactive': interactive }]"
  >
    <slot />
  </div>
</template>

<style>
.fleet-card {
  background: var(--elevated);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 12px;
  transition: border-color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}
.fleet-card--accent {
  border-left: 3px solid var(--accent);
}
.fleet-card--danger {
  border-left: 3px solid var(--danger);
}
.fleet-card--interactive:hover {
  border-color: rgb(var(--accent-rgb) / 0.55);
  box-shadow: var(--shadow-1);
}
</style>
