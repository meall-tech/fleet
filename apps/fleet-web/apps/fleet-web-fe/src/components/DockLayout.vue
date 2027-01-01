<!-- Free-form dockable workspace (DockView). Replaces the rigid
     tree + chat + inspector columns when the dock layout is enabled: the
     network tree stays as a locked sidebar beside it, and every conversation,
     inspector tab, pack panel and job-run detail is an independent, draggable,
     floatable panel. The serialized layout persists through the hub's
     ui-state API, so it survives reloads. -->
<script setup lang="ts">
import { computed, nextTick, defineComponent, h, onBeforeUnmount, onUnmounted, provide, shallowRef, type Component } from "vue";
import { DockviewVue, type DockviewReadyEvent, type VueComponent } from "dockview-vue";
import "dockview-vue/dist/styles/dockview.css";
import AgentView from "./AgentView.vue";
import DeviceOverview from "./DeviceOverview.vue";
import ConversationBreadcrumbs from "./ConversationBreadcrumbs.vue";
import DockTabTitle from "./DockTabTitle.vue";
import { basePanels } from "../client/dock";
import { packPanelIcon } from "../design/packIcons";
import { packPanels } from "../client/packPanels";
import { Activity } from "@lucide/vue";
import TasksPanel from "./TasksPanel.vue";
import ExtensionsPanel from "./ExtensionsPanel.vue";
import SessionInfoPanel from "./panels/SessionInfoPanel.vue";
import StatePanel from "./panels/StatePanel.vue";
import ToolsPanel from "./panels/ToolsPanel.vue";
import PackRuntimeHost from "./panels/PackRuntimeHost.vue";
import JobRunPanel from "./panels/JobRunPanel.vue";
import { dockApi, dockReady, openPanels, chatPanelId, panelTitle, panelComponent, panelParams, contextPanelId } from "../client/dock";
import { watch } from "vue";
import { migrateDockLayout } from "../client/dock-layout";
import { hub } from "../client/hub";
import { stream, network, attempt, notify, selected as storeSelected, select, overviewDeviceId, ui } from "../client/store";
import { createChatScope, releaseChatScope, chatSlots, dockChats, CHAT_KEY, type ChatScope } from "../client/chat";
// CHAT_KEY is exported by chat.ts via the injection symbol.
import type { AgentTarget } from "../client/composables";
import type { DockviewApi, SerializedDockview } from "dockview-core";

/** Tab titles retain their owning context even while another panel is active. */
function bindTitle(props: { params: { api?: { setTitle(title: string): void } } }, scope: ChatScope, label?: () => string) {
  watch(() => {
    const target = scope.target.value;
    const device = scope.device.value?.name ?? target?.deviceId ?? "Device";
    const session = scope.sessionSummary.value?.name ?? target?.sessionId ?? "No session";
    const agent = scope.agentSummary.value?.name ?? `Agent #${target?.agentId}`;
    return `${device} > ${session} > ${label ? `${label()} · ${agent}` : agent}`;
  }, title => props.params.api?.setTitle(title), { immediate: true });
}

/** Wrap a panel body so the shared inspector-pane CSS applies inside a dock panel. */
function pane(child: Component, cls: string, pack = false) {
  return defineComponent({
    name: `DockPane-${cls}`,
    props: { params: { type: Object, default: () => ({}) } },
    setup(props) {
      const params = computed(() => props.params.params ?? props.params);
      const target = computed<AgentTarget | undefined>(() => params.value.deviceId ? {
        deviceId: params.value.deviceId, sessionId: params.value.sessionId, agentId: Number(params.value.agentId),
      } : undefined);
      const scope = createChatScope(stream, target, {
        devices: () => network.devices.value, notify, attempt,
      }, { slots: chatSlots(props.params.api.id) });
      provide(CHAT_KEY, scope);
      onUnmounted(() => releaseChatScope(stream, scope));
      bindTitle(props, scope, () => String(params.value.label ?? panelTitle(params.value.panelId ?? props.params.api.id)));
      const meta = computed(() => {
        const kind = params.value.panelId ?? props.params.api.id;
        const custom = pack ? packPanels(scope.device.value?.id, new Set(scope.detail.value?.extensions ?? []))
          .find(p => p.pack.id === params.value.packId && p.component.id === params.value.componentId) : undefined;
        return {
          title: custom?.component.title ?? String(params.value.label ?? panelTitle(kind)),
          icon: pack ? packPanelIcon(custom?.component.icon) : basePanels.find(p => p.id === kind)?.icon,
        };
      });
      return () => h("div", { class: "dock-pane dock-inspector-pane" }, [
        h("header", { class: "chat-header panel-context-header" }, [
          h(ConversationBreadcrumbs, { panelTitle: meta.value.title, panelIcon: meta.value.icon }),
        ]),
        h("div", { class: cls, "data-panel-owner": target.value ? chatPanelId(target.value) : "" }, [
          target.value ? h(child, pack ? { packId: params.value.packId, componentId: params.value.componentId } : {})
            : h("p", { class: "hint" }, "Open this panel from a conversation to choose its session and agent."),
        ]),
      ]);
    },
  });
}

/** One conversation per panel: its own live feeds and scope, provided to the
 * chat subtree so the composer, transcript and cards act on THIS conversation. */
const ChatPane = defineComponent({
  name: "DockPane-chat",
  props: { params: { type: Object, default: () => ({}) } },
  setup(props) {
    // dockview-vue hands the panel props object as `params`; the panel's own
    // params live one level in (`props.params.params`).
    const panelParams = computed(() => (props.params as { params?: Record<string, unknown> }).params ?? props.params);
    const target = computed<AgentTarget | undefined>(() =>
      panelParams.value.deviceId
        ? {
            deviceId: String(panelParams.value.deviceId),
            sessionId: String(panelParams.value.sessionId),
            agentId: Number(panelParams.value.agentId),
          }
        : undefined,
    );
    const body = shallowRef<HTMLElement>();
    const scope = createChatScope(stream, target, {
      devices: () => network.devices.value,
      notify,
      attempt,
    }, { slots: chatSlots(props.params.api.id), scrollEl: () => body.value?.querySelector<HTMLElement>(".chat-scroll") ?? undefined });
    const id = props.params.api.id;
    dockChats.set(id, scope);
    provide(CHAT_KEY, scope);
    bindTitle(props, scope);
    // Closing the panel releases its stream subscriptions.
    onUnmounted(() => {
      if (dockChats.get(id) === scope) dockChats.delete(id);
      releaseChatScope(stream, scope);
    });
    return () =>
      h("div", { ref: body, class: "dock-pane dock-pane-chat", "data-chat-key": id }, [
        target.value ? h(AgentView) : h("div", { class: "welcome-empty" }, "No conversation selected."),
      ]);
  },
});

/** Durable job run details: dockview hands the panel's params to the component. */
const JobRunPane = defineComponent({
  name: "DockPane-jobrun",
  props: { params: { type: Object, default: () => ({}) } },
  setup(props) {
    const params = computed(() => props.params.params ?? props.params);
    // Details retain their originating conversation, even after its chat tab
    // closes or the operator selects an agent on another device.
    if (params.value.deviceId) {
      const target = computed<AgentTarget>(() => ({
        deviceId: params.value.deviceId,
        sessionId: params.value.sessionId,
        agentId: Number(params.value.agentId),
      }));
      const scope = createChatScope(stream, target, {
        devices: () => network.devices.value, notify, attempt,
      }, { slots: chatSlots(props.params.api.id) });
      provide(CHAT_KEY, scope);
      bindTitle(props, scope, () => String(params.value.label ?? `Run #${params.value.runId}`));
      onUnmounted(() => releaseChatScope(stream, scope));
    }
    return () =>
      h("div", { class: "dock-pane dock-inspector-pane" }, [
        h("header", { class: "chat-header panel-context-header" }, [
          h(ConversationBreadcrumbs, { panelTitle: String(params.value.label ?? `Run #${params.value.runId}`), panelIcon: Activity }),
        ]),
        h("div", { class: "inspector-body job-details-pane" }, [
          h(JobRunPanel, { runId: Number(params.value.runId) }),
        ]),
      ]);
  },
});

/** Device pages pin a device without borrowing a conversation's scope. */
const DevicePane = defineComponent({
  name: "DockPane-device",
  props: { params: { type: Object, default: () => ({}) } },
  setup(props) {
    const params = computed(() => props.params.params ?? props.params);
    const device = computed(() => network.devices.value.find(d => d.id === params.value.deviceId));
    watch(() => device.value?.name ?? params.value.deviceId,
      name => props.params.api.setTitle(`${name} > Device`), { immediate: true });
    return () => h("div", { class: "dock-pane dock-pane-device" }, device.value
      ? h(DeviceOverview, {
          device: device.value,
          onSelectAgent: select,
          onNewSession: () => { ui.dialog = { kind: "new-session", deviceId: params.value.deviceId }; },
        })
      : h("p", { class: "hint", role: "status" }, "This device is no longer available."));
  },
});

// Cast: dockview-vue's VueComponent = DefineComponent<any>; our wrapper
// components are ordinary Vue components.
const components = {
  chat: ChatPane,
  device: DevicePane,
  session: pane(SessionInfoPanel, "inspector-body session-panel"),
  state: pane(StatePanel, "inspector-body"),
  tasks: pane(TasksPanel, "inspector-body"),
  tools: pane(ToolsPanel, "inspector-body"),
  extensions: pane(ExtensionsPanel, "inspector-body"),
  pack: pane(PackRuntimeHost, "inspector-body pack-panel", true),
  jobrun: JobRunPane,
};
const dvComponents = components as unknown as Record<string, VueComponent>;

const api = shallowRef<DockviewApi>();
let disposed = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let layoutDisposers: Array<{ dispose: () => void }> = [];

/** Remove panels that no longer exist as registered components (e.g. the old
 * dockable network tree, now a locked sidebar). */
function prunePanels(json: SerializedDockview, drop: (id: string) => boolean) {
  const panels: Record<string, unknown> = {};
  for (const [id, panel] of Object.entries(json.panels ?? {})) {
    if (drop(id)) continue;
    const params = { ...panelParams(id), ...panel.params };
    const device = network.devices.value.find(d => d.id === params.deviceId);
    const session = device?.tree?.sessions.find(s => s.id === params.sessionId);
    const agent = session?.agents.find(a => a.id === Number(params.agentId));
    const thing = panelComponent(id) === "chat" ? agent?.name ?? `Agent #${params.agentId}`
      : `${params.label ?? panelTitle(id)}${params.agentId ? ` · ${agent?.name ?? `Agent #${params.agentId}`}` : ""}`;
    const title = [device?.name ?? params.deviceId, params.sessionId ? session?.name ?? "Session" : undefined, thing].filter(Boolean).join(" > ");
    panels[id] = { ...panel, title, ...(panelComponent(id) === "chat" ? { renderer: "always" } : {}) };
  }
  const prune = (value: unknown): unknown => {
    const node = value as { type?: string; data?: unknown };
    if (node?.type === "branch") {
      const children = ((node.data as unknown[]) ?? []).map(prune).filter(Boolean);
      return children.length ? { ...node, data: children } : null;
    }
    const data = node?.data as { views?: string[]; activeView?: string } | undefined;
    const views = (data?.views ?? []).filter((id) => !drop(id));
    if (!views.length) return null;
    return {
      ...node,
      data: {
        ...data,
        views,
        activeView: data?.activeView && views.includes(data.activeView) ? data.activeView : views[0],
      },
    };
  };
  const root = prune(json.grid?.root as never);
  if (!root) return undefined;
  return { ...json, panels, grid: { ...json.grid, root } } as SerializedDockview;
}

function buildDefaultLayout(api: DockviewApi) {
  api.clear();
  const t = storeSelected.value;
  const id = t ? chatPanelId(t) : "chat:fallback";
  api.addPanel({ id, component: "chat", renderer: "always", title: panelTitle("chat"), params: t ? { deviceId: t.deviceId, sessionId: t.sessionId, agentId: String(t.agentId) } : {} });
  if (!t) return;
  const sessionId = contextPanelId("session", t);
  api.addPanel({
    id: sessionId,
    params: panelParams(sessionId),
    component: "session",
    title: "Session",
    position: { referencePanel: id, direction: "right" },
  });
  try {
    api.getPanel(sessionId)?.api.group.api.setSize?.({ width: 460 });
  } catch {
    /* default sizes are acceptable */
  }
}
function saveLayout() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      void hub.uiSet("dock.layout", api.value?.toJSON()).catch(() => {});
    } catch {
      /* layout persistence is best-effort */
    }
  }, 500);
}

function syncOpenPanels() {
  openPanels.value = new Set(api.value?.panels.map((p) => p.id) ?? []);
}

async function onReady(event: DockviewReadyEvent) {
  api.value = event.api;
  let saved: SerializedDockview | undefined;
  try {
    saved = await hub.uiGet<SerializedDockview>("dock.layout");
  } catch {
    /* first run or hub hiccup: fall back to the default layout */
  }
  if (disposed) return;
  if (saved?.grid) {
    try {
      const restored = prunePanels(migrateDockLayout(saved, storeSelected.value), (id) => id === "network" || id === "chat:fallback");
      if (restored) api.value.fromJSON(restored);
      else buildDefaultLayout(api.value);
    } catch (e) {
      console.warn("dockview: saved layout could not be restored", e);
      buildDefaultLayout(api.value);
    }
  } else buildDefaultLayout(api.value);
  // Safety net: a saved layout with every panel closed restores to the default.
  if (!api.value.panels.length) buildDefaultLayout(api.value);
  // Selection follows the restored active conversation without activating or
  // reopening anything. Selection changes must never feed back into DockView.
  const active = api.value.activePanel?.params;
  if (api.value.activePanel?.id.startsWith("device:") && active?.deviceId) {
    select(undefined, false, false);
    overviewDeviceId.value = active.deviceId;
  } else if (active?.deviceId) select({ deviceId: active.deviceId, sessionId: active.sessionId, agentId: Number(active.agentId) }, false, false);
  dockApi.value = event.api;
  dockReady.value = true;
  syncOpenPanels();
  layoutDisposers = [
    event.api.onDidActivePanelChange(({ panel }) => {
      const p = panel?.params;
      if (panel?.id.startsWith("device:") && p?.deviceId) {
        select(undefined, false, false);
        overviewDeviceId.value = p.deviceId;
      } else if (p?.deviceId && p?.sessionId) {
        const t = storeSelected.value;
        if (t?.deviceId !== p.deviceId || t?.sessionId !== p.sessionId || t?.agentId !== Number(p.agentId))
          select({ deviceId: p.deviceId, sessionId: p.sessionId, agentId: Number(p.agentId) }, false, false);
      }
    }),
    event.api.onDidAddPanel(() => syncOpenPanels()),
    event.api.onDidRemovePanel((removed) => {
      syncOpenPanels();
      if (removed.id !== (storeSelected.value && chatPanelId(storeSelected.value))) return;
      void nextTick(() => {
        const next = event.api.activePanel?.params?.deviceId
          ? event.api.activePanel
          : event.api.panels.find((p) => panelComponent(p.id) === "chat");
        const p = next?.params;
        select(p?.deviceId && p?.sessionId ? { deviceId: p.deviceId, sessionId: p.sessionId, agentId: Number(p.agentId) } : undefined, false, false);
      });
    }),
    // Geometry changes must not invalidate every conversation's panel buttons.
    event.api.onDidLayoutChange(() => saveLayout()),
  ].map((d) => d as unknown as { dispose: () => void });
}

onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(saveTimer);
  for (const d of layoutDisposers) d.dispose();
  dockApi.value = undefined;
  dockReady.value = false;
});
</script>

<template>
  <div class="dock-workspace">
    <DockviewVue
      class="fleet-dock"
      :theme="{ name: 'fleet', className: 'fleet-dock' }"
      :components="dvComponents"
      style="width: 100%; height: 100%"
      @ready="onReady"
    >
      <template #defaultTab="params"><DockTabTitle :params="params" /></template>
    </DockviewVue>
  </div>
</template>

<style scoped>
.dock-workspace {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
}
.dock-workspace > :deep(*) {
  flex: 1;
}
</style>
