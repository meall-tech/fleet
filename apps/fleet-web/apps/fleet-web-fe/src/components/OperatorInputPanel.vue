<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { OperatorInputRequest } from "@sdk/operator-input";
import { cancelOperatorInput, listOperatorInputs, replyOperatorInput } from "../client/operator-input";

import { inputAttention, inputSessionKey } from "../client/input-attention";
const props = defineProps<{ deviceId?: string; sessionId?: string; supported: boolean }>();
import { selected, select } from "../client/store";
const ownRequests = computed(() => requests.value.filter(r => props.deviceId === selected.value?.deviceId && props.sessionId === selected.value?.sessionId && r.agentId === String(selected.value?.agentId)));
const otherAgents = computed(() => Object.entries(inputAttention.value).flatMap(([key, ids]) => {
  const [deviceId, sessionId] = JSON.parse(key) as [string, string];
  return ids.filter(id => !(deviceId === selected.value?.deviceId && sessionId === selected.value?.sessionId && id === String(selected.value?.agentId))).map(id => ({ key: `${key}:${id}`, deviceId, sessionId, agentId: Number(id) }));
}));
const requests = ref<OperatorInputRequest[]>([]);
const replies = ref<Record<string, string>>({});
const errors = ref<Record<string, string>>({});
const loading = ref(false);
let controller: AbortController | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let generation = 0;

function clearReplies() {
  replies.value = {};
}
function stop() {
  generation++;
  controller?.abort();
  controller = undefined;
  if (timer) clearInterval(timer);
  timer = undefined;
  clearReplies();
  requests.value = [];
}
async function refresh(deviceId: string, sessionId: string) {
  controller?.abort();
  const current = (controller = new AbortController());
  const run = generation;
  loading.value = true;
  try {
    const result = await listOperatorInputs(deviceId, sessionId, current.signal);
    if (run !== generation || current.signal.aborted) return;
    delete errors.value._list;
    const pending = result.filter((request) => request.state === "pending");
    const nextIds = new Set(pending.map((request) => request.id));
    for (const id of Object.keys(replies.value)) if (!nextIds.has(id)) delete replies.value[id];
    requests.value = pending;
    inputAttention.value[inputSessionKey(deviceId, sessionId)] = [...new Set(pending.map(r => r.agentId))];
  } catch (error) {
    if (!current.signal.aborted && run === generation)
      errors.value = { ...errors.value, _list: error instanceof Error ? error.message : String(error) };
  } finally {
    if (run === generation) loading.value = false;
  }
}
watch(
  () => [props.deviceId, props.sessionId, props.supported, selected.value?.agentId] as const,
  ([deviceId, sessionId, supported]) => {
    stop();
    errors.value = {};
    if (!supported || !deviceId || !sessionId) return;
    void refresh(deviceId, sessionId);
    timer = setInterval(() => void refresh(deviceId, sessionId), 2500);
  },
  { immediate: true },
);
onBeforeUnmount(stop);

async function answer(request: OperatorInputRequest) {
  const deviceId = props.deviceId;
  const sessionId = props.sessionId;
  const run = generation;
  if (!deviceId || !sessionId || request.state !== "pending") return;
  const value = replies.value[request.id] ?? "";
  delete replies.value[request.id];
  delete errors.value[request.id];
  try {
    await replyOperatorInput(deviceId, sessionId, request.id, value);
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId) void refresh(deviceId, sessionId);
  } catch (error) {
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId)
      errors.value = { ...errors.value, [request.id]: error instanceof Error ? error.message : String(error) };
  }
}
async function cancel(request: OperatorInputRequest) {
  const deviceId = props.deviceId;
  const sessionId = props.sessionId;
  const run = generation;
  if (!deviceId || !sessionId) return;
  delete replies.value[request.id];
  try {
    await cancelOperatorInput(deviceId, sessionId, request.id);
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId) void refresh(deviceId, sessionId);
  } catch (error) {
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId)
      errors.value = { ...errors.value, [request.id]: error instanceof Error ? error.message : String(error) };
  }
}
</script>

<template>
  <p v-if="deviceId && sessionId && !supported" class="operator-input-unavailable" role="status">
    This core does not advertise operator input support. Update the core to use operator prompts.
  </p>
  <section v-if="otherAgents.length || (supported && (ownRequests.length || errors._list))" class="operator-inputs" aria-label="Operator input requests">
    <button v-for="id in otherAgents" :key="id.key" class="input-pill" @click="select(id)">✋ Agent #{{ id.agentId }} needs input</button>
    <article v-for="request in ownRequests" :key="request.id" class="operator-input-card">
      <header><strong>{{ request.title }}</strong><span>Agent #{{ request.agentId }}</span></header>
      <p>{{ request.prompt }}</p>
      <p v-if="request.secret" class="operator-input-boundary">
        Secret reply is sent to the approved pack runtime only; it is not shown to the agent model.
      </p>
      <form @submit.prevent="answer(request)">
        <select v-if="request.choices?.length && !request.secret" v-model="replies[request.id]" required aria-label="Choose a reply">
          <option disabled value="">Choose an option</option>
          <option v-for="choice in request.choices" :key="choice" :value="choice">{{ choice }}</option>
        </select>
        <input
          v-else
          v-model="replies[request.id]"
          :type="request.secret ? 'password' : 'text'"
          :autocomplete="request.secret ? 'off' : 'on'"
          :name="request.secret ? 'operator-secret' : 'operator-reply'"
          :aria-label="request.secret ? 'Secret reply' : 'Reply'"
          required
        />
        <button type="submit">Send reply</button>
        <button type="button" class="secondary" @click="cancel(request)">Cancel request</button>
      </form>
      <p v-if="errors[request.id]" class="message-error" role="alert">{{ errors[request.id] }}</p>
    </article>
    <p v-if="errors._list" class="message-error" role="alert">Could not load operator requests: {{ errors._list }}</p>
    <span v-if="loading" class="sr-only" aria-live="polite">Refreshing operator requests</span>
  </section>
</template>

<style scoped>
.input-pill { color: #e8be45; border: 1px solid currentColor; border-radius: 999px; padding: 5px 12px; justify-self: start; }
.operator-input-unavailable { margin: 10px 20px; color: var(--muted); font-size: 13px; }
.operator-inputs { display: grid; gap: 10px; padding: 12px clamp(20px, 3vw, 46px); border-top: 1px solid var(--line); }
.operator-input-card { min-width: 0; overflow-wrap: anywhere; padding: 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); }
.operator-input-card header { display: flex; justify-content: space-between; gap: 12px; }
.operator-input-card header span, .operator-input-boundary { color: var(--muted); font-size: 12px; }
.operator-input-card p { margin: 8px 0; white-space: pre-wrap; }
.operator-input-card form { display: flex; gap: 8px; }
.operator-input-card input, .operator-input-card select { min-width: 0; flex: 1; }
@media (max-width: 640px) { .operator-input-card form { flex-wrap: wrap; } }
</style>
