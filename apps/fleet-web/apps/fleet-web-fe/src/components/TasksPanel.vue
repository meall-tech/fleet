<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import Badge from "../design/Badge.vue";
import { computed, ref } from "vue";
import {
  Clock3,
  Play,
  Repeat,
  ShieldCheck,
  Workflow,
} from "@lucide/vue";
import type { TaskOutcome } from "@sdk/api";
import { jobRunDone } from "@sdk/jobs";
import { message } from "../client/hub";
import { devicePacks } from "../client/packRuntime";
import { useChat } from "../client/chat";
const scope = useChat();
const { agentHandle, detail, device, sessionHandle, tasks } = scope;
import { scopedJobs } from "../client/jobs";
const { decide, jobDefs, jobRuns, pending, revealRun, startJob } = scopedJobs(scope);
import TypingEllipsis from "../design/TypingEllipsis.vue";

const packEnabled = (id?: string) => {
  if (!id) return true;
  const manifest = devicePacks(device.value?.id).find((pack) => pack.id === id);
  if (!manifest) return false;
  if (manifest.activation === "core") return manifest.active === true;
  const selected = new Set(detail.value?.extensions ?? []);
  return manifest.components.extensions.length > 0 &&
    manifest.components.extensions.every((extension) => selected.has(extension.id));
};
const hasDurableJobsUi = computed(() =>
  device.value?.info?.capabilities.includes("jobs") === true || jobDefs.value.length > 0,
);
// issue-121: the device is selected but its info (with the job definitions) has not
// arrived yet — a wait, not an empty catalog.
const jobsPending = computed(() => !!device.value && !device.value.info);
const error = ref("");
const recent = ref<TaskOutcome[]>([]);
const inspection = ref<unknown>();

const status = (value: string) =>
  ({
    running: "Running",
    waiting: "Waiting",
    completed: "Completed",
    aborted: "Stopped",
    declined: "Declined",
    failed: "Failed",
    pending: "Queued",
    completing: "Finishing",
    terminal: "Finished",
  })[value] ?? value;

/** The newest run of each job, for its row in the list. */
const latest = computed(() => new Map(jobDefs.value.map((d) => [d.id, jobRuns.value.find((r) => r.job === d.id)])));

// Recent outcomes and recovery inspection are read on demand, not streamed.
async function loadRuntime(e: Event) {
  const handle = sessionHandle.value;
  if (!(e.target as HTMLDetailsElement).open || !handle) return;
  try {
    const [r, i] = await Promise.all([handle.tasks("terminal", 40), handle.inspect()]);
    recent.value = r;
    inspection.value = i;
  } catch (err) {
    error.value = message(err);
  }
}
const outcomes = computed(() =>
  recent.value
    .filter((task) => task.state.status === "terminal")
    .slice(-12)
    .reverse(),
);
</script>

<template>
  <div class="tasks-panel">
    <div class="panel-heading">
      <h2>Tasks</h2>
      <Badge tone="accent">{{ tasks.length }} active</Badge>
    </div>
    <p v-if="error" class="message-error" role="alert">{{ error }}</p>

    <section v-if="hasDurableJobsUi || jobsPending" class="task-section" aria-label="Durable jobs">
      <h3><Repeat :size="18" />Durable jobs</h3>
      <p class="hint">
        Repeatable workflows with named phases. Every run follows the same phases and saves a checkpoint after each one.
        Start one here, or ask your agent: it finds these with <code>list_durable_jobs</code>, starts them with
        <code>run_durable_job</code> and checks them with <code>check_durable_job</code>. Runs play out live in the chat.
      </p>
      <div v-if="!jobDefs.length && jobsPending" class="task-loading" role="status">
        Loading durable jobs…
        <TypingEllipsis />
      </div>
      <p v-else-if="!jobDefs.length" class="task-empty">This device has no durable jobs. Deploy the latest backend to it.</p>
      <article v-for="def in jobDefs" :key="def.id" class="job-def" :data-job="def.id">
        <div class="job-def-head">
          <Workflow :size="18" />
          <strong>{{ def.title }}</strong>
          <Badge v-if="def.approval" tone="warn">needs approval</Badge>
          <Badge>~{{ def.seconds }}s</Badge>
        </div>
        <p>{{ def.summary }}</p>
        <ol class="job-chain" :aria-label="`${def.title} phases`">
          <li v-for="(phase, i) in def.phases" :key="phase.id" :title="phase.summary">
            <span>{{ i + 1 }}</span>{{ phase.label }}<Repeat v-if="phase.kind === 'repeat'" :size="13" /><ShieldCheck
              v-if="phase.kind === 'approval'"
              :size="13"
            />
          </li>
        </ol>
        <div class="job-def-meta">
          <code v-for="input in def.inputs" :key="input.name" :title="input.description">{{ input.name }}={{ input.default }}</code>
          <code :title="`Each run saves its result to App State ${def.resultPath}`">→ {{ def.resultPath }}</code>
        </div>
        <div v-if="latest.get(def.id)" class="job-def-last">
          <span
            >Run #{{ latest.get(def.id)!.run }}:
            <strong>{{ status(latest.get(def.id)!.status) }}</strong
            ><template v-if="!jobRunDone(latest.get(def.id)!)">
              in {{ latest.get(def.id)!.phases.find((p) => p.id === latest.get(def.id)!.phase)?.label }}</template
            ></span
          >
          <FleetButton v-if="!latest.get(def.id)!.tombstone" variant="ghost" class="" @click="revealRun(latest.get(def.id)!.id)">Show in chat</FleetButton>
          <template v-if="latest.get(def.id)!.approval === 'pending'">
            <FleetButton variant="primary" size="sm" class="" :disabled="!!pending" @click="decide(latest.get(def.id)!, true)">Approve</FleetButton>
            <FleetButton variant="secondary" class="" :disabled="!!pending" @click="decide(latest.get(def.id)!, false)">Decline</FleetButton>
          </template>
        </div>
        <p v-if="!packEnabled(def.packId)" class="hint">Activate {{ def.packId }} in Extend before running this job.</p>
        <FleetButton variant="secondary"
          class="job-def-run"
          :disabled="!!pending || !agentHandle || !packEnabled(def.packId)"
          @click="startJob(def)"
        >
          <Play :size="16" />Run {{ def.title }}
        </FleetButton>
      </article>
    </section>

    <details class="raw task-section" @toggle="loadRuntime">
      <summary><Clock3 :size="18" />Runtime details</summary>
      <p class="hint">Recent task results and recovery records, read from the device when opened.</p>
      <details v-for="task in outcomes" :key="task.id" class="raw">
        <summary>
          {{ task.kind }} #{{ task.id }}<span>{{ status(task.state.outcome?.status ?? task.state.status) }}</span>
        </summary>
        <pre>{{ JSON.stringify(task.state.outcome, null, 2) }}</pre>
      </details>
      <details class="raw">
        <summary>Recovery inspection</summary>
        <pre>{{ JSON.stringify(inspection, null, 2) }}</pre>
      </details>
    </details>
  </div>
</template>
