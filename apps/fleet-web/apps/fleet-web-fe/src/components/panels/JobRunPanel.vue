<!-- One durable job run's full details as a standalone dock panel: untruncated
     parameters and the complete phase body. Mirrors the zoom overlay in
     JobCard.vue, but lives independently so the chat stays visible. -->
<script setup lang="ts">
import { computed } from "vue";
import JobParamsTable from "../JobParamsTable.vue";
import JobRunBody from "../JobRunBody.vue";
import { scopedJobs } from "../../client/jobs";
import { useChat } from "../../client/chat";
const chat = useChat();
const { runById } = scopedJobs(chat);
import { JOB_RUNS_DOC } from "@sdk/jobs";
import FleetButton from "../../design/Button.vue";
import type { JobRun } from "@sdk/jobs";

const props = defineProps<{ runId: number }>();
const run = computed<JobRun | undefined>(() => runById(props.runId));
const loaded = computed(() => Object.hasOwn(chat.agentState.value.docs, JOB_RUNS_DOC));
const fault = chat.agent.fault;
const status = chat.agent.status;
</script>

<template>
  <section v-if="run" class="job-details" data-job-details>
    <header class="job-details-head">
      <div class="job-details-title">
        <span class="job-run-eyebrow">RUN DETAILS</span>
        <h3>{{ run.title }} — task #{{ run.id }}</h3>
      </div>
    </header>
    <JobParamsTable :run="run" :truncate="false" />
    <JobRunBody :run="run" :expand="true" />
  </section>
  <div v-else-if="fault || status === 'fault'" role="alert">
    <p class="message-error">{{ fault || "Unable to load run details." }}</p>
    <FleetButton variant="secondary" @click="chat.reconnectAgent">Retry</FleetButton>
  </div>
  <p v-else-if="!loaded" class="hint" role="status" aria-live="polite">Loading run details…</p>
  <p v-else class="hint">This run is no longer in its conversation's live feed.</p>
</template>
