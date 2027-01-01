<!-- Right sidebar. Each tab body lives in its own component (components/panels/*)
     so the same content can render here or as an independent dock panel. -->
<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, watch } from "vue";
import {
  Activity,
  Braces,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Wrench,
} from "@lucide/vue";
import TasksPanel from "./TasksPanel.vue";
import ExtensionsPanel from "./ExtensionsPanel.vue";
import SessionInfoPanel from "./panels/SessionInfoPanel.vue";
import StatePanel from "./panels/StatePanel.vue";
import ToolsPanel from "./panels/ToolsPanel.vue";
import PackRuntimeHost from "./panels/PackRuntimeHost.vue";
import { packPanelIcon } from "../design/packIcons";
import {
  detail,
  device,
  hideInspector,
  inspectorExpanded,
  panelKeys,
  showInspector,
  tasks,
  ui,
} from "../client/store";
import { packPanels, syncPackPanels } from "../client/packPanels";

const activeExtensions = computed(() => new Set(detail.value?.extensions ?? []));
const runtimePanels = computed(() => packPanels(device.value?.id, activeExtensions.value));
const visibleRuntimePanels = computed(() =>
  runtimePanels.value.filter((panel) => panel.id === ui.tab),
);

watch(
  () => device.value?.id,
  (id) => {
    if (id) syncPackPanels(id);
  },
  { immediate: true },
);

const tabs = computed(() => [
  { id: "session", label: "Session", icon: FolderOpen },
  ...(device.value?.info?.capabilities.includes("docs")
    ? [{ id: "state", label: "State", icon: Braces }]
    : []),
  ...runtimePanels.value.map(({ id, component }) => ({
    id,
    label: component.title,
    icon: packPanelIcon(component.icon),
  })),
  { id: "tasks", label: "Tasks", icon: Activity },
  { id: "tools", label: "Tools", icon: Wrench },
  { id: "extensions", label: "Extend", icon: Puzzle },
]);
const background = computed(() => tasks.value.filter((t) => t.background).length);

watch(
  tabs,
  (visible) => {
    if (!visible.some((tab) => tab.id === ui.tab)) ui.tab = "session";
  },
  { immediate: true },
);

function navigateTabs(event: KeyboardEvent) {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(event.key)) return;
  const buttons = Array.from(
    (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  );
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.click();
  buttons[next]?.focus();
  buttons[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
</script>

<template>
  <aside class="inspector" :class="{ collapsed: !inspectorExpanded, overlay: ui.inspectorOverlay }">
    <div v-if="!inspectorExpanded" class="panel-rail" aria-label="Inspector (collapsed)">
      <FleetButton variant="icon" icon-only
        class="panel-toggle"
        aria-label="Expand inspector"
        :title="`Expand inspector (${panelKeys.inspector})`"
        @click="showInspector()"
      >
        <PanelLeftOpen :size="18" />
      </FleetButton>
      <FleetButton variant="secondary"
        v-for="t in tabs"
        :key="t.id"
        class="rail-tab"
        :class="{ active: ui.tab === t.id }"
        :aria-label="`Open ${t.label}`"
        :title="t.label"
        @click="showInspector(t.id)"
      >
        <component :is="t.icon" :size="20" /><span
          v-if="t.id === 'tasks' && tasks.length"
          class="count"
          >{{ tasks.length }}</span
        >
      </FleetButton>
    </div>
    <template v-else>
      <div
        class="inspector-tabs"
        role="tablist"
        aria-label="Session details"
        @keydown="navigateTabs"
      >
        <FleetButton variant="secondary"
          v-for="t in tabs"
          :id="`inspector-tab-${t.id}`"
          :key="t.id"
          role="tab"
          :aria-label="t.label"
          aria-controls="inspector-panel"
          :aria-selected="ui.tab === t.id"
          :tabindex="ui.tab === t.id ? 0 : -1"
          :class="{ active: ui.tab === t.id }"
          @click="ui.tab = t.id"
        >
          <component :is="t.icon" :size="18" /><span class="tab-label">{{ t.label }}</span>
          <span v-if="t.id === 'tasks' && tasks.length" class="count">{{ tasks.length }}</span>
        </FleetButton>
        <FleetButton variant="icon" icon-only
          class="panel-toggle"
          aria-label="Collapse inspector"
          :title="`Collapse inspector (${panelKeys.inspector})`"
          @click="hideInspector()"
        >
          <PanelLeftClose :size="18" />
        </FleetButton>
      </div>
      <div
        id="inspector-panel"
        class="inspector-body"
        :class="{ 'session-panel': ui.tab === 'session' }"
        role="tabpanel"
        :aria-labelledby="`inspector-tab-${ui.tab}`"
      >
        <SessionInfoPanel v-if="ui.tab === 'session'" />
        <StatePanel v-else-if="ui.tab === 'state'" />
        <TasksPanel v-else-if="ui.tab === 'tasks'" />
        <ExtensionsPanel v-else-if="ui.tab === 'extensions'" />
        <ToolsPanel v-else-if="ui.tab === 'tools'" />
        <template v-else>
          <PackRuntimeHost
            v-for="panel in visibleRuntimePanels"
            :key="`${panel.pack.id}@${panel.pack.version}:${panel.component.id}`"
            :pack-id="panel.pack.id"
            :component-id="panel.component.id"
          />
        </template>
      </div>
    </template>
  </aside>
</template>
