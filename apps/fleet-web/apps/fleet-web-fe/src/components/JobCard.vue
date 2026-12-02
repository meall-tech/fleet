<script setup lang="ts">
// One durable job run, live: parameters in a compact table (each value capped inline), the named
// phases as a stepper and every step each phase took, plus a zoom-to-details modal with the same
// run body and every parameter untruncated. Shared with the modal via JobRunBody / JobParamsTable.
import FleetButton from "../design/Button.vue";
import { computed, nextTick, ref } from "vue";
import { Braces, Repeat, Workflow, X, ZoomIn } from "@lucide/vue";
import type { JobRun } from "@sdk/jobs";
import { jobDef, now, seconds } from "../client/jobs";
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

// Zoom-to-details: a native <dialog> on the established ModelPicker pattern — cancel/Esc, the close
// button and click-outside all dismiss it.
const zoomed = ref(false);
const dialog = ref<HTMLDialogElement>();
function openDetails() {
  // Mount the dialog fresh (no :open attribute — that would make the element "open" before
  // showModal, so showModal would throw InvalidStateError and Esc-cancel would never fire).
  zoomed.value = true;
  nextTick().then(() => {
    const el = dialog.value;
    if (el && !el.open) el.showModal?.();
  });
}
function closeDetails() {
  zoomed.value = false;
}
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

    <JobRunBody :run="run" />

    <div class="job-run-zoom-row">
      <FleetButton variant="ghost" size="sm" class="job-run-zoom" data-job-zoom aria-label="View job run details" @click="openDetails">
        <ZoomIn :size="16" />Details
      </FleetButton>
    </div>

    <dialog
      v-if="zoomed"
      ref="dialog"
      aria-label="Job run details"
      class="job-details-dialog"
      data-job-details-dialog
      @cancel.prevent="closeDetails"
      @click.self="closeDetails"
    >
      <section class="job-details" data-job-details>
        <header class="job-details-head">
          <div class="job-details-title">
            <span class="job-run-eyebrow"><Braces :size="15" />RUN DETAILS</span>
            <h3>{{ run.title }} — task #{{ run.id }}</h3>
          </div>
          <FleetButton variant="icon" icon-only aria-label="Close job details" data-job-details-close @click="closeDetails">
            <X :size="18" />
          </FleetButton>
        </header>
        <JobParamsTable :run="run" :truncate="false" />
        <JobRunBody :run="run" />
      </section>
    </dialog>
  </article>
</template>
