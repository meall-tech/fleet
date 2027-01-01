<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, useId, watch, nextTick, markRaw } from "vue";
import { LayoutGrid } from "@lucide/vue";
import FleetButton from "../design/Button.vue";
import { useChat } from "../client/chat";
import { basePanels, contextPanelId, openConversationPanel, openPanels, dockReady } from "../client/dock";
import { packPanels, syncPackPanels } from "../client/packPanels";
import { dockLayoutActive, showInspector, inspectorExpanded, ui } from "../client/store";
import { packPanelIcon } from "../design/packIcons";

const { target, device, detail, sessionSummary, agentSummary } = useChat();
const open = ref(false);
const root = ref<HTMLElement>();
const menu = ref<HTMLElement>();
const measure = ref<HTMLElement>();
const visibleCount = ref(0);
let observer: ResizeObserver | undefined;
let frame = 0;
let disposed = false;
let availableWidth = 0;
let measurementDirty = true;
let optionWidths: number[] = [];
const options = computed(() => [
  ...builtins.value.map(p => ({ id: p.id, title: p.title, icon: markRaw(p.icon) })),
  ...custom.value.map(p => ({ id: p.id, title: p.component.title, icon: markRaw(packPanelIcon(p.component.icon)) })),
]);
const visible = computed(() => options.value.slice(0, visibleCount.value));
const remaining = computed(() => options.value.slice(visibleCount.value));
function fit() {
  const width = availableWidth;
  if (width <= 0) return; // Hidden scopes are still live; measure when visible again.
  if (measurementDirty) {
    optionWidths = Array.from(measure.value?.children ?? []).map(el => el.getBoundingClientRect().width);
    measurementDirty = false;
  }
  const widths = optionWidths;
  if (widths.length !== options.value.length) return;
  const gap = 4;
  const total = widths.reduce((a, b) => a + b, 0) + Math.max(0, widths.length - 1) * gap;
  let count = widths.length;
  if (total > width) {
    let used = 68; // Keep room for the overflow trigger, even when no shortcut fits.
    count = 0;
    for (const w of widths) {
      if (used + gap + w > width) break;
      used += gap + w;
      count++;
    }
  }
  visibleCount.value = count;
  if (count === options.value.length) open.value = false;
  if (open.value) placeMenu();
}
function scheduleFit() { if (disposed) return; cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); }
const menuStyle = ref<Record<string, string>>({});
function placeMenu() {
  const rect = root.value?.getBoundingClientRect();
  if (!rect) return;
  const below = window.innerHeight - rect.bottom - 12;
  const above = below < 240 && rect.top > below;
  menuStyle.value = {
    position: "fixed", right: "auto", width: "240px",
    left: `${Math.max(8, Math.min(rect.right - 240, window.innerWidth - 248))}px`,
    top: `${above ? rect.top - 8 : rect.bottom + 8}px`,
    transform: above ? "translateY(-100%)" : "none",
    maxHeight: `${Math.max(80, Math.min(640, above ? rect.top - 16 : below))}px`,
  };
}
watch(open, async value => { if (value) { placeMenu(); await nextTick(); menu.value?.querySelector<HTMLButtonElement>("button")?.focus(); } });
const menuId = `conversation-panels-${useId()}`;
const label = computed(() => `${sessionSummary.value?.name ?? target.value?.sessionId} — ${agentSummary.value?.name ?? `Agent #${target.value?.agentId}`}`);
const builtins = computed(() => basePanels.filter(p => p.id !== "chat" && (p.id !== "state" || device.value?.info?.capabilities.includes("docs"))));
const custom = computed(() => packPanels(device.value?.id, new Set(detail.value?.extensions ?? [])));
watch(options, async () => { measurementDirty = true; await nextTick(); scheduleFit(); });
watch(() => device.value?.id, id => syncPackPanels(id), { immediate: true });
function isOpen(id: string) {
  return !!target.value && (dockLayoutActive.value
    ? openPanels.value.has(contextPanelId(id, target.value))
    : inspectorExpanded.value && ui.tab === id);
}
function show(id: string, title?: string) {
  if (target.value) {
    if (dockLayoutActive.value) openConversationPanel(id, { ...target.value }, title);
    else showInspector(id, target.value);
  }
  open.value = false;
}
function escapeMenu() { open.value = false; root.value?.querySelector<HTMLButtonElement>(".panels-trigger")?.focus(); }
function dismiss(e: PointerEvent) { if (!root.value?.contains(e.target as Node) && !menu.value?.contains(e.target as Node)) open.value = false; }
onMounted(() => {
  observer = new ResizeObserver(entries => {
    for (const entry of entries) {
      if (entry.target === root.value) {
        if (availableWidth <= 0) measurementDirty = true;
        availableWidth = entry.contentRect.width;
      } else measurementDirty = true;
    }
    scheduleFit();
  });
  if (root.value) observer.observe(root.value);
  if (measure.value) observer.observe(measure.value);
  void document.fonts.ready.then(() => { measurementDirty = true; scheduleFit(); });
  scheduleFit();
  document.addEventListener("pointerdown", dismiss);
  window.addEventListener("resize", placeMenu);
  window.addEventListener("scroll", placeMenu, true);
});
onBeforeUnmount(() => {
  disposed = true;
  observer?.disconnect();
  cancelAnimationFrame(frame);
  document.removeEventListener("pointerdown", dismiss);
  window.removeEventListener("resize", placeMenu);
  window.removeEventListener("scroll", placeMenu, true);
});
</script>

<template>
  <div ref="root" class="panels-menu-wrap conversation-panels" @keydown.esc.stop="escapeMenu">
    <div ref="measure" class="panel-shortcuts-measure" aria-hidden="true" inert>
      <FleetButton v-for="p in options" :key="p.id" variant="ghost" class="panel-shortcut" tabindex="-1">
        <component :is="p.icon" :size="16" />{{ p.title }}
      </FleetButton>
    </div>
    <FleetButton v-for="p in visible" :key="p.id" variant="ghost" class="panel-shortcut" :class="{ active: isOpen(p.id) }"
      :title="`Open ${p.title}`" :disabled="!target || (dockLayoutActive && !dockReady)" @click="show(p.id, p.title)">
      <component :is="p.icon" :size="16" />{{ p.title }}
    </FleetButton>
    <FleetButton v-if="remaining.length" variant="ghost" class="panels-trigger" aria-label="More" :title="`More panels for ${label}`" :aria-controls="menuId" :aria-expanded="open" :disabled="!target || (dockLayoutActive && !dockReady)" @click="open = !open">
      <LayoutGrid :size="18" /><span>More</span>
    </FleetButton>
    <Teleport to="body">
    <div v-if="open" ref="menu" :style="menuStyle" @keydown.esc.stop="escapeMenu" :id="menuId" class="theme-menu panels-menu" role="group" :aria-label="`Panels for ${label}`">
      <div class="theme-group-label">{{ label }}</div>
      <FleetButton v-for="p in remaining" :key="p.id" variant="secondary" :class="{ active: isOpen(p.id) }" @click="show(p.id, p.title)">
        <component :is="p.icon" :size="17" />{{ p.title }}
      </FleetButton>
    </div>
    </Teleport>
  </div>
</template>

<style scoped>
.panels-menu { max-height: min(70vh, 640px); overflow: auto; }
.theme-group-label { overflow-wrap: anywhere; }
.conversation-panels { position: relative; display: flex; align-items: center; gap: 4px; flex: 1 1 0; min-width: 68px; overflow: hidden; }
.panel-shortcut { flex: 0 0 auto; gap: 5px; height: 32px; min-height: 32px; padding: 0 7px; font-size: 12px; font-weight: 500; }
.panel-shortcut, .panel-shortcut.active { color: var(--foreground-soft); background: transparent; }
.panel-shortcut:hover { background: var(--hover); }
.panels-menu .fleet-btn.active { color: var(--foreground-soft); background: var(--elevated-2); }
.panels-trigger { width: 68px; min-width: 68px; height: 32px; min-height: 32px; padding: 0 7px; flex: 0 0 68px; gap: 5px; font-size: 12px; font-weight: 500; color: var(--foreground-soft); }
.panel-shortcuts-measure { position: fixed; top: -10000px; left: 0; display: flex; width: max-content; visibility: hidden; pointer-events: none; }
</style>
