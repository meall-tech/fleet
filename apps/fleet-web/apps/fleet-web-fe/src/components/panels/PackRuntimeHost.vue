<!-- One pack runtime panel, identified by pack id + component id. Renders the
     pack's lazily registered custom element once its UI module is loaded.
     Shared by the classic Inspector and dock panels. -->
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { packPanelTag, packPanels } from "../../client/packPanels";
import { useChat } from "../../client/chat";
import { loadDevicePacks, devicePacks, devicePacksLoaded, loadPackUi, packUiAvailable } from "../../client/packRuntime";
const props = defineProps<{ packId: string; componentId: string }>();
const { detail, device, target: selected, sessionSummary } = useChat();
const extensions = computed(() => new Set(detail.value?.extensions ?? []));
const loading = ref(false);
const error = ref("");
watch(() => [device.value?.id, props.packId, devicePacks(device.value?.id), extensions.value] as const, async ([id, packId], _old, cleanup) => {
  let stale = false;
  cleanup(() => { stale = true; });
  if (!id) return;
  loading.value = true;
  error.value = "";
  try {
    // The catalog may not have arrived yet; loading it triggers this watcher again.
    if (!devicePacksLoaded(id)) { await loadDevicePacks(id); if (stale) return; }
    const pack = devicePacks(id).find(p => p.id === packId);
    if (!pack) throw Error("This pack is not installed on this device.");
    if (!packUiAvailable(pack, extensions.value)) return;
    await loadPackUi(id, pack);
  } catch (e) {
    if (!stale) error.value = e instanceof Error ? e.message : String(e);
  } finally { if (!stale) loading.value = false; }
}, { immediate: true });
import type { RuntimePanel } from "../../client/packPanels";


const panel = computed<RuntimePanel | undefined>(() =>
  packPanels(device.value?.id, extensions.value).find(
    (p) => p.pack.id === props.packId && p.component.id === props.componentId,
  ),
);
const tag = computed(() =>
  panel.value ? packPanelTag(device.value?.id, props.packId, props.componentId) : undefined,
);

function navigatePackAgent(
  event: CustomEvent<{ deviceId: string; sessionId: string; agentId: number }>,
) {
  window.dispatchEvent(
    new CustomEvent("fleet-dock-navigate", { detail: event.detail }),
  );
}
</script>

<template>
  <component
    v-if="tag && panel"
    :is="tag"
    :device-id="device?.id"
    :session-id="sessionSummary?.id"
    :agent-id="selected?.agentId"
    :pack-id="panel.pack.id"
    :pack-version="panel.pack.version"
    @fleet-navigate-agent="navigatePackAgent"
  />
  <p v-else-if="error" class="message-error" role="alert">{{ error }}</p>
  <p v-else-if="loading || !detail" class="hint" role="status">Loading panel…</p>
  <p v-else class="hint">This panel is unavailable for this agent. Check the pack’s activation in Extend.</p>
</template>
