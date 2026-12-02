<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { ref, shallowRef, watch } from "vue";
import type { PackProposal } from "@sdk/pack-workflow";
import { listPackProposals } from "../client/packReviews";
import PackReviewCard from "./PackReviewCard.vue";

const props = defineProps<{ deviceId: string; online: boolean }>();
const proposals = shallowRef<PackProposal[]>([]);
const loading = ref(false);
const error = ref("");
const expanded = ref<Record<string, boolean>>({});
let refresh: (() => Promise<void>) | undefined;
watch(() => [props.deviceId, props.online] as const, ([deviceId, online], _old, cleanup) => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  proposals.value = [];
  expanded.value = {};
  error.value = "";
  loading.value = false;
  const load = async () => {
    clearTimeout(timer);
    if (!online) return;
    const current = ++sequence;
    loading.value = true;
    try {
      const rows = await listPackProposals(deviceId, controller.signal);
      if (!controller.signal.aborted && current === sequence) {
        proposals.value = rows;
        error.value = "";
      }
    } catch (e) {
      if (!controller.signal.aborted && current === sequence) error.value = (e as Error).message;
    } finally {
      if (!controller.signal.aborted && current === sequence) {
        loading.value = false;
        timer = setTimeout(() => void load(), 10000);
      }
    }
  };
  refresh = load;
  cleanup(() => { controller.abort(); clearTimeout(timer); if (refresh === load) refresh = undefined; });
  void load();
}, { immediate: true });
</script>

<template>
  <section class="ext-section" aria-label="Device pack reviews">
    <h3>Pack reviews</h3>
    <p class="hint">Device-wide operator inbox. Each review retains its original session and agent target, including entries inherited by forks.</p>
    <div class="review-controls">
      <slot name="navigation" />
      <FleetButton variant="secondary" class="" :disabled="!online || loading" @click="refresh?.()">Refresh reviews</FleetButton>
    </div>
    <p v-if="!online" class="hint">Connect to this device to review proposals.</p>
    <p v-else-if="loading && !proposals.length" role="status">Loading reviews…</p>
    <p v-else-if="!error && !proposals.length" class="hint">No pack proposals.</p>
    <p v-if="error" class="message-error" role="alert">{{ error }}</p>
    <details v-for="proposal in proposals" :key="`${deviceId}:${proposal.id}`" class="pack-review-inbox-item" @toggle="expanded[proposal.id] = ($event.target as HTMLDetailsElement).open">
      <summary>{{ proposal.manifest.title }} · {{ proposal.status }} · {{ new Date(proposal.createdAt).toLocaleString() }}</summary>
      <PackReviewCard v-if="expanded[proposal.id] && online" :device-id="deviceId" :proposal-id="proposal.id" />
    </details>
  </section>
</template>

<style scoped>
.review-controls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; width: 100%; }
.review-controls :deep(button) { width: 100%; min-width: 0; white-space: normal; overflow-wrap: anywhere; }
</style>
