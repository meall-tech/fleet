<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { Check, X } from "@lucide/vue";
import type { ModelInfo } from "@sdk/api";
import {
  attempt,
  icon,
  notify,
  number,
} from "../client/store";

import { useChat } from "../client/chat";
const { agentHandle, agentState, device, models, refreshDetail } = useChat();
const opener = document.activeElement as HTMLElement | null;
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
onMounted(() => dialog.value?.showModal());
onUnmounted(() => opener?.isConnected && opener.focus());
const search = ref("");
const filtered = computed(() =>
  models.value.filter((m) =>
    `${m.name} ${m.id} ${m.tier}`.toLowerCase().includes(search.value.toLowerCase()),
  ),
);
const isCurrent = (m: ModelInfo) =>
  m.id === agentState.value.agent.model?.modelId &&
  m.provider === agentState.value.agent.model?.provider;

async function choose(m: ModelInfo) {
  const done = await attempt(() =>
    agentHandle.value!.configure({ model: { provider: m.provider, modelId: m.id } }),
  );
  if (done) {
    await refreshDetail();
    notify("Model saved. Used on the next turn.");
    emit("close");
  }
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="model-heading" class="model-dialog" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <section class="modal model-modal">
      <header>
        <div>
          <span class="eyebrow">PER AGENT · {{ device?.id }}</span>
          <h2 id="model-heading">Choose a model</h2>
        </div>
        <FleetButton variant="icon" icon-only class="" aria-label="Close model picker" @click="emit('close')">
          <X :size="18" />
        </FleetButton>
      </header>
      <input autofocus v-model="search" placeholder="Search models or tiers…" aria-label="Search models" />
      <div class="model-list">
        <FleetButton variant="secondary"
          v-for="m in filtered"
          :key="`${m.provider}/${m.id}`"
          :class="{ selected: isCurrent(m) }"
          @click="choose(m)"
        >
          <img :src="icon(m.id)" alt="" />
          <div>
            <strong>{{ m.name }}</strong
            ><small>{{ m.tier }} / {{ m.provider }} / {{ number(m.contextWindow) }} context</small>
          </div>
          <Check v-if="isCurrent(m)" :size="18" />
        </FleetButton>
      </div>
      <p class="hint">Models available on {{ device?.id }}. Provider keys stay on the device.</p>
    </section>
  </dialog>
</template>
