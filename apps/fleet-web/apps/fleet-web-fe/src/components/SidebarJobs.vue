<script lang="ts">
// All sidebar instances share one navigation epoch.
let activeReveal = 0;
</script>
<script setup lang="ts">
import FleetButton from "../design/Button.vue";
import { nextTick, ref, watch } from 'vue';
import { Workflow, Square, ChevronDown, ChevronRight, Archive, ArchiveRestore } from '@lucide/vue';
import { JOB_RUNS_DOC, type JobRun } from '@sdk/jobs';
import { deviceClient } from '../client/hub';
import { select, attempt, agentState, selected } from '../client/store';
import type { AgentTarget } from '../client/composables';
import { phaseStatus } from '../client/job-poll';

// Presentational run rows that share the ordinary TreeRow contract: same depth/indentation
// variable, same 34px row height, same 15px label, same mobile density rules from network.css.
// Data arrives from the shared run coordinator; this component polls nothing.
const props = defineProps<{ target: AgentTarget; depth: number; item: JobRun; open: boolean; workers: boolean; online: boolean; archived?: boolean; focused: boolean; rowKey: string }>();
const emit = defineEmits<{ toggle: []; archive: []; restore: [] }>();

let navigationGeneration = 0;
watch(selected, () => { navigationGeneration++; clearTimeout(revealTimer); }, { flush: 'sync' });
let revealTimer: ReturnType<typeof setTimeout>;

function navigate(run: JobRun) {
  if (!props.online || props.archived) return; // No navigation against an unavailable core, and archived runs open in place.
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

const running = (run: JobRun) => run.status === 'running' || run.status === 'waiting';
const stop = (run: JobRun) => attempt(() => deviceClient(props.target.deviceId).session(props.target.sessionId).abortTask(run.id));
</script>
<template>
  <div
    class="tree-row job"
    :class="{ offline: !online, focus: focused }"
    :style="{ '--depth': depth }"
    role="treeitem"
    :aria-level="depth + 1"
    :aria-expanded="workers ? open : undefined"
    :data-key="rowKey"
    :tabindex="-1"
    :data-run-id="item.id"
    :title="item.title"
    @click="navigate(item)"
  >
    <FleetButton variant="ghost" v-if="workers" class="chev" tabindex="-1" :aria-label="open ? `Collapse ${item.title}` : `Expand ${item.title}`" @click.stop="emit('toggle')">
      <ChevronDown v-if="open" :size="16" /><ChevronRight v-else :size="16" />
    </FleetButton>
    <span v-else class="chev" />
    <Workflow class="ico" :size="16" />
    <span class="name">{{ item.title }}</span>
    <span class="phase-dots"><i role="img" v-for="phase in item.phases" :key="phase.id" :class="[phase.status, { 'busy-pulse': phase.status === 'running' && online }]" :title="`${phase.label}: ${phaseStatus(phase.status)}`" :aria-label="`${phase.label}: ${phaseStatus(phase.status)}`" /></span>
    <span class="acts" @click.stop>
      <FleetButton variant="icon" icon-only v-if="!archived && running(item)" class="" :disabled="!online" :aria-label="`Stop ${item.title}`" title="Stop this run" @click="stop(item)"><Square :size="14" /></FleetButton>
      <FleetButton variant="icon" icon-only v-if="!archived" class="" :disabled="!online" aria-label="Archive this run (stops its work and hides it; nothing is deleted)" title="Archive run" @click="emit('archive')"><Archive :size="14" /></FleetButton>
      <FleetButton variant="icon" icon-only v-else class="" :disabled="!online" aria-label="Restore this run (its history and worker become visible again)" title="Restore run" @click="emit('restore')"><ArchiveRestore :size="14" /></FleetButton>
    </span>
  </div>
</template>
<style scoped>
/* Round-6 revert (#75 follow-up): dots right-aligned at the row edge, hidden on hover/focus
   when action icons show; they never wrap — when the row is too narrow they shrink and clip
   (effectively hidden) instead of breaking to a second line. Pure CSS, no measurement. */
.phase-dots { display:flex; flex:0 1 auto; flex-wrap:nowrap; gap:3px; margin-left:auto; min-width:0; overflow:hidden; }
.tree-row.job:is(:hover,:focus-within,.focus) > .phase-dots { display:none; }
.tree-row.job .acts { position:absolute; right:6px; }
/* Hidden action buttons must occupy no flow space, so the dots' auto margin
   pushes them fully flush to the row edge. On hover/focus they return to flow
   and take the edge alignment while the dots are hidden. */
.tree-row.job:is(:hover,:focus-within,.focus) .acts { position:static; margin-left:auto; }
/* When dots hide on hover/focus they take their auto margin with them; give the
   actions the edge alignment so icons stay at the row edge like other rows. */
.tree-row.job:is(:hover,:focus-within,.focus) .acts { margin-left:auto; }
.tree-row.job .name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
i { width: 6px; height: 6px; border-radius: 50%; background: var(--muted); opacity: .4; }
i.done { background: var(--success-dot); opacity: 1; } i.waiting { background: var(--warn-strong); opacity: 1; } i.running { background: var(--accent); opacity: 1; } i.failed, i.aborted { background: var(--danger-muted); opacity: 1; }
.tree-row.job.offline { opacity: .5; }
.tree-row.job.offline .busy-pulse { animation: none; }
</style>
