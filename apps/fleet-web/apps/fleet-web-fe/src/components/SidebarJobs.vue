<script lang="ts">
// All sidebar instances share one navigation epoch.
let activeReveal = 0;
</script>
<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Workflow, Square } from '@lucide/vue';
import type { JobRun, JobRunsDoc } from '@sdk/jobs';
import { JOB_RUNS_DOC } from '@sdk/jobs';
import { deviceClient } from '../client/hub';
import { select, attempt, agentState, selected } from '../client/store';
import type { AgentTarget } from '../client/composables';
import { pollJob, phaseStatus } from '../client/job-poll';
const props = defineProps<{ target: AgentTarget; depth: number; expanded?: boolean; items?: JobRun[]; pollOnly?: boolean }>();
const emit = defineEmits<{ runs: [runs: JobRun[]] }>();
const runs = ref<JobRun[]>([]);
watch(runs, items => emit("runs", items));
let generation = 0;
let timer: ReturnType<typeof setTimeout>;
watch(() => JSON.stringify(props.target), () => { const g = ++generation; clearTimeout(timer); runs.value = []; if (props.pollOnly) void refresh(g); }, { immediate: true });
async function refresh(g: number) {
  try {
    const t = props.target;
    const doc = await pollJob(async () => g === generation ? deviceClient(t.deviceId).agent(t.sessionId, t.agentId).doc<JobRunsDoc>(JOB_RUNS_DOC) : undefined);
    if (g === generation) runs.value = Object.values(doc?.value?.items ?? {}).sort((a,b) => b.id-a.id);
  } catch { /* Offline rows retain their last known state. */ }
  finally { if (g === generation) timer = setTimeout(() => void refresh(g), 3000); }
}
onBeforeUnmount(() => { generation++; clearTimeout(timer); });
let navigationGeneration = 0;
watch(selected, () => { navigationGeneration++; clearTimeout(revealTimer); }, { flush: 'sync' });
let revealTimer: ReturnType<typeof setTimeout>;
onBeforeUnmount(() => { navigationGeneration++; clearTimeout(revealTimer); });
function open(run: JobRun) {
  const owner = { ...props.target };
  select(owner);
  const navigation = ++navigationGeneration;
  const epoch = ++activeReveal;
  const reveal = async () => {
    await nextTick();
    if (navigation !== navigationGeneration) return;
    if (epoch !== activeReveal) return;
    const t = owner;
    if (selected.value?.agentId !== t.agentId || selected.value?.sessionId !== t.sessionId || selected.value?.deviceId !== t.deviceId) return;
    const card = document.querySelector(`[data-job-run="${run.id}"]`);
    // A cached document can precede the fresh conversation snapshot. Let the
    // snapshot's initial bottom-scroll finish before revealing historical work.
    if (card && agentState.value.ready && agentState.value.docs[JOB_RUNS_DOC]) {
      requestAnimationFrame(() => {
        if (navigation !== navigationGeneration || epoch !== activeReveal) return;
        card.scrollIntoView({ block: 'center' });
      });
    } else revealTimer = setTimeout(reveal, 100);
  };
  clearTimeout(revealTimer); reveal();
}
</script>
<template>
  <div v-for="run in (!pollOnly && expanded ? items ?? [] : [])" :key="run.id" v-bind="$attrs" class="sidebar-job" role="treeitem" :aria-level="depth + 2" :aria-label="run.title" :style="{ paddingLeft: `${(depth + 1) * 16 + 29}px` }">
    <button class="job-link" :data-run-id="run.id" @click="open(run)"><Workflow :size="16"/><span>{{ run.title }}</span><span class="phase-dots"><i role="img" v-for="phase in run.phases" :key="phase.id" :class="[phase.status, { 'busy-pulse': phase.status === 'running' }]" :title="`${phase.label}: ${phaseStatus(phase.status)}`" :aria-label="`${phase.label}: ${phaseStatus(phase.status)}`" /></span></button>
    <button v-if="run.status === 'running' || run.status === 'waiting'" class="job-stop" @keydown.stop :aria-label="`Stop ${run.title}`" @click="attempt(() => deviceClient(target.deviceId).session(target.sessionId).abortTask(run.id))"><Square :size="12"/></button>
  </div>
</template>
<style scoped>
.sidebar-job { min-height:34px; display:flex; align-items:center; gap:7px; min-width:0; padding:3px 6px; border-radius:6px; color:#e9e2e2; }
.job-link { display:flex; align-items:center; gap:7px; min-width:0; flex:1; justify-content:flex-start; padding:0; font-size:15px; text-align:left; }
.sidebar-job:hover { background:#ffffff08; }
.sidebar-job:focus-within { box-shadow:inset 0 0 0 1px var(--line); }
.job-link>span:first-of-type { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.phase-dots { display:flex; gap:3px; }
i { width:6px; height:6px; border-radius:50%; background:var(--muted); opacity:.4; }
i.done { background:#60bc87; opacity:1; } i.waiting { background:#e8be45; opacity:1; } i.running { background:var(--accent); opacity:1; } i.failed,i.aborted { background:#df7777; opacity:1; }
.job-stop { opacity:0; } .sidebar-job:hover .job-stop,.sidebar-job:focus-within .job-stop { opacity:1; }
</style>
