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
const props = defineProps<{ target: AgentTarget; depth: number }>();
const runs = ref<JobRun[]>([]);
let generation = 0;
let timer: ReturnType<typeof setTimeout>;
watch(() => JSON.stringify(props.target), () => { const g = ++generation; clearTimeout(timer); runs.value = []; void refresh(g); }, { immediate: true });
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
function jobKeydown(event: KeyboardEvent) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const tree = (event.target as HTMLElement).closest('[role="tree"]');
  const buttons = Array.from(tree?.querySelectorAll<HTMLElement>(".job-link") ?? []);
  const index = buttons.indexOf(event.currentTarget as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : index + (event.key === "ArrowDown" ? 1 : -1);
  buttons[next]?.focus();
  event.preventDefault();
}
function open(run: JobRun) {
  const owner = { ...props.target };
  select(owner);
  const navigation = ++navigationGeneration;
  const epoch = ++activeReveal;
  const deadline = Date.now() + 10000;
  const reveal = async () => {
    await nextTick();
    if (navigation !== navigationGeneration) return;
    if (epoch !== activeReveal || Date.now() >= deadline) return;
    const t = owner;
    if (selected.value?.agentId !== t.agentId || selected.value?.sessionId !== t.sessionId || selected.value?.deviceId !== t.deviceId) return;
    const card = document.querySelector(`[data-job-run="${run.id}"]`);
    if (card && agentState.value.docs[JOB_RUNS_DOC]) card.scrollIntoView({ block: 'center' });
    else revealTimer = setTimeout(reveal, 100);
  };
  clearTimeout(revealTimer); reveal();
}
</script>
<template>
  <div v-for="run in runs" :key="run.id" class="sidebar-job" role="treeitem" :aria-level="depth + 2" :aria-label="run.title" :style="{ paddingLeft: `${(depth + 1) * 16 + 22}px` }">
    <button class="job-link" @keydown.stop="jobKeydown" @click="open(run)"><Workflow :size="14"/><span>{{ run.title }}</span><span class="phase-dots"><i role="img" v-for="phase in run.phases" :key="phase.id" :class="phase.status" :title="`${phase.label}: ${phaseStatus(phase.status)}`" :aria-label="`${phase.label}: ${phaseStatus(phase.status)}`" /></span></button>
    <button v-if="run.status === 'running' || run.status === 'waiting'" class="job-stop" @keydown.stop :aria-label="`Stop ${run.title}`" @click="attempt(() => deviceClient(target.deviceId).session(target.sessionId).abortTask(run.id))"><Square :size="12"/></button>
  </div>
</template>
<style scoped>
.sidebar-job { display:flex; gap:4px; min-width:0; padding-right:8px; }
.job-link { display:flex; align-items:center; gap:6px; min-width:0; flex:1; padding:6px 0; font-size:12px; text-align:left; }
.job-link>span:first-of-type { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.phase-dots { display:flex; gap:3px; }
i { width:6px; height:6px; border-radius:50%; background:var(--muted); opacity:.4; }
i.done { background:#60bc87; opacity:1; } i.waiting { background:#e8be45; opacity:1; } i.running { background:#6aa9ef; opacity:1; } i.failed,i.aborted { background:#df7777; opacity:1; }
.job-stop { opacity:0; } .sidebar-job:hover .job-stop,.sidebar-job:focus-within .job-stop { opacity:1; }
</style>
