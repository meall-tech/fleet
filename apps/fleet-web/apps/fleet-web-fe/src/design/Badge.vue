<script setup lang="ts">
/** Fleet Badge primitive (chatcn-pattern, token-styled) (#70 item 3). */
defineProps<{ tone?: "neutral" | "accent" | "success" | "warn" | "danger" }>();
</script>

<template>
  <span class="fleet-badge" :class="`fleet-badge--${tone ?? 'neutral'}`"><slot /></span>
</template>

<style>
.fleet-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  border: 1px solid rgb(var(--border-rgb) / 0.6);
  color: var(--secondary);
  background: var(--elevated);
}
.fleet-badge--accent {
  color: var(--accent);
  background: rgb(var(--accent-rgb) / 0.12);
  border-color: rgb(var(--accent-rgb) / 0.3);
}
.fleet-badge--success {
  color: rgb(var(--success-rgb));
  background: rgb(var(--success-rgb) / 0.12);
  border-color: rgb(var(--success-rgb) / 0.3);
}
.fleet-badge--warn {
  color: var(--warn);
  background: rgb(var(--warn-rgb) / 0.12);
  border-color: rgb(var(--warn-rgb) / 0.3);
}
.fleet-badge--danger {
  color: var(--danger);
  background: rgb(var(--danger-rgb) / 0.12);
  border-color: rgb(var(--danger-rgb) / 0.3);
}
</style>
