<script setup lang="ts">
// One durable job run, live: parameters in a compact table (each value capped inline), the named
// phases as a stepper and every step each phase took, plus a zoom-to-details modal with the same
// run body and every parameter untruncated. Shared with the modal via JobRunBody / JobParamsTable.
import FleetButton from "../design/Button.vue";
import { computed, onUnmounted, ref, watch } from "vue";
import { Braces, Repeat, Workflow, X, ZoomIn } from "@lucide/vue";
import type { JobRun } from "@sdk/jobs";
import { scopedJobs } from "../client/jobs";
import { useChat } from "../client/chat";
const scope = useChat();
const { jobDef, now, seconds } = scopedJobs(scope);
import JobParamsTable from "./JobParamsTable.vue";
import JobRunBody from "./JobRunBody.vue";

const props = defineProps<{ run: JobRun }>();
const def = computed(() => jobDef(props.run.job));
const elapsed = computed(() => seconds((props.run.endedAt ?? now.value) - props.run.startedAt));
const statusText: Record<JobRun["status"], string> = {
  running: "Running",
  waiting: "Waiting for you",
  completed: "Completed",
  failed: "Failed",
  aborted: "Stopped",
  declined: "Declined",
};

// Zoom-to-details: in the classic layout an in-place overlay covers the
// conversation view (not a modal dialog); Esc and "Hide details" return to the
// conversation. In the dock layout the details open as their own independent
// panel instead, so the conversation stays visible. dock.ts stays
// dependency-light so component tests never load the whole app store.
import { jobPanelId, openDockPanelWhenActive } from "../client/dock";
const zoomed = ref(false);
function openDetails() {
  const id = scope.target?.value ? jobPanelId(scope.target.value, props.run.id) : `job:${props.run.id}`;
  if (openDockPanelWhenActive(id, `${props.run.title} — task #${props.run.id}`))
    return;
  zoomed.value = true;
}
function closeDetails() {
  zoomed.value = false;
}
function onDetailsKey(e: KeyboardEvent) {
  if (e.key === "Escape") closeDetails();
}
watch(zoomed, (open) => {
  const w = typeof window === "undefined" ? undefined : window;
  if (!w) return;
  if (open) w.addEventListener("keydown", onDetailsKey);
  else w.removeEventListener("keydown", onDetailsKey);
});
onUnmounted(() => {
  const w = typeof window === "undefined" ? undefined : window;
  w?.removeEventListener("keydown", onDetailsKey);
});
</script>

<template>
  <article
    class="job-run"
    :class="`is-${run.status}`"
    :data-job-run="run.id"
    :aria-label="`${run.title} run ${run.run}: ${statusText[run.status]}`"
  >
    <header class="job-run-head">
      <span class="job-run-icon"><Workflow :size="22" /></span>
      <div class="job-run-titles">
        <div class="job-run-eyebrow">
          <span>DURABLE JOB</span>
          <span class="job-run-repeat"><Repeat :size="15" />Repeatable workflow, run #{{ run.run }}</span>
        </div>
        <h3>{{ run.title }}</h3>
      </div>
      <span class="job-run-status" :class="run.status"><i />{{ statusText[run.status] }}</span>
    </header>
    <p v-if="def" class="job-run-about">{{ def.summary }}</p>
    <div class="job-run-meta">
      <span>task #{{ run.id }}</span>
      <span>{{ run.startedBy === "agent" ? "started by the agent" : "started by you" }}</span>
      <span>{{ elapsed }}</span>
      <span v-if="run.resumed" class="job-run-resumed">resumed {{ run.resumed }}× after restart</span>
    </div>

    <JobParamsTable :run="run" />

    <JobRunBody :run="run" :expand="false" />

    <div class="job-run-zoom-row">
      <FleetButton variant="ghost" size="sm" class="job-run-zoom" data-job-zoom aria-label="View job run details" @click="openDetails">
        <ZoomIn :size="16" />Details
      </FleetButton>
    </div>

    <div
      v-if="zoomed"
      class="job-details-overlay"
      data-job-details-overlay
      role="dialog"
      aria-modal="true"
      aria-label="Job run details"
    >
      <section class="job-details" data-job-details>
        <header class="job-details-head">
          <div class="job-details-title">
            <span class="job-run-eyebrow"><Braces :size="15" />RUN DETAILS</span>
            <h3>{{ run.title }} — task #{{ run.id }}</h3>
          </div>
          <FleetButton variant="secondary" size="sm" data-job-details-close aria-label="Hide job run details" @click="closeDetails">
            <X :size="16" />Hide details
          </FleetButton>
        </header>
        <JobParamsTable :run="run" :truncate="false" />
        <JobRunBody :run="run" :expand="true" />
      </section>
    </div>
  </article>
</template>
