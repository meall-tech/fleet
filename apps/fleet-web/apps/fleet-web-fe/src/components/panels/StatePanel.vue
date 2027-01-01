<!-- App State tab body, extracted from Inspector.vue so it can also render as a
     free-floating dock panel. -->
<script setup lang="ts">
import FleetButton from "../../design/Button.vue";
import { computed, ref, useId, watch } from "vue";
import { Braces } from "@lucide/vue";
import type { StateChange } from "@sdk/app-state";
import JsonView from "../JsonView.vue";
import HighlightedEditor from "../HighlightedEditor.vue";
import StateEditor from "../StateEditor.vue";
import { stream, json, notify } from "../../client/store";
import { useChat } from "../../client/chat";
import { useDevice } from "../../client/composables";
const { agentHandle, device } = useChat();
const deviceFeed = useDevice(stream, computed(() => device.value?.id), `device:state:${useId()}`);
import { message } from "../../client/hub";

const shared = deviceFeed.sharedState;
const stateMode = ref("Raw JSON");
const stateDraft = ref("");
const stateBaseline = ref("");
const stateDraftRevision = ref(0);
const stateSaving = ref(false);
const stateError = ref("");
const stateDirty = computed(() => stateDraft.value !== stateBaseline.value);
const stateConflict = computed(
  () => stateDirty.value && shared.value?.revision !== stateDraftRevision.value,
);
function resetStateDraft() {
  stateDraft.value = json(shared.value?.value ?? {});
  stateBaseline.value = stateDraft.value;
  stateDraftRevision.value = shared.value?.revision ?? 0;
  stateError.value = "";
}
watch(shared, () => !stateDirty.value && resetStateDraft(), { immediate: true });

async function editState(change: StateChange) {
  if (stateSaving.value || !agentHandle.value) return;
  stateSaving.value = true;
  stateError.value = "";
  try {
    await agentHandle.value.updateState(change);
  } catch (e) {
    stateError.value = message(e);
  } finally {
    stateSaving.value = false;
  }
}
async function saveStateJson() {
  if (stateSaving.value || !agentHandle.value) return;
  stateError.value = "";
  stateSaving.value = true;
  try {
    const value = JSON.parse(stateDraft.value);
    if (!value || Array.isArray(value) || typeof value !== "object")
      throw Error("App State must be a JSON object.");
    const saved = await agentHandle.value.updateState<{ value: unknown; revision: number }>({
      operation: "update",
      path: "",
      value,
      expectedRevision: stateDraftRevision.value,
    });
    stateDraft.value = json(saved.value);
    stateBaseline.value = stateDraft.value;
    stateDraftRevision.value = saved.revision;
    notify("Shared App State saved.");
  } catch (e) {
    stateError.value = message(e);
  } finally {
    stateSaving.value = false;
  }
}


function navigateTabs(event: KeyboardEvent) {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(event.key)) return;
  const buttons = Array.from(
    (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  );
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.click();
  buttons[next]?.focus();
  buttons[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
</script>

<template>
  <div class="panel-heading">
    <h2>App State</h2>
    <Braces :size="18" />
  </div>
  <p class="hint app-state-description">
    One shared JSON object for every agent, session and fork on {{ device?.id }}. You and
    your agents can read, create, update or delete values and fields. Changes appear live
    and persist across closed browsers, interrupted agents and backend restarts.
  </p>
  <div class="state-mode-tabs" role="tablist" aria-label="App State mode" @keydown="navigateTabs">
    <FleetButton variant="secondary"
      role="tab"
      class=""
      v-for="mode in ['Raw JSON', 'Visualizer', 'Editor']"
      :key="mode"
      :aria-selected="stateMode === mode"
      :tabindex="stateMode === mode ? 0 : -1"
      @click="stateMode = mode"
    >
      {{ mode }}
    </FleetButton>
  </div>
  <p v-if="stateDirty" class="hint">Unsaved draft</p>
  <div class="state-workspace" :data-mode="stateMode">
    <JsonView v-if="stateMode === 'Visualizer'" :text="stateDraft" />
    <HighlightedEditor
      v-if="stateMode === 'Raw JSON'"
      v-model="stateDraft"
      :disabled="stateSaving || !shared"
    />
    <div class="state-json-actions">
      <span v-if="stateConflict" class="hint"
        >State changed elsewhere. Load the latest JSON before saving.</span
      >
      <FleetButton variant="secondary"
        v-if="stateDirty"
        class=""
        :disabled="stateSaving"
        @click="resetStateDraft"
      >
        {{ stateConflict ? "Load latest" : "Reset" }}
      </FleetButton>
      <FleetButton variant="primary" size="sm"
        v-if="stateMode === 'Raw JSON'"
        class=""
        :disabled="!stateDirty || stateSaving || stateConflict"
        @click="saveStateJson"
      >
        {{ stateSaving ? "Saving…" : "Save JSON" }}
      </FleetButton>
    </div>
    <p v-if="stateError" class="message-error" role="alert">{{ stateError }}</p>
    <StateEditor
      v-if="stateMode === 'Editor'"
      :value="shared?.value ?? {}"
      :disabled="stateSaving || stateDirty || !shared"
      @change="editState"
    />
  </div>
</template>
