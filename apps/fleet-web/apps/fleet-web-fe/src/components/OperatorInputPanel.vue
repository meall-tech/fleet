<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { OperatorInputRequest } from "@sdk/operator-input";
import { cancelOperatorInput, listOperatorInputs, replyOperatorInput } from "../client/operator-input";

import { inputAttention } from "../client/input-attention";
import TypingEllipsis from "../design/TypingEllipsis.vue";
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
const busy = ref<Record<string, boolean>>({});
const changeNotice = ref("");
let initialized = false;
const completed = new Set<string>();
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
  changeNotice.value = "";
  clearReplies();
  busy.value = {};
  initialized = false;
  completed.clear();
  requests.value = [];
}
async function refresh(deviceId: string, sessionId: string) {
  if (controller) return;
  const current = (controller = new AbortController());
  const run = generation;
  loading.value = !initialized;
  try {
    const result = await listOperatorInputs(deviceId, sessionId, current.signal);
    if (run !== generation || current.signal.aborted) return;
    delete errors.value._list;
    const pending = result.filter((request) => request.state === "pending" && !completed.has(request.id));
    const nextIds = new Set(pending.map((request) => request.id));
    for (const id of Object.keys(replies.value)) if (!nextIds.has(id)) delete replies.value[id];
    const previous = new Set(requests.value.map(request => request.id));
    const added = pending.filter(request => !previous.has(request.id)).length;
    if (added) changeNotice.value = `${added} new operator input request${added === 1 ? "" : "s"}.`;
    else if (pending.length !== requests.value.length) changeNotice.value = "Operator input requests updated.";
    requests.value = pending;
  } catch (error) {
    if (!current.signal.aborted && run === generation)
      errors.value = { ...errors.value, _list: error instanceof Error ? error.message : String(error) };
  } finally {
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId) { loading.value = false; initialized = true; controller = undefined; }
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

async function answer(request: OperatorInputRequest, choice?: string) {
  const deviceId = props.deviceId;
  const sessionId = props.sessionId;
  if (!deviceId || !sessionId || request.state !== "pending" || busy.value[request.id]) return;
  const run = generation;
  const value = choice ?? replies.value[request.id] ?? "";
  busy.value[request.id] = true;
  if (request.secret) delete replies.value[request.id];
  delete errors.value[request.id];
  try {
    await replyOperatorInput(deviceId, sessionId, request.id, value);
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId) { completed.add(request.id); requests.value = requests.value.filter(item => item.id !== request.id); delete replies.value[request.id]; void refresh(deviceId, sessionId); }
  } catch (error) {
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId)
      errors.value = { ...errors.value, [request.id]: request.secret ? "Operation failed. Enter the secret again to retry." : error instanceof Error ? error.message : String(error) };
  } finally { if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId) delete busy.value[request.id]; }
}
async function cancel(request: OperatorInputRequest) {
  const deviceId = props.deviceId;
  const sessionId = props.sessionId;
  if (!deviceId || !sessionId || busy.value[request.id]) return;
  const run = generation;
  busy.value[request.id] = true;
  delete errors.value[request.id];
  if (request.secret) delete replies.value[request.id];
  try {
    await cancelOperatorInput(deviceId, sessionId, request.id);
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId) { completed.add(request.id); requests.value = requests.value.filter(item => item.id !== request.id); delete replies.value[request.id]; void refresh(deviceId, sessionId); }
  } catch (error) {
    if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId)
      errors.value = { ...errors.value, [request.id]: request.secret ? "Operation failed. Enter the secret again to retry." : error instanceof Error ? error.message : String(error) };
  } finally { if (run === generation && props.deviceId === deviceId && props.sessionId === sessionId) delete busy.value[request.id]; }
}
</script>

<template>
  <span class="operator-input-announcement" role="status" aria-live="polite" aria-atomic="true">{{ changeNotice }}</span>
  <p v-if="deviceId && sessionId && !supported" class="operator-input-unavailable" role="status">
    This core does not advertise operator input support. Update the core to use operator prompts.
  </p>
  <span v-if="deviceId && sessionId && supported && loading" class="operator-input-loading" role="status">Loading operator requests…
    <TypingEllipsis />
  </span>
  <section v-if="otherAgents.length || (supported && (ownRequests.length || errors._list))" class="operator-inputs" aria-label="Operator input requests">
    <FleetButton variant="secondary" v-for="id in otherAgents" :key="id.key" class="input-pill" @click="select(id)">✋ Agent #{{ id.agentId }} needs input</FleetButton>
    <article v-for="request in ownRequests" :key="request.id" class="operator-input-card">
      <header><strong>{{ request.title }}</strong><span>Agent #{{ request.agentId }}</span></header>
      <p>{{ request.prompt }}</p>
      <p v-if="request.secret" class="operator-input-boundary">
        Secret reply is sent to the approved pack runtime only; it is not shown to the agent model.
      </p>
      <form @submit.prevent="answer(request)">
        <fieldset :disabled="busy[request.id]" :aria-busy="busy[request.id] || undefined">
        <template v-if="request.choices?.length && request.choices.length <= 3 && !request.secret">
          <FleetButton variant="secondary" v-for="choice in request.choices" :key="choice" type="button" @click="answer(request, choice)">{{ choice }}</FleetButton>
        </template>
        <select v-else-if="request.choices?.length && !request.secret" v-model="replies[request.id]" required aria-label="Choose a reply">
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
        <FleetButton variant="secondary" v-if="!request.choices?.length || request.choices.length > 3 || request.secret" type="submit"><span aria-hidden="true">↑</span> Send reply</FleetButton>
        <FleetButton variant="secondary" type="button" class="" @click="cancel(request)"><span aria-hidden="true">×</span> Cancel request</FleetButton>
        <span v-if="busy[request.id]" role="status">Working…</span>
        </fieldset>
      </form>
      <p v-if="errors[request.id]" class="message-error" role="alert">{{ errors[request.id] }}</p>
    </article>
    <p v-if="errors._list" class="message-error" role="alert">Could not load operator requests: {{ errors._list }}</p>
  </section>
</template>

<style scoped>
.input-pill { color: var(--warn-strong); border: 1px solid currentColor; border-radius: 999px; padding: 5px 12px; justify-self: start; }
.operator-input-announcement { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.operator-input-unavailable { margin: 10px 20px; color: var(--muted); font-size: 13px; }
/* issue-121: animated polling wait (#29 layout kept minimal: inline, same flow). */
.operator-input-loading { display: inline-flex; align-items: center; gap: 8px; color: var(--muted); font-size: 13px; }
.operator-input-loading .typing { gap: 2.5px; padding-block: 6px; }
.operator-inputs { display: grid; gap: 10px; padding-block: 12px; border-top: 1px solid var(--line); }
.operator-input-card { min-width: 0; overflow-wrap: anywhere; padding: 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); }
.operator-input-card header { display: flex; justify-content: space-between; gap: 12px; }
.operator-input-card header span, .operator-input-boundary { color: var(--muted); font-size: 12px; }
.operator-input-card p { margin: 8px 0; white-space: pre-wrap; }
.operator-input-card fieldset { display: flex; flex-wrap: wrap; gap: 8px; border: 0; padding: 0; margin: 0; min-width: 0; }
.operator-input-card button { white-space: normal; overflow-wrap: anywhere; max-width: 100%; }
.operator-input-card :focus-visible { outline: var(--focus-ring); outline-offset: var(--ring-offset); }
.operator-input-card input, .operator-input-card select { min-width: 0; flex: 1; }
@media (max-width: 640px) { .operator-input-card form { flex-wrap: wrap; } }
</style>
