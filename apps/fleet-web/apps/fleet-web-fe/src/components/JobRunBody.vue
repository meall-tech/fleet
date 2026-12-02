<script setup lang="ts">
// Everything a job card shows about the run itself — the phase stepper, every phase's steps, the
// approval when it waits, the error and the ownership footer with Stop. Shared verbatim by the
// inline conversation card and the zoom-to-details modal, so the two never diverge.
import FleetButton from "../design/Button.vue";
import { computed, h, type FunctionalComponent } from "vue";
import {
  Bot,
  Braces,
  Check,
  Flag,
  Hand,
  ListChecks,
  LoaderCircle,
  Octagon,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from "@lucide/vue";
import { jobRunDone, type JobPhaseRun, type JobRun, type JobStep } from "@sdk/jobs";
import { decide, jobDef, now, openAgent, pending, seconds, stopRun } from "../client/jobs";

const props = defineProps<{ run: JobRun; expand?: boolean }>();
const def = computed(() => jobDef(props.run.job));
const done = computed(() => jobRunDone(props.run));
const stepIcon = { command: Terminal, tool: Wrench, agent: Bot, state: Braces, approval: ShieldCheck, checkpoint: Flag, note: ListChecks };
const stepTitle = (s: JobStep) => (s.kind === "tool" ? `${s.label}: a subagent tool call, its own durable task` : s.label);

/** One step: what kind, what ran, how it ended, how long it took. */
const JobStepLine: FunctionalComponent<{ step: JobStep }> = (p) => {
  const s = p.step;
  const label = ["command", "tool", "state"].includes(s.kind)
    ? h("code", { title: stepTitle(s) }, s.label)
    : h("span", { class: "job-step-text" }, s.label);
  const state =
    s.status === "running"
      ? h(LoaderCircle, { size: 15, class: "spin" })
      : s.status === "done"
        ? h(Check, { size: 15 })
        : s.status === "waiting"
          ? h(Hand, { size: 15 })
          : h(X, { size: 15 });
  return [
    h(stepIcon[s.kind], { size: 16, class: "job-step-kind" }),
    label,
    s.kind === "tool" && s.detail ? h("span", { class: "job-step-args", title: s.detail }, s.detail) : null,
    h("span", { class: "job-step-state" }, [state, s.ms !== undefined && s.kind !== "note" ? h("span", seconds(s.ms)) : null]),
  ];
};
JobStepLine.props = ["step"];
const phaseSpec = (id: string) => def.value?.phases.find((p) => p.id === id);
const phaseTime = (p: JobPhaseRun) =>
  p.startedAt ? seconds((p.endedAt ?? (p.status === "running" || p.status === "waiting" ? now.value : p.startedAt)) - p.startedAt) : "";
// Inline conversation card: phases are collapsed by default (the chat view stays
// compact); the details overlay expands everything.
const phaseOpen = (_p: JobPhaseRun) => !!props.expand;
const approvalPhase = computed(() => props.run.phases.find((p) => p.status === "waiting"));

/** Agents this run spawned: its agent steps that carry a conversation, in phase order. */
const spawnedAgents = computed(() => {
  const seen = new Set<number>();
  const out: { conversationId: number; label: string }[] = [];
  for (const phase of props.run.phases) {
    for (const step of phase.steps) {
      if (step.kind !== "agent" || typeof step.conversationId !== "number" || seen.has(step.conversationId)) continue;
      seen.add(step.conversationId);
      out.push({ conversationId: step.conversationId, label: step.label });
    }
  }
  return out;
});
</script>

<template>
  <ol class="job-stepper" aria-label="Phases">
    <li
      v-for="(phase, i) in run.phases"
      :key="phase.id"
      :class="`ph-${phase.status}`"
      :aria-current="run.phase === phase.id && !done ? 'step' : undefined"
    >
      <span class="job-chip"><span class="job-step-dot">
        <Check v-if="phase.status === 'done'" :size="15" />
        <LoaderCircle v-else-if="phase.status === 'running'" :size="15" class="spin" />
        <Hand v-else-if="phase.status === 'waiting'" :size="15" />
        <X v-else-if="['failed', 'aborted'].includes(phase.status)" :size="15" />
        <template v-else>{{ i + 1 }}</template>
      </span>
      <span class="job-step-label">{{ phase.label }}</span>
      <span v-if="phase.progress" class="job-step-progress">{{ phase.progress.done }}/{{ phase.progress.total }}</span></span>
    </li>
  </ol>

  <div class="job-phases">
    <details v-for="(phase, i) in run.phases" :key="phase.id" class="job-phase" :class="`ph-${phase.status}`" :open="phaseOpen(phase)">
      <summary>
        <span class="job-phase-n">{{ i + 1 }}</span>
        <strong>{{ phase.label }}</strong>
        <span class="job-phase-summary">{{
          phase.summary ?? (phase.status === "pending" ? phaseSpec(phase.id)?.summary : phase.status === "skipped" ? "Skipped" : "")
        }}</span>
        <span class="job-phase-time">{{ phaseTime(phase) }}</span>
      </summary>
      <p v-if="phase.status !== 'done'" class="job-phase-about">
        {{ phaseSpec(phase.id)?.summary }}
      </p>
      <ul v-if="phase.steps.length" class="job-steps">
        <li v-for="step in phase.steps" :key="step.id" :class="[`k-${step.kind}`, `st-${step.status}`]">
          <details v-if="step.detail && step.kind !== 'tool'" :open="step.status === 'error'">
            <summary><JobStepLine :step="step" /></summary>
            <pre>{{ step.detail }}</pre>
          </details>
          <div v-else class="job-step-line"><JobStepLine :step="step" /></div>
          <FleetButton variant="ghost"
            v-if="step.kind === 'agent' && step.conversationId"
            class="job-step-link"
            @click="openAgent(step.conversationId)"
          >
            Open subagent #{{ step.conversationId }}
          </FleetButton>
        </li>
      </ul>
      <p v-else-if="phase.status === 'pending'" class="job-phase-empty">Not started yet.</p>
    </details>
  </div>

  <div v-if="run.approval === 'pending'" class="job-approval" role="group" aria-label="Approval">
    <div><ShieldCheck :size="20" /><strong>Approve to continue</strong></div>
    <p>
      {{ approvalPhase ? phaseSpec(approvalPhase.id)?.summary : "This run waits for you" }}. It is paused on a saved
      checkpoint: close the browser or restart the device and the decision will still be waiting.
    </p>
    <div class="job-approval-buttons">
      <FleetButton variant="primary" size="sm" class="" :disabled="!!pending" @click="decide(run, true)"><Check :size="18" />Approve &amp; continue</FleetButton>
      <FleetButton variant="secondary" class="" :disabled="!!pending" @click="decide(run, false)">Decline</FleetButton>
    </div>
  </div>
  <p v-if="run.error && run.status !== 'aborted'" class="message-error">{{ run.error }}</p>

  <nav v-if="spawnedAgents.length" class="job-spawned" aria-label="Agents spawned by this job">
    <span class="job-spawned-label"><Bot :size="15" />Spawned agents</span>
    <FleetButton variant="icon" icon-only
      v-for="agent in spawnedAgents"
      :key="agent.conversationId"
      class="job-spawned-agent"
      :aria-label="`Open the conversation of agent #${agent.conversationId} (${agent.label})`"
      :title="`Open the conversation of agent #${agent.conversationId} (${agent.label})`"
      @click="openAgent(agent.conversationId)"
    >
      <span aria-hidden="true" class="job-spawned-inner"><Bot :size="14" /><code>#{{ agent.conversationId }}</code><span>{{ agent.label }}</span></span>
    </FleetButton>
  </nav>

  <footer class="job-run-foot">
    <FleetButton variant="secondary" v-if="!done" class="" :disabled="!!pending" @click="stopRun(run)"><Octagon :size="16" />Stop</FleetButton>
  </footer>
</template>
