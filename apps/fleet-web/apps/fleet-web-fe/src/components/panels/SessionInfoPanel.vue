<!-- Session tab body: heading, agent/model configuration, stats and activity.
     Extracted from Inspector.vue so it can render in the classic sidebar or as
     a free-floating dock panel. -->
<script setup lang="ts">
import FleetButton from "../../design/Button.vue";
import { computed, onUnmounted, useId } from "vue";
import {
  ChevronDown,
  FolderOpen,
  Pencil,
  Server,
} from "@lucide/vue";
import { THINKING_LEVELS, type ThinkingLevel } from "@sdk/api";
import ContextBar from "../ContextBar.vue";
import AgentActivity from "../AgentActivity.vue";
import TypingEllipsis from "../../design/TypingEllipsis.vue";
import {
  icon,
  attempt,
  notify,
  number,
  ui,
} from "../../client/store";

import { useChat } from "../../client/chat";
import ModelPicker from "../ModelPicker.vue";
import { isDockActive } from "../../client/dock";
const modelOwner = useId();
const modelsOpen = computed(() => ui.dialog?.kind === "models" && ui.dialog.owner === modelOwner);
onUnmounted(() => { if (modelsOpen.value) ui.dialog = undefined; });
const { agentHandle, agentState, busy, currentModel, detail, device, refreshDetail, sessionHandle, sessionSummary, tasks, usage } = useChat();
const background = computed(() => tasks.value.filter((t) => t.background).length);
const usageRows = computed(() => [
  { label: "Input", tokens: usage.value.input, cost: usage.value.inputCost },
  { label: "Output", tokens: usage.value.output, cost: usage.value.outputCost },
  { label: "Cache read", tokens: usage.value.cacheRead, cost: usage.value.cacheReadCost },
  { label: "Cache write", tokens: usage.value.cacheWrite, cost: usage.value.cacheWriteCost },
]);

function configure(
  patch: Parameters<NonNullable<typeof agentHandle.value>["configure"]>[0],
  done?: string,
) {
  void attempt(async () => {
    await agentHandle.value!.configure(patch);
    await refreshDetail();
    if (done) notify(done);
  });
}

function changeTurnLimit(event: Event) {
  const input = event.target as HTMLInputElement;
  if (!input.validity.valid) {
    input.reportValidity();
    return;
  }
  configure(
    { maxTurns: input.value === "" ? null : input.valueAsNumber },
    "Tool-round limit updated.",
  );
}

function renameSession() {
  const handle = sessionHandle.value;
  if (!handle) return;
  ui.dialog = {
    kind: "prompt",
    title: "Rename session",
    label: "Session name",
    value: sessionSummary.value?.name ?? "",
    submit: "Save name",
    run: (name) => handle.rename(name),
  };
}

</script>

<template>
  <section class="session-heading">
    <h1>
      <template v-if="sessionSummary"
        ><span>{{ sessionSummary.name }}</span></template
      >
      <span v-else class="inline-wait" role="status">Loading session<TypingEllipsis /></span
      ><FleetButton variant="icon" icon-only
        class=""
        title="Rename session"
        aria-label="Rename session"
        @click="renameSession"
      >
        <Pencil :size="18" />
      </FleetButton>
    </h1>
    <FleetButton variant="secondary"
      class="path cwd-button"
      :title="sessionSummary?.cwd"
      aria-label="Show full working directory"
      @click="ui.dialog = { kind: 'path', path: sessionSummary?.cwd ?? '' }"
    >
      <FolderOpen :size="18" /><span class="cwd-trail" dir="rtl"
        ><bdi dir="ltr">{{ sessionSummary?.cwd }}</bdi></span
      >
    </FleetButton>
    <div class="session-status">
      <span class="status-pill" :class="{ working: busy }"
        ><i />{{ busy ? "Working" : "Idle" }}</span
      ><span v-if="background" class="background-pill">{{ background }} background</span
      ><span class="saved"><Server :size="18" />{{ device?.id }}</span>
    </div>
  </section>
  <section class="model-section">
    <div class="section-label">
      <span>AGENT</span>
    </div>
    <FleetButton variant="secondary" class="model-button" @click="ui.dialog = { kind: 'models', ...(isDockActive() ? { owner: modelOwner } : {}) }">
      <img :src="icon(agentState.agent.model?.modelId)" alt="" />
      <div>
        <strong>{{ currentModel?.name ?? agentState.agent.model?.modelId ?? (agentState.ready ? "No model configured" : "Loading…") }}</strong>
        <small>{{ currentModel?.tier ?? "" }} / {{ agentState.agent.model?.provider ?? "" }}</small>
      </div>
      <ChevronDown :size="18" />
    </FleetButton>
    <ModelPicker v-if="modelsOpen" @close="ui.dialog = undefined" />
    <div class="thinking-row">
      <span>Thinking</span
      ><select
        aria-label="Thinking level"
        :value="agentState.agent.thinkingLevel ?? 'low'"
        @change="
          configure(
            { thinkingLevel: ($event.target as HTMLSelectElement).value as ThinkingLevel },
            `Thinking ${($event.target as HTMLSelectElement).value}. Used on the next turn.`,
          )
        "
      >
        <option v-for="level in THINKING_LEVELS" :key="level">{{ level }}</option>
      </select>
    </div>
    <label v-if="device?.info?.capabilities?.includes('max-turns')" class="thinking-row">
      <span>Tool-round limit</span>
      <input
        class="turn-limit-input"
        type="number"
        min="1"
        step="1"
        :max="Number.MAX_SAFE_INTEGER"
        placeholder="Unlimited"
        :value="detail?.config.maxTurns ?? ''"
        aria-label="Maximum tool rounds per run"
        title="Blank means unlimited. A run at its limit can be continued without adding a message."
        @change="changeTurnLimit"
      />
    </label>
    <ContextBar />
    <section class="stats-section" aria-labelledby="stats-title">
      <div class="section-label"><span id="stats-title">STATS</span></div>
      <div class="metrics">
        <div :title="`${usage.tokens.toLocaleString('en-US')} total tokens`">
          <span>{{ number(usage.tokens) }}</span><small>total tokens</small>
        </div>
        <div><span>${{ usage.cost.toFixed(4) }}</span><small>agent cost</small></div>
        <div><span>{{ detail?.tools.length ?? 0 }}</span><small>tools</small></div>
      </div>
      <table class="usage-breakdown" aria-label="Agent token and cost breakdown">
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Tokens</th>
            <th scope="col">Cost (USD)</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in usageRows" :key="row.label">
            <th scope="row">{{ row.label }}</th>
            <td>{{ row.tokens.toLocaleString('en-US') }}</td>
            <td>${{ row.cost.toFixed(4) }}</td>
          </tr>
        </tbody>
      </table>
    </section>
    <AgentActivity />
  </section>
</template>

<style scoped>
.inline-wait { display: inline-flex; align-items: center; gap: 8px; color: var(--muted); }
.inline-wait .typing { gap: 2.5px; padding-block: 6px; }
</style>
