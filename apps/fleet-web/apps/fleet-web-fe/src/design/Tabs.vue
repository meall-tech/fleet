<script setup lang="ts">
/**
 * Fleet Tabs primitive (chatcn-pattern) (#70 item 3).
 * Controlled tabs: parent owns the active id; renders the tablist/aria wiring.
 */
const props = defineProps<{ tabs: Array<{ id: string; label: string; badge?: number | string }>; active: string; label?: string }>();
const emit = defineEmits<{ select: [id: string] }>();
function onKeydown(e: KeyboardEvent) {
  const ids = props.tabs.map((t) => t.id);
  const i = ids.indexOf(props.active);
  let next = -1;
  if (e.key === "ArrowRight") next = (i + 1) % ids.length;
  else if (e.key === "ArrowLeft") next = (i - 1 + ids.length) % ids.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = ids.length - 1;
  if (next >= 0) {
    e.preventDefault();
    (e.currentTarget as HTMLElement)
      .querySelector<HTMLElement>(`[role="tab"][data-tab-id="${ids[next]}"]`)
      ?.focus();
    emit("select", ids[next]!);
  }
}
</script>

<template>
  <div class="fleet-tabs" role="tablist" :aria-label="label ?? 'Tabs'" @keydown="onKeydown">
    <button
      v-for="t in tabs"
      :key="t.id"
      class="fleet-tab"
      role="tab"
      :data-tab-id="t.id"
      :aria-selected="t.id === active"
      :tabindex="t.id === active ? 0 : -1"
      :class="{ active: t.id === active }"
      @click="emit('select', t.id)"
    >
      {{ t.label }}<span v-if="t.badge !== undefined" class="fleet-tab__badge">{{ t.badge }}</span>
    </button>
  </div>
</template>

<style>
.fleet-tabs {
  display: flex;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
}
.fleet-tabs::-webkit-scrollbar {
  display: none;
}
.fleet-tab {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--duration-fast) var(--ease-standard),
    background var(--duration-fast) var(--ease-standard);
}
.fleet-tab:hover:not(.active) {
  color: var(--foreground);
  background: var(--hover);
}
.fleet-tab.active {
  background: rgb(var(--accent-rgb) / 0.14);
  color: var(--accent);
  font-weight: 600;
}
.fleet-tab:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--ring-offset);
}
.fleet-tab__badge {
  min-width: 17px;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgb(var(--accent-rgb) / 0.18);
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  line-height: 15px;
}
</style>
