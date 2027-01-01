<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import Badge from "../design/Badge.vue";
import { ref, shallowRef, watch } from "vue";
import type { PackProposal } from "@sdk/pack-workflow";
import { decidePackProposal, getPackProposal } from "../client/packReviews";
import { loadDevicePacks } from "../client/packRuntime";
import { useChat } from "../client/chat";
const { refreshDetail, target: selected } = useChat();

const props = defineProps<{ deviceId: string; proposalId: string }>();
const proposal = shallowRef<PackProposal>();
const error = ref("");
const loading = ref(false);
const deciding = ref(false);
const authoritative = ref(false);
const note = ref("");
let active: { deviceId: string; controller: AbortController; refresh: () => Promise<void> } | undefined;
watch(() => proposal.value?.status, (status, previous) => {
  if (status !== "applied" || previous === "applied") return;
  void loadDevicePacks(props.deviceId);
  if (selected.value?.deviceId === props.deviceId) void refreshDetail();
});

watch(() => [props.deviceId, props.proposalId] as const, ([deviceId, id], _old, cleanup) => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  proposal.value = undefined;
  error.value = "";
  note.value = "";
  deciding.value = false;
  authoritative.value = false;
  const refresh = async () => {
    clearTimeout(timer);
    const current = ++sequence;
    loading.value = true;
    try {
      const data = await getPackProposal(deviceId, id, controller.signal);
      if (controller.signal.aborted || sequence !== current) return;
      proposal.value = data;
      authoritative.value = true;
      error.value = "";
    } catch (e) {
      if (controller.signal.aborted || sequence !== current) return;
      authoritative.value = false;
      error.value = (e as Error).message;
    } finally {
      if (!controller.signal.aborted && sequence === current) {
        loading.value = false;
        if (!authoritative.value || proposal.value?.status === "pending" || proposal.value?.status === "applying" || proposal.value?.status === "approved") timer = setTimeout(() => void refresh(), 3000);
      }
    }
  };
  active = { deviceId, controller, refresh };
  const focus = () => { if (!deciding.value) void refresh(); };
  window.addEventListener("focus", focus);
  cleanup(() => {
    controller.abort();
    clearTimeout(timer);
    window.removeEventListener("focus", focus);
    if (active?.controller === controller) active = undefined;
  });
  void refresh();
}, { immediate: true });

async function decide(approved: boolean) {
  const current = active;
  const reviewed = proposal.value;
  if (!current || !reviewed || !authoritative.value || reviewed.status !== "pending" || deciding.value) return;
  deciding.value = true;
  error.value = "";
  try {
    const decision = await decidePackProposal(current.deviceId, reviewed, approved, note.value, current.controller.signal);
    if (active === current) {
      proposal.value = decision;
      authoritative.value = true;
      await current.refresh();
    }
  } catch (e) {
    if (!current.controller.signal.aborted && active === current) {
      authoritative.value = false;
      error.value = `${(e as Error).message}. Refresh the proposal before retrying; a decision may already be recorded.`;
    }
  } finally {
    if (active === current) deciding.value = false;
  }
}
</script>

<template>
  <section class="pack-review-card" :data-proposal-id="proposalId" :aria-busy="loading || deciding" :aria-label="`Pack ${proposal?.replaces ? 'update' : 'installation'} review ${proposalId}`">
    <header><strong>Pack {{ proposal?.replaces ? 'update' : 'installation' }} review</strong><Badge v-if="proposal" tone="accent" role="status">{{ proposal.status }}</Badge></header>
    <p v-if="!proposal && loading" role="status">Loading authoritative proposal…</p>
    <template v-if="proposal">
      <h3>{{ proposal.manifest.title }} <small>v{{ proposal.manifest.version }}</small></h3>
      <p>{{ proposal.manifest.description }}</p>
      <dl class="review-facts">
        <dt>Pack identity</dt><dd><code>{{ proposal.manifest.id }}</code> · v{{ proposal.manifest.version }}</dd>
        <template v-if="proposal.replaces">
          <dt>Updating from</dt><dd>v{{ proposal.replaces.version }} → v{{ proposal.manifest.version }}</dd>
          <dt>Previous SHA-256</dt><dd><code>{{ proposal.replaces.archiveSha256 }}</code></dd>
        </template>
        <dt>SHA-256</dt><dd><code>{{ proposal.sha256 }}</code></dd>
        <dt>Archive size</dt><dd>{{ proposal.size.toLocaleString() }} bytes</dd>
        <dt>Requested</dt><dd>{{ new Date(proposal.createdAt).toLocaleString() }}</dd>
        <template v-if="proposal.decidedAt"><dt>Decided</dt><dd>{{ new Date(proposal.decidedAt).toLocaleString() }}</dd></template>
        <dt>Exact target</dt><dd>Device {{ deviceId }} · session <code>{{ proposal.sessionId }}</code> · agent {{ proposal.agentId }}</dd>
        <dt>Activation scope</dt><dd>{{ proposal.manifest.activation === 'core' ? 'Device-wide runtime' : 'Selected agent' }} · {{ proposal.activate ? 'Activate after install' : 'Install only, do not activate' }}</dd>
        <dt>Agent extensions</dt><dd>{{ proposal.extensions.length ? proposal.extensions.join(', ') : 'None requested' }}</dd>
        <dt>Dependencies</dt><dd>{{ proposal.manifest.requires?.join(', ') || 'None' }}</dd>
      </dl>
      <details open><summary>Declared access</summary><ul v-if="proposal.manifest.access?.length"><li v-for="(access, index) in proposal.manifest.access" :key="index"><strong>{{ access.kind }}</strong>: {{ access.description }}<span v-if="access.targets?.length"> · {{ access.targets.join(', ') }}</span></li></ul><p v-else>No access declarations. This is not a sandbox or a guarantee of safety.</p></details>
      <details open><summary>Validation report</summary><p>Static checks: <strong>{{ proposal.validation.static.status }}</strong> · Isolated runtime: <strong>{{ proposal.validation.runtime.status }}</strong></p><p class="hint">Not-run validation is not a pass. Candidate output below is untrusted plain text, not a safety guarantee. Packs execute trusted code after approval.</p><pre class="review-report" tabindex="0">{{ JSON.stringify(proposal.validation, null, 2) }}</pre></details>
      <details><summary>Exact manifest and compatibility</summary><pre class="review-report" tabindex="0">{{ JSON.stringify(proposal.manifest, null, 2) }}</pre></details>
      <p v-if="proposal.error" class="message-error" role="alert">{{ proposal.error }}</p>
      <p v-if="proposal.note">Decision note: {{ proposal.note }}</p>
      <div v-if="proposal.status === 'pending'" class="review-decision">
        <label :for="`review-note-${proposalId}`">Optional decision note</label><textarea :id="`review-note-${proposalId}`" v-model="note" :disabled="deciding" maxlength="2000" rows="2" />
        <div class="artifact-actions" role="group" aria-label="Pack review decision"><FleetButton variant="primary" class="" :disabled="!authoritative || loading || deciding" @click="decide(true)">Approve exact archive</FleetButton><FleetButton variant="secondary" class="" :disabled="!authoritative || loading || deciding" @click="decide(false)">Decline</FleetButton></div>
      </div>
      <p v-else-if="proposal.status === 'applying' || proposal.status === 'approved'" role="status">Approved archive is being applied. Status updates automatically.</p>
    </template>
    <p v-if="error" class="message-error" role="alert">{{ error }}</p>
    <FleetButton variant="secondary" class="" :disabled="loading || deciding" @click="active?.refresh()">Refresh proposal</FleetButton>
  </section>
</template>
