<script setup>
import Inspector from "../src/components/Inspector.vue";
import * as store from "../src/client/store";
window.fixture = {
  set(value) {
    store.deviceFeed.sharedState.value = {
      value,
      revision: (store.deviceFeed.sharedState.value?.revision ?? 0) + 1,
    };
  },
  conflict() {
    store.deviceFeed.sharedState.value = { value: { latest: true }, revision: 2 };
  },
};
store.network.model.apply({
  type: "network",
  devices: [
    {
      id: "fixture",
      status: "online",
      info: { capabilities: ["docs"], packs: [] },
      tree: { sessions: [] },
    },
  ],
});
store.selected.value = { deviceId: "fixture", sessionId: "test", agentId: 1 };
store.deviceFeed.sharedState.value = { value: { count: 1 }, revision: 1 };
store.showInspector("state");
setTimeout(() => {
  store.deviceFeed.sharedState.value = { value: { count: 1 }, revision: 1 };
}, 100);
import { ref } from "vue";
import TranscriptItem from "../src/components/TranscriptItem.vue";
const streaming = ref(true);
import JsonView from "../src/components/JsonView.vue";
import HighlightedEditor from "../src/components/HighlightedEditor.vue";
const draft = ref("{}"),
  mode = ref("Raw");
</script>
<template>
  <button @click="mode = mode === 'Raw' ? 'Tree' : 'Raw'">Switch</button
  ><HighlightedEditor v-show="mode === 'Raw'" v-model="draft" /><JsonView
    v-if="mode === 'Tree'"
    :text="draft"
  /><button @click="streaming = !streaming">Complete transcript</button>
  <section id="transcript">
    <TranscriptItem
      :item="{ kind: 'assistant', id: 1, streaming, blocks: [{ type: 'text', text: draft }] }"
    />
  </section>
  <section id="result">
    <TranscriptItem
      :item="{ kind: 'tool-result', id: 2, name: 'fixture', text: draft, images: [] }"
    />
  </section>
  <section id="inspector"><Inspector /></section>
</template>
