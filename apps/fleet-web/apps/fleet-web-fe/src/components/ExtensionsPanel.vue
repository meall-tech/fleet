<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import Badge from "../design/Badge.vue";
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Puzzle } from "@lucide/vue";
import type { AgentExtensions, HarnessExtensionInfo } from "@sdk/api";
import type { InstalledPack } from "@sdk/packs";
import { devicePackError, devicePacks, devicePacksLoaded, loadDevicePacks, packActivationBlocked } from "../client/packRuntime";
import { useChat } from "../client/chat";
const { agentHandle, agentState, device, online, refreshDetail } = useChat();
import { message } from "../client/hub";
import ExtensionRow from "./ExtensionRow.vue";
const reviewsOpen = ref(false);
const navigationTarget = ref<HTMLButtonElement>();
async function navigateReviews(open: boolean) {
  reviewsOpen.value = open;
  await nextTick();
  navigationTarget.value?.focus();
}
import PackReviewsPanel from "./PackReviewsPanel.vue";

const data = shallowRef<AgentExtensions>();
const loading = ref(false);
const loadError = ref("");
const pending = ref<Record<string, boolean>>({});
const errors = ref<Record<string, string>>({});
const packs = computed(() => devicePacks(device.value?.id));
const packsLoaded = computed(() => devicePacksLoaded(device.value?.id));
const packError = computed(() => devicePackError(device.value?.id));
let epoch = 0;
let loadSequence = 0;
let queue = Promise.resolve();

// Explicit ownership wins; manifest membership covers catalogs without a packId.
const owners = computed(() => new Map<string, string | undefined>((data.value?.extensions ?? []).map((ext) => [
  ext.name, ext.packId ?? packs.value.find((pack) => pack.components.extensions.some((item) => item.id === ext.name))?.id,
])));
const members = (id: string) => (data.value?.extensions ?? []).filter((ext) => owners.value.get(ext.name) === id);
const standalone = computed(() => (data.value?.extensions ?? []).filter((ext) => !owners.value.get(ext.name)));
const missingPacks = computed(() => [...new Set([...owners.value.values()].filter((id): id is string =>
  !!id && !packs.value.some((pack) => pack.id === id),
))]);
const packState = (id: string) => data.value?.packs.find((pack) => pack.id === id);
const packActive = (pack: InstalledPack) => pack.activation === "core" ? pack.active === true : packState(pack.id)?.active === true;
const packPartial = (pack: InstalledPack) => pack.activation === "agent" && packState(pack.id)?.partial === true;
const packSelected = (pack: InstalledPack) => packActive(pack) || packPartial(pack);
const packStatus = (pack: InstalledPack) => {
  if (pack.error) return "Inactive due to error";
  if (pack.compatibilityDiagnostics?.length) return "Incompatible";
  if (pack.lifecycle === "draining") return "Draining";
  if (pack.activation === "agent" && !packState(pack.id)) return loading.value ? "Loading…" : "Unavailable";
  return packPartial(pack) ? "Partially enabled" : packActive(pack) ? "Enabled" : "Disabled";
};
const memberCount = (id: string) => `${members(id).filter((ext) => ext.enabled).length}/${members(id).length} extensions enabled`;
const declaredGroups = (pack: InstalledPack) => Object.entries(pack.components).map(([kind, items]) => [
  kind, kind === "extensions" ? items.filter((item) => !members(pack.id).some((ext) => ext.name === item.id)) : items,
] as const).filter(([, items]) => items.length);
const scope = (ext: HarnessExtensionInfo) => owners.value.get(ext.name) ? `pack:${owners.value.get(ext.name)}` : `ext:${ext.name}`;
const unavailable = (key: string) => !online.value || !agentHandle.value || !!pending.value[key] ||
  (key.startsWith("pack:") && packs.value.some((pack) => pack.id === key.slice(5) && packActivationBlocked(pack)));

async function load() {
  const handle = agentHandle.value;
  const current = epoch;
  const sequence = ++loadSequence;
  if (!handle || !online.value) return;
  loading.value = true;
  loadError.value = "";
  try {
    const next = await handle.extensions();
    if (current === epoch && sequence === loadSequence) data.value = next;
  } catch (error) {
    if (current === epoch && sequence === loadSequence) loadError.value = message(error);
  } finally {
    if (current === epoch && sequence === loadSequence) loading.value = false;
  }
}
watch([agentHandle, online], () => {
  ++epoch;
  ++loadSequence;
  data.value = undefined;
  pending.value = {};
  errors.value = {};
  loading.value = false;
  loadError.value = "";
  queue = Promise.resolve();
  void load();
}, { immediate: true, flush: "sync" });
watch(packs, () => { void load(); });
watch(() => JSON.stringify(agentState.value.agent.extensions ?? null), () => {
  if (!Object.keys(pending.value).some((key) => !key.startsWith("device:"))) void load();
});
onBeforeUnmount(() => { ++epoch; ++loadSequence; });

// Serialize agent writes: every response is a full selection, not an independent row patch.
function mutate(key: string, action: (handle: NonNullable<typeof agentHandle.value>) => Promise<AgentExtensions>) {
  const handle = agentHandle.value;
  if (!handle || unavailable(key)) return;
  const current = epoch;
  ++loadSequence;
  loading.value = false;
  pending.value = { ...pending.value, [key]: true };
  errors.value = { ...errors.value, [key]: "" };
  queue = queue.then(async () => {
    if (current !== epoch) return;
    try {
      const next = await action(handle);
      if (current !== epoch) return;
      ++loadSequence;
      data.value = next;
      void refreshDetail();
    } catch (error) {
      if (current === epoch) errors.value = { ...errors.value, [key]: message(error) };
    } finally {
      if (current === epoch) {
        const next = { ...pending.value };
        delete next[key];
        pending.value = next;
        if (!Object.keys(next).some((item) => !item.startsWith("device:"))) void load();
      }
    }
  });
}
const set = (ext: HarnessExtensionInfo, patch: { name: string; enabled: boolean } | { prompt: string; enabled: boolean }) =>
  mutate(scope(ext), (handle) => handle.setExtension(patch));
const setPack = (id: string, enabled: boolean) => mutate(`pack:${id}`, (handle) => handle.setPack(id, enabled));

async function setCorePack(id: string, active: boolean) {
  const deviceId = device.value?.id;
  const key = `device:${id}`;
  if (!deviceId || !online.value || pending.value[key]) return;
  const current = epoch;
  pending.value = { ...pending.value, [key]: true };
  errors.value = { ...errors.value, [key]: "" };
  try {
    const response = await fetch(`/api/devices/${encodeURIComponent(deviceId)}/v1/packs/${encodeURIComponent(id)}/${active ? "activate" : "deactivate"}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    if (!response.ok) throw new Error((await response.json()).error?.message ?? `Pack operation failed (${response.status})`);
    await loadDevicePacks(deviceId);
  } catch (error) {
    if (current === epoch) errors.value = { ...errors.value, [key]: message(error) };
  } finally {
    if (current === epoch) {
      const next = { ...pending.value };
      delete next[key];
      pending.value = next;
    }
  }
}
</script>

<template>
  <div class="extensions-panel">
    <div class="panel-heading"><h2>Extend</h2><Puzzle :size="18" /></div>
    <p class="hint">Packs extend Fleet with tools, workflows and integrations. Keep the essentials ready and add optional capabilities as you need them.</p>
    <template v-if="!reviewsOpen">
    <h3>Core Packs</h3>
    <section class="ext-core" aria-label="Always-on Fleet core">
      <div class="ext-section-heading"><h3>Fleet core</h3><span class="ext-status">Always on</span></div>
      <p>Essential capabilities are part of Fleet, not optional packs.</p>
      <ul><li>Shared state</li><li>Durable jobs</li><li>History & recovery</li><li>Coding tools</li><li>Delegation & orchestration</li></ul>
    </section>

    <section class="ext-section optional-packs" aria-label="Optional packs">
      <div class="ext-section-heading"><h3>Optional packs</h3><span class="hint">{{ packs.length }} installed</span></div>
      <p class="hint">Device-wide packs affect everyone on this device. Per-agent packs group optional extensions for the selected agent.</p>
      <div v-if="packError" class="ext-notice" role="alert"><p>{{ packError }}</p><FleetButton variant="secondary" class="" @click="device && loadDevicePacks(device.id)">Retry packs</FleetButton></div>
      <p v-else-if="!packsLoaded" class="task-empty" role="status">Loading installed packs…</p>
      <p v-else-if="!packs.length" class="task-empty">No optional packs installed. Fleet core is ready without them.</p>
      <p class="hint">Fleet ships a default bundle of core capability packs — GitHub issues, Kanban, Browser and Proactive Ops — installed inactive on every new core. Enabling any of them stays a deliberate choice in this panel.</p>
      <div class="ext-pack-grid">
        <article v-for="pack in packs" :key="pack.id" class="ext-card ext-pack" :class="{ on: packActive(pack), partial: packPartial(pack) }" :data-pack="pack.id" :aria-busy="!!pending[`pack:${pack.id}`] || !!pending[`device:${pack.id}`]">
          <header class="ext-head">
            <div class="ext-identity"><strong>{{ pack.title }}</strong><code>{{ pack.id }} · v{{ pack.version }}</code></div>
            <FleetButton variant="secondary" v-if="pack.activation === 'core'" class="switch" role="switch" :class="{ on: packActive(pack) }" :aria-checked="packActive(pack)" :aria-label="`${packActive(pack) ? 'Deactivate' : 'Activate'} ${pack.title} device-wide`" :disabled="!online || !!pending[`device:${pack.id}`] || pack.lifecycle === 'draining' || (!packActive(pack) && packActivationBlocked(pack))" @click="setCorePack(pack.id, !packActive(pack))"><span /></FleetButton>
            <FleetButton variant="secondary" v-else-if="packState(pack.id) && members(pack.id).length" class="switch" role="checkbox" :class="{ on: packSelected(pack), partial: packPartial(pack) }" :aria-checked="packPartial(pack) ? 'mixed' : packActive(pack)" :aria-label="`${packSelected(pack) ? 'Disable' : 'Enable'} ${pack.title}`" :disabled="unavailable(`pack:${pack.id}`)" @click="setPack(pack.id, !packSelected(pack))"><span /></FleetButton>
          </header>
          <div class="ext-badges">
            <Badge tone="accent">{{ pack.activation === 'core' ? 'Device-wide' : 'Per agent' }}</Badge>
            <Badge v-if="pack.bundled && !pack.builtIn">Bundled</Badge>
            <span class="ext-status" :class="{ partial: packPartial(pack) }">{{ packStatus(pack) }}</span>
            <span v-if="pack.builtIn" class="hint">Built in</span>
          </div>
          <p class="ext-description">{{ pack.description }}</p>
          <p v-if="pack.bundled && !pack.builtIn" class="hint">Included with Fleet and installed inactive by default; enable it here when you need it.</p>
          <p v-if="pack.activation === 'core'" class="hint">Activation applies to every agent on this device.</p>
          <p v-if="pack.requires?.length" class="hint">Requires: {{ pack.requires.join(', ') }}</p>
          <p v-if="pack.lifecycle === 'draining'" class="hint" role="status">Draining: new work is disabled while existing work and decisions finish. The runtime remains available for recovery.</p>
          <p v-if="pack.error" class="message-error" role="alert">Inactive due to error: {{ pack.error }}</p>
          <ul v-if="pack.compatibilityDiagnostics?.length" class="message-error" aria-label="Compatibility diagnostics"><li v-for="diagnostic in pack.compatibilityDiagnostics" :key="diagnostic">{{ diagnostic }}</li></ul>
          <details v-if="pack.compatibility"><summary>Compatibility requirements</summary><pre class="review-report">{{ JSON.stringify(pack.compatibility, null, 2) }}</pre></details>
          <div v-if="members(pack.id).length" class="ext-member-heading"><span>{{ memberCount(pack.id) }} · per agent</span><FleetButton variant="secondary" v-if="packPartial(pack)" class="ext-enable-all" :disabled="unavailable(`pack:${pack.id}`)" :aria-label="`Enable all ${pack.title} extensions`" @click="setPack(pack.id, true)">Enable all</FleetButton></div>
          <div v-if="members(pack.id).length" class="ext-members">
            <ExtensionRow v-for="ext in members(pack.id)" :key="ext.name" :extension="ext" :disabled="unavailable(scope(ext))" @set="set(ext, $event)" />
          </div>
          <div v-for="[kind, items] in declaredGroups(pack)" :key="kind" class="ext-capabilities"><h4>{{ kind }}</h4><ul><li v-for="item in items" :key="item.id"><strong>{{ item.title }}</strong><code>{{ item.id }}</code><p v-if="item.description">{{ item.description }}</p></li></ul></div>
          <p v-if="pending[`pack:${pack.id}`] || pending[`device:${pack.id}`]" class="hint" role="status">Saving {{ pack.title }}…</p>
          <p v-if="errors[`pack:${pack.id}`] || errors[`device:${pack.id}`]" class="message-error" role="alert">{{ errors[`pack:${pack.id}`] || errors[`device:${pack.id}`] }}</p>
        </article>
      </div>
    </section>

    <div v-if="loadError" class="ext-notice" role="alert"><p>Could not load agent extensions: {{ loadError }}</p><FleetButton variant="secondary" class="" :disabled="!online || loading" @click="load">Retry extensions</FleetButton></div>
    <p v-else-if="!online" class="task-empty">Connect to this device to configure agent extensions.</p>
    <p v-else-if="!agentHandle" class="task-empty">Select an agent to configure optional extensions.</p>
    <p v-else-if="loading && !data" class="task-empty" role="status">Loading agent extensions…</p>
    <section v-for="id in missingPacks" :key="id" class="ext-card" :data-pack="id">
      <h3>{{ id }}</h3><p class="hint">Per-agent extensions · pack metadata unavailable.</p>
      <ExtensionRow v-for="ext in members(id)" :key="ext.name" :extension="ext" :disabled="unavailable(scope(ext))" @set="set(ext, $event)" />
      <p v-if="errors[`pack:${id}`]" class="message-error" role="alert">{{ errors[`pack:${id}`] }}</p>
    </section>
    <section v-if="standalone.length" class="ext-section" aria-label="Standalone extensions">
      <div class="ext-section-heading"><h3>Standalone extensions</h3><span class="hint">Per agent</span></div>
      <p class="hint">Optional extensions that do not belong to an installed pack.</p>
      <div v-for="ext in standalone" :key="ext.name" class="ext-card" :aria-busy="!!pending[scope(ext)]">
        <ExtensionRow :extension="ext" :disabled="unavailable(scope(ext))" @set="set(ext, $event)" />
        <p v-if="pending[scope(ext)]" class="hint" role="status">Saving {{ ext.title }}…</p>
        <p v-if="errors[scope(ext)]" class="message-error" role="alert">{{ errors[scope(ext)] }}</p>
      </div>
    </section>
    <p v-if="data && !data.extensions.length" class="task-empty">No optional agent extensions are available. Fleet core remains always on.</p>
    <FleetButton variant="secondary" ref="navigationTarget" class="" @click="navigateReviews(true)">Pack Reviews</FleetButton>
    </template>
    <section v-else aria-label="Pack reviews">
      <PackReviewsPanel :device-id="device?.id ?? ''" :online="!!device && online">
        <template #navigation><FleetButton variant="secondary" ref="navigationTarget" class="" @click="navigateReviews(false)">Back to packs</FleetButton></template>
      </PackReviewsPanel>
      <p v-if="!device" class="hint" role="status">Select a device to review pack proposals.</p>
    </section>
  </div>
</template>

<style scoped>
.optional-packs { margin-top: 2rem; }
</style>
