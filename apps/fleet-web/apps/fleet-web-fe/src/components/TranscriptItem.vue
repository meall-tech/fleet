<script setup lang="ts">
import JsonView from "./JsonView.vue";
import { computed, ref, watch } from "vue";
import { Activity, Braces, Check, GitFork, Info, Layers, Wrench } from "@lucide/vue";
import type { TranscriptItem, ToolCallView } from "@sdk/transcript";
import { markdown } from "../client/markdown";
import { detail, device, selected, json } from "../client/store";
import { runByCall, runById } from "../client/jobs";
import { devicePacks, loadPackUi, packUiAvailable } from "../client/packRuntime";
import JobCard from "./JobCard.vue";
import ArtifactCard from "./ArtifactCard.vue";
import PackReviewCard from "./PackReviewCard.vue";
import { shellTokens, parseJson, jsonTokens } from "../client/jsonPresentation";
import { parseFleetNotice, type FleetNotice } from "../client/toolOutput";
import ImageBlocks from "./ImageBlocks.vue";
import ToolOutputView from "./ToolOutputView.vue";
import FleetNoticeCard from "./FleetNoticeCard.vue";
import TypingEllipsis from "../design/TypingEllipsis.vue";

const answer = computed(() =>
  props.item.kind === "assistant" && !props.item.streaming
    ? props.item.blocks
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("")
    : "",
);
const pureAnswer = computed(() =>
  answer.value.length <= 200000 ? parseJson(answer.value) : undefined,
);
const artifactContext = computed(() => (selected.value ? { ...selected.value } : undefined));
const proposalId = computed(() => {
  if (props.item.kind !== "event" || props.item.entryKind !== "fleet.pack-review") return;
  const id = (props.item.data as { proposalId?: unknown } | undefined)?.proposalId;
  return typeof id === "string" ? id : undefined;
});

const props = defineProps<{ item: TranscriptItem }>();
const emit = defineEmits<{ fork: [entryId: number] }>();
// Fleet system notices (completion follow-ups / job results) arrive as plain
// message text; render them as an in-conversation card instead of agent chat.
const systemNotice = (text: string): FleetNotice | null =>
  // Completion follow-ups / job results also arrive queued as user-kind turns
  // (rendered "YOU"), never written by the human operator.
  props.item.kind === "assistant" || props.item.kind === "user" ? parseFleetNotice(text) : null;
// Assistant-kind items carry text blocks, not a single text field.
const assistantNotice = computed(() =>
  props.item.kind === "assistant" && !props.item.streaming
    ? parseFleetNotice(props.item.blocks.find((b) => b.type === "text")?.text ?? "")
    : null,
);
const anchoredJob = computed(() => {
  const item = props.item;
  if (item.kind !== "event" || item.entryKind !== "demo.job") return;
  const taskId = (item.data as { taskId?: unknown } | undefined)?.taskId;
  // #117: a pruned run survives as a tombstone; without its input and phases the card would be
  // a degraded shell, so the anchor stays an event line instead.
  const run = typeof taskId === "number" ? runById(taskId) : undefined;
  return run && !run.tombstone ? run : undefined;
});
const customTag = ref<string>();
const customContext = ref<Record<string, unknown>>();
let rendererSequence = 0;
watch(
  () =>
    [
      props.item,
      device.value?.id,
      selected.value?.sessionId,
      selected.value?.agentId,
      detail.value?.extensions,
      devicePacks(device.value?.id),
    ] as const,
  async ([item, deviceId, sessionId, agentId]) => {
    const sequence = ++rendererSequence;
    customTag.value = undefined;
    customContext.value = undefined;
    if (
      item.kind !== "event" ||
      item.entryKind === "fleet.pack-review" ||
      !deviceId ||
      !sessionId ||
      agentId === undefined
    )
      return;
    const extensions = new Set(detail.value?.extensions ?? []);
    const packs = devicePacks(deviceId).filter(
      (pack) =>
        packUiAvailable(pack, extensions) &&
        pack.runtime?.uiEntry &&
        pack.components.ui.some((component) => component.entryKinds?.includes(item.entryKind)),
    );
    for (const pack of packs) {
      try {
        const module = await loadPackUi(deviceId, pack);
        if (sequence !== rendererSequence) return;
        const tag = module.transcriptRenderers?.[item.entryKind];
        if (tag) {
          customTag.value = tag;
          customContext.value = { entry: item, data: item.data, deviceId, sessionId, agentId };
          return;
        }
      } catch {
        // A failed optional pack module leaves the built-in event renderer available.
      }
    }
  },
  { immediate: true },
);
const statusLabel = (call: ToolCallView) =>
  call.status === "error"
    ? "Error"
    : call.status === "done"
      ? "Done"
      : call.status === "sleeping"
        ? "Sleeping"
        : call.status === "waiting"
          ? "Waiting"
          : call.status === "pending"
            ? "Pending"
            : "Running";
const entryClass = (item: TranscriptItem) =>
  item.kind === "user"
    ? "pi-user"
    : item.kind === "assistant"
      ? item.streaming
        ? "live-generation"
        : "pi-assistant"
      : item.kind === "tool-result"
        ? "pi-tool-result"
        : item.kind === "tool"
          ? "live-tool-entry"
          : item.kind === "artifact"
            ? "fleet-artifact"
            : item.entryKind.replaceAll(".", "-");
</script>

<template>
  <article class="entry" :class="entryClass(item)">
    <template v-if="item.kind === 'user'"
      ><div class="message-label">{{ systemNotice(item.text) ? 'SYSTEM' : 'YOU' }} <span>#{{ item.id }}</span></div>
      <FleetNoticeCard v-if="systemNotice(item.text)" :notice="systemNotice(item.text)!" />
      <div v-else class="user-message">{{ item.text }}</div>
      <ImageBlocks :images="item.images" label="User image"
    /></template>
    <template v-else-if="item.kind === 'assistant'"
      ><div class="message-label">
        {{ assistantNotice ? 'SYSTEM' : 'AGENT' }}
        <span v-if="item.streaming" class="streaming">Working</span
        ><span v-else>#{{ item.id }}</span
        ><button type="button"
          v-if="!item.streaming"
          class="fork-button"
          :aria-label="`Fork at entry ${item.id}`"
          title="Fork from this entry. App State stays shared."
          @click="emit('fork', item.id as number)"
        >
          <GitFork :size="18" aria-hidden="true" />
        </button>
      </div>
      <JsonView v-if="pureAnswer" :text="answer" /><template v-for="(b, j) in item.blocks" :key="j"
        ><FleetNoticeCard
          v-if="b.type === 'text' && !pureAnswer && systemNotice(b.text)"
          :notice="systemNotice(b.text)!"
        />
        <div
          v-else-if="b.type === 'text' && !pureAnswer"
          class="markdown"
          v-html="markdown(b.text, artifactContext)" />
        <details v-else-if="b.type === 'thinking'" class="thinking">
          <summary>Thinking</summary>
          <div>{{ b.text }}</div>
        </details>
        <details
          v-else-if="b.type === 'tool'"
          class="tool-call"
          :class="{ failed: b.call.status === 'error' }"
          :data-call-id="b.call.callId"
        >
          <summary>
            <Info v-if="b.call.status === 'error'" :size="18" />
            <Check v-else-if="b.call.status === 'done'" :size="18" />
            <Activity
              v-else-if="['pending', 'running', 'sleeping', 'waiting'].includes(b.call.status)"
              :size="18"
            />
            <Wrench v-else :size="18" /><strong>{{ b.call.name }}</strong
            ><code class="json-highlight"><span v-for="(token, i) in jsonTokens(json(b.call.args) ?? '').slice(0, 60)" :key="i" :class="token.type">{{ token.text }}</span></code>
            <span class="tool-status">{{ statusLabel(b.call) }}</span>
          </summary>
          <div class="tool-section-label">Input</div>
          <template
            v-if="b.call.name === 'bash' && typeof (b.call.args as any)?.command === 'string'"
            ><div class="tool-section-label">Shell command</div>
            <pre
              class="shell-command"
            ><code><span v-for="(token,k) in shellTokens((b.call.args as any).command)" :key="k" :class="`shell-${token.type}`">{{ token.text }}</span></code></pre>
            <div class="tool-section-label">All input fields</div></template
          >
          <JsonView :text="json(b.call.args) ?? ''" />
          <template v-if="b.call.result !== undefined">
            <div class="tool-section-label">
              <span>Result</span>
              <button type="button"
                v-if="b.call.resultEntryId !== undefined"
                class="fork-button"
                :aria-label="`Fork at entry ${b.call.resultEntryId}`"
                title="Fork after this result"
                @click="emit('fork', b.call.resultEntryId!)"
              >
                <GitFork :size="18" aria-hidden="true" />
              </button>
            </div>
            <ToolOutputView :text="b.call.result ?? ''" variant="json" />
          </template>
          <template v-else-if="b.call.output">
            <div class="tool-section-label">Live output</div>
            <ToolOutputView :text="b.call.output" variant="plain" />
          </template>
          <div v-if="b.call.parentCallId" class="tool-section-label">
            Nested call · parent {{ b.call.parentCallId }}
          </div>
          <template v-if="b.call.details !== undefined">
            <div class="tool-section-label">Details</div>
            <JsonView :text="json(b.call.details) ?? ''" />
          </template>
          <template v-if="b.call.diagnostics?.length">
            <div class="tool-section-label">Diagnostics</div>
            <JsonView :text="json(b.call.diagnostics) ?? ''" />
          </template>
          <div v-if="b.call.droppedBytes || b.call.droppedLines" class="tool-section-label">
            Output omitted: {{ b.call.droppedBytes ?? 0 }} bytes,
            {{ b.call.droppedLines ?? 0 }} lines
          </div>
          <div v-if="b.call.summary?.error" class="tool-section-label">
            {{ b.call.summary.error }}
          </div>
        </details>
        <ImageBlocks
          v-if="b.type === 'tool'"
          :images="b.call.images"
          :label="`${b.call.name} result image`" />
        <JobCard
          v-if="b.type === 'tool' && b.call.name === 'run_durable_job' && runByCall(b.call.callId)"
          :run="runByCall(b.call.callId)!"
      /></template>
      <div v-if="item.streaming && !item.blocks.length"><TypingEllipsis /></div>
      <div v-if="item.error" class="message-error">{{ item.error }}</div></template
    >
    <template v-else-if="item.kind === 'tool-result'"
      ><details class="tool-result" :class="{ failed: item.isError }">
        <summary>
          <Check v-if="!item.isError" :size="18" /><Info v-else :size="18" /><strong>{{
            item.name
          }}</strong
          ><span>{{ item.isError ? "error" : "result" }}</span
          ><button type="button"
            class="fork-button"
            :aria-label="`Fork at entry ${item.id}`"
            @click.prevent="emit('fork', item.id)"
          >
            <GitFork :size="18" aria-hidden="true" />
          </button>
        </summary>
        <ToolOutputView :text="item.text ?? ''" variant="json" />
      </details>
      <ImageBlocks :images="item.images" :label="`${item.name} result image`"
    /></template>
    <div v-else-if="item.kind === 'tool'" class="live-tool">
      <div>
        <Activity
          v-if="['pending', 'running', 'sleeping', 'waiting'].includes(item.call.status)"
          :size="18"
        />
        <Wrench v-else :size="18" /><strong>{{ item.call.name }}</strong
        ><span>{{ statusLabel(item.call) }}</span>
      </div>
      <div v-if="item.call.parentCallId" class="tool-section-label">
        Nested call · parent {{ item.call.parentCallId }}
      </div>
      <ToolOutputView v-if="item.call.output" :text="item.call.output" variant="plain" />
      <template v-if="item.call.details !== undefined">
        <div class="tool-section-label">Details</div>
        <JsonView :text="json(item.call.details) ?? ''" />
      </template>
      <template v-if="item.call.diagnostics?.length">
        <div class="tool-section-label">Diagnostics</div>
        <JsonView :text="json(item.call.diagnostics) ?? ''" />
      </template>
      <div v-if="item.call.droppedBytes || item.call.droppedLines" class="tool-section-label">
        Output omitted: {{ item.call.droppedBytes ?? 0 }} bytes,
        {{ item.call.droppedLines ?? 0 }} lines
      </div>
      <div v-if="item.call.summary?.error" class="tool-section-label">
        {{ item.call.summary.error }}
      </div>
      <JobCard
        v-if="item.call.name === 'run_durable_job' && runByCall(item.call.callId)"
        :run="runByCall(item.call.callId)!"
      />
    </div>
    <template v-else-if="item.kind === 'artifact'">
      <ArtifactCard
        v-if="artifactContext"
        :artifact="item.artifact"
        :text="item.text"
        :context="artifactContext"
      />
      <p v-else class="event-line">
        {{ item.artifact.name }} · Select its conversation to open this file.
      </p>
    </template>
    <PackReviewCard
      v-else-if="proposalId && artifactContext"
      :proposal-id="proposalId"
      :device-id="artifactContext.deviceId"
    />
    <component
      v-else-if="customTag && customContext"
      :is="customTag"
      :entry="customContext.entry"
      :data="customContext.data"
      :device-id="customContext.deviceId"
      :session-id="customContext.sessionId"
      :agent-id="customContext.agentId"
    />
    <JobCard v-else-if="anchoredJob" :run="anchoredJob" />
    <template v-else
      ><div class="event-line">
        <Braces v-if="item.entryKind === 'demo.state-change'" :size="18" /><Layers
          v-else
          :size="18"
        /><span>{{ item.text }}</span
        ><button type="button"
          class="fork-button"
          :aria-label="`Fork at entry ${item.id}`"
          @click="emit('fork', item.id)"
        >
          <GitFork :size="18" aria-hidden="true" />
        </button>
      </div>
      <details v-if="item.note" class="raw">
        <summary>Context note</summary>
        <pre>{{ item.note }}</pre>
      </details></template
    >
  </article>
</template>

<style scoped>
.shell-string {
  color: var(--accent);
}
.shell-operator {
  font-weight: bold;
}
.shell-command {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 24rem;
  overflow: auto;
}
</style>
