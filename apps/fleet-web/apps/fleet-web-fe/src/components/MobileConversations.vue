<script setup lang="ts">
import { computed, defineComponent, h, nextTick, onUnmounted, provide, ref, watch } from "vue";
import { X } from "@lucide/vue";
import AgentView from "./AgentView.vue";
import WorkspaceTabTitle from "./WorkspaceTabTitle.vue";
import FleetButton from "../design/Button.vue";
import OfflinePanel from "./OfflinePanel.vue";
import { CHAT_KEY, createChatScope, mobileChats, releaseChatScope, chatSlots } from "../client/chat";
import { chatPanelId } from "../client/dock";
import { mobileTabs, closeMobileConversation } from "../client/mobile-tabs";
import { stream, network, notify, attempt, selected, select, overviewDeviceId } from "../client/store";
import type { AgentTarget } from "../client/composables";
import type { PropType } from "vue";
const strip = ref<HTMLElement>();
const active = computed(() => selected.value && !overviewDeviceId.value ? chatPanelId(selected.value) : "");
function label(target: AgentTarget) {
  const device = network.devices.value.find(d => d.id === target.deviceId);
  const session = device?.tree?.sessions.find(s => s.id === target.sessionId);
  const agent = session?.agents.find(a => a.id === target.agentId);
  return `${device?.name ?? target.deviceId} > ${session?.name ?? "Session"} > ${agent?.name ?? `Agent #${target.agentId}`}`;
}
function close(target: AgentTarget) {
  const index = mobileTabs.value.findIndex(t => chatPanelId(t) === chatPanelId(target));
  const isActive = active.value === chatPanelId(target);
  closeMobileConversation(target);
  if (isActive) select(mobileTabs.value[Math.min(index, mobileTabs.value.length - 1)], false);
}
function navigate(event: KeyboardEvent) {
  const tabs = mobileTabs.value;
  if (!tabs.length || !["ArrowLeft", "ArrowRight", "Home", "End", "Delete"].includes(event.key)) return;
  event.preventDefault();
  const current = tabs.findIndex(t => chatPanelId(t) === active.value);
  if (event.key === "Delete") { if (current >= 0) close(tabs[current]); }
  else {
    const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    select(tabs[index], false);
  }
  void nextTick(() => strip.value?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus());
}
watch(active, () => { void nextTick(() => strip.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" })); });
const MobilePane = defineComponent({
  props: { target: { type: Object as PropType<AgentTarget>, required: true } },
  setup(props) {
    const target = computed(() => props.target);
    const body = ref<HTMLElement>();
    const id = chatPanelId(props.target);
    const scope = createChatScope(stream, target, { devices: () => network.devices.value, notify, attempt }, {
      slots: chatSlots(`mobile:${id}`), scrollEl: () => body.value?.querySelector<HTMLElement>(".chat-scroll") ?? undefined,
    });
    mobileChats.set(id, scope);
    provide(CHAT_KEY, scope);
    onUnmounted(() => { if (mobileChats.get(id) === scope) mobileChats.delete(id); releaseChatScope(stream, scope); });
    return () => h("div", { ref: body, class: "mobile-conversation", "data-chat-key": id, role: "tabpanel",
      id: `mobile-pane-${id}`, "aria-labelledby": `mobile-tab-${id}` },
      scope.device.value && !scope.online.value ? h(OfflinePanel, { device: scope.device.value }) : h(AgentView));
  },
});
</script>

<template>
  <div class="mobile-conversations">
    <div ref="strip" class="mobile-conversation-tabs" role="tablist" aria-label="Conversations" @keydown="navigate">
      <div v-for="target in mobileTabs" :key="chatPanelId(target)" class="mobile-conversation-tab" :class="{ active: active === chatPanelId(target) }">
        <FleetButton variant="ghost" :id="`mobile-tab-${chatPanelId(target)}`" type="button" role="tab" :aria-selected="active === chatPanelId(target)"
          :aria-controls="`mobile-pane-${chatPanelId(target)}`" :tabindex="active === chatPanelId(target) ? 0 : -1"
          :title="label(target)" :aria-label="label(target)" @click="select(target, false)">
          <WorkspaceTabTitle :device-id="target.deviceId" :session-id="target.sessionId" :agent-id="target.agentId" />
        </FleetButton>
        <FleetButton variant="icon" icon-only type="button" class="mobile-tab-close" :aria-label="`Close ${label(target)}`" @click="close(target)"><X :size="14" /></FleetButton>
      </div>
    </div>
    <MobilePane v-for="target in mobileTabs" v-show="active === chatPanelId(target)" :key="chatPanelId(target)" :target="target" />
  </div>
</template>
