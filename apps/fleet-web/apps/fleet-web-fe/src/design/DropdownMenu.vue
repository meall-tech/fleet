<script setup lang="ts">
/**
 * Fleet DropdownMenu primitive (chatcn-pattern) (#70 item 3).
 *
 * Trigger slot + overlay menu with Escape/outside-click dismissal, focus
 * return, and content projection for menu items (buttons of any variant).
 */
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";

const emit = defineEmits<{ "update:open": [open: boolean] }>();
const props = defineProps<{ label?: string; align?: "start" | "end" }>();

const open = ref(false);
const root = ref<HTMLElement>();
const trigger = ref<HTMLElement>();
let returnFocus: HTMLElement | null = null;

function setOpen(next: boolean) {
  open.value = next;
  emit("update:open", next);
  if (next) {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void nextTick(() => root.value?.querySelector<HTMLElement>("[data-menuitem]")?.focus());
  } else {
    void nextTick(() => returnFocus?.focus());
    returnFocus = null;
  }
}
defineExpose({ open, setOpen });

function onPointerDown(e: PointerEvent) {
  if (open.value && !root.value?.contains(e.target as Node)) setOpen(false);
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && open.value) {
    e.stopPropagation();
    setOpen(false);
  }
}
onMounted(() => {
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeydown, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onPointerDown, true);
  document.removeEventListener("keydown", onKeydown, true);
});
</script>

<template>
  <div ref="root" class="fleet-dropdown">
    <div class="fleet-dropdown__trigger" @click="setOpen(!open)">
      <slot name="trigger" />
    </div>
    <div
      v-if="open"
      class="fleet-dropdown__menu"
      :class="`fleet-dropdown__menu--${align ?? 'start'}`"
      role="menu"
      :aria-label="label"
      @click="setOpen(false)"
    >
      <slot />
    </div>
  </div>
</template>

<style>
.fleet-dropdown {
  position: relative;
  display: inline-flex;
}
.fleet-dropdown__menu {
  position: absolute;
  top: calc(100% + 6px);
  min-width: 200px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  padding: 5px;
  gap: 2px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 9px;
  box-shadow: var(--shadow-overlay);
}
.fleet-dropdown__menu--start {
  left: 0;
}
.fleet-dropdown__menu--end {
  right: 0;
}
.fleet-dropdown__menu [data-menuitem] {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font: inherit;
  font-size: 15px;
}
.fleet-dropdown__menu [data-menuitem]:hover,
.fleet-dropdown__menu [data-menuitem]:focus-visible {
  background: var(--hover);
  outline: none;
}
.fleet-dropdown__menu [data-menuitem]:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.fleet-dropdown__menu [data-menuitem][aria-selected="true"],
.fleet-dropdown__menu [data-menuitem].selected {
  background: rgb(var(--accent-rgb) / 0.14);
  color: var(--accent);
}
</style>
