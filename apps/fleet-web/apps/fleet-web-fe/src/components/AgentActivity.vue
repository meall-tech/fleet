<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { computed, ref } from "vue";
import { Activity, Bot, Layers, Octagon, ShieldCheck, Workflow, Wrench } from "@lucide/vue";
import type { TaskNode } from "@sdk/api";
import { useChat } from "../client/chat";
const scope = useChat();
const { agentHandle, tasks } = scope;
import { scopedJobs } from "../client/jobs";
const { jobDef, openAgent } = scopedJobs(scope);
import { message } from "../client/hub";
const error = ref("");
const stopping = ref(false);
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

// ------------------------------------------------------------------ the live task tree

type Row = { task: TaskNode & { effectiveBackground: boolean }; depth: number };
const rows = computed<Row[]>(() => {
  const all = tasks.value;
  const ids = new Set(all.map((t) => t.id));
  const children = new Map<number | undefined, typeof all>();
  for (const t of all) {
    const parent = t.owner !== undefined && ids.has(t.owner) ? t.owner : undefined;
    children.set(parent, [...(children.get(parent) ?? []), t]);
  }
  const out: Row[] = [];
  const walk = (parent: number | undefined, depth: number) => {
    for (const task of (children.get(parent) ?? []).sort((a, b) => a.id - b.id)) {
      out.push({ task, depth });
      walk(task.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
});
const kindOf = (t: TaskNode) =>
  t.kind === "pi.tool"
    ? { icon: Wrench, name: t.label ?? "Tool call", what: "tool call" }
    : t.kind === "pi.generation"
      ? { icon: Bot, name: "Model response", what: "generation" }
      : t.kind === "pi.compaction"
        ? { icon: Layers, name: "Compaction", what: "compaction" }
        : t.kind.startsWith("demo.job.")
          ? { icon: Workflow, name: t.label ?? jobDef(t.kind.slice(9))?.title ?? t.kind, what: "durable job" }
          : t.kind === "demo.job-approval"
            ? { icon: ShieldCheck, name: "Approval", what: "waits for you" }
            : { icon: Activity, name: t.label ?? t.kind, what: t.kind };
const phaseOf = (t: TaskNode) => {
  if (!t.state.phase) return "";
  if (t.kind.startsWith("demo.job."))
    return jobDef(t.kind.slice(9))?.phases.find((p) => p.id === t.state.phase)?.label ?? t.state.phase;
  return t.state.phase;
};

async function stopAll() {
  if (stopping.value || !agentHandle.value) return;
  stopping.value = true;
  error.value = "";
  try {
    await agentHandle.value.abort(true);
  } catch (e) {
    error.value = message(e);
  } finally {
    stopping.value = false;
  }
}

</script>
<template>
    <section class="task-section" aria-label="Agent activity">
      
      <div class="panel-heading">
        <h3>Agent activity</h3>
        <Activity :size="18" />
      </div>
      <p class="hint">
        Every model response and every tool call is its own durable task with an id, an owner and a checkpoint. Follow
        them live here; after a restart each one resumes or reports how it ended.
      </p>
      <div class="activity-viewport" tabindex="0" aria-label="Live agent tasks">
      <p v-if="error" class="message-error" role="alert">{{ error }}</p>
      <p v-if="!rows.length" class="task-empty">Nothing running. Send a message or run a job.</p>
      <ul v-else class="task-tree">
        <li
          v-for="{ task, depth } in rows"
          :key="task.id"
          class="task-row"
          :style="{ '--depth': depth }"
          :data-task-kind="task.kind"
        >
          <component :is="kindOf(task).icon" :size="16" />
          <strong>{{ kindOf(task).name }}</strong>
          <span class="tag">{{ status(task.state.status) }}</span>
          <span v-if="phaseOf(task)" class="task-phase">{{ phaseOf(task) }}</span>
          <small
            >#{{ task.id }} {{ kindOf(task).what }}, agent #{{ task.conversationId
            }}{{ task.effectiveBackground ? ", background" : "" }}</small
          >
          <FleetButton variant="ghost" v-for="cid in task.conversations" :key="cid" class="" @click="openAgent(cid)">
            Open agent #{{ cid }}
          </FleetButton>
        </li>
      </ul>
      </div>
      <p class="hint">Interrupt or Esc stops foreground work and what it owns. Stop all also stops background runs.</p>
      <FleetButton variant="secondary" class="" :disabled="!agentHandle || !tasks.length || stopping" @click="stopAll">
        <Octagon :size="18" />Stop all
      </FleetButton>
    </section>

</template>
<style scoped>
.activity-viewport { height: 18rem; min-height: 18rem; flex: 0 0 18rem; overflow: auto; scrollbar-gutter: stable; contain: layout; overflow-anchor: none; }
.task-row { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; padding: .5rem; padding-inline-start: calc(.5rem + min(var(--depth), 8) * .65rem); overflow-wrap: anywhere; }
.task-tree { list-style: none; margin: 0; padding: 0; }
.task-row small { width: 100%; color: var(--secondary); }
</style>
