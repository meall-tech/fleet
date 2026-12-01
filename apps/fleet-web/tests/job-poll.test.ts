import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pollJob, phaseStatus } from '../apps/fleet-web-fe/src/client/job-poll';
test('sidebar polling bounds concurrency and releases slots after failures', async () => {
  let active = 0, peak = 0;
  await Promise.all(Array.from({ length: 30 }, (_, i) => pollJob(async () => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active--;
    if (i % 3 === 0) throw new Error('offline');
    return i;
  }).catch(() => undefined)));
  assert.equal(peak, 4);
  assert.equal(await pollJob(async () => 42), 42);
});
test('SDK phase states have accessible UX labels', () => {
  assert.deepEqual(['pending','running','waiting','done','failed','aborted','skipped'].map(phaseStatus), ['inactive','running','waiting','completed','failed','cancelled','inactive']);
});

// Guard the component boundaries as well as the shared polling primitive.
import { readFileSync } from 'node:fs';
const component = (name: string) => readFileSync(new URL(`../apps/fleet-web-fe/src/components/${name}.vue`, import.meta.url), 'utf8');
test('job navigation waits for render and stop uses owning session', () => {
  const source = component('SidebarJobs');
  assert.match(source, /await nextTick\(\)/);
  assert.match(source, /const owner = \{ \.\.\.props.target \}/);
  assert.match(source, /selected.value\?\.sessionId !== t.sessionId/);
  assert.match(source, /session\(props.target.sessionId\).abortTask\(run.id\)/);
  assert.match(source, /if \(!props\.online \|\| props\.archived\) return/, 'navigation is gated on device reachability and archived rows open in place');
});
test('private forms require device, session and agent ownership; mutations gate stale results', () => {
  const source = component('OperatorInputPanel');
  assert.match(source, /props.deviceId === selected.value\?\.deviceId/);
  assert.match(source, /props.sessionId === selected.value\?\.sessionId/);
  assert.match(source, /r.agentId === String\(selected.value\?\.agentId\)/);
  assert.equal((source.match(/if \(run === generation && props.deviceId === deviceId && props.sessionId === sessionId\)/g) ?? []).length, 7);
});
test('reveal invalidates on every selection transition, including away and back', () => {
  const source = component('SidebarJobs');
  assert.match(source, /watch\(selected,.*navigationGeneration\+\+/);
  assert.match(source, /flush: 'sync'/);
  assert.match(source, /if \(navigation !== navigationGeneration\) return/);
});
test('submitting one request preserves other pending drafts', () => {
  const source = component('OperatorInputPanel');
  const answer = source.slice(source.indexOf('async function answer'), source.indexOf('async function cancel'));
  assert.doesNotMatch(answer, /clearReplies\(/);
  assert.match(answer, /delete replies.value\[request.id\]/);
});

test('attention has one publisher and drops disconnected sessions before publication', () => {
  const panel = component('OperatorInputPanel');
  assert.doesNotMatch(panel, /inputAttention\.value\[/);
  const attention = readFileSync(new URL('../apps/fleet-web-fe/src/client/input-attention.ts', import.meta.url), 'utf8');
  assert.match(attention, /Object.entries\(next\).filter\(\(\[key\]\) => live.has\(key\)\)/);
  assert.match(attention, /controller.abort\(\); clearTimeout\(timer\)/);
});

 test('run polling runs through one shared coordinator, not per-component timers', () => {
  const source = component('NetworkSidebar');
  assert.match(source, /watchOwnerRuns/);
  assert.match(source, /reconcileOwnerRuns/);
  assert.match(source, /delete ownerRuns.value\[key\]/);
  assert.match(source, /visible: \(\) => layout.tree \|\| ui.drawer/, 'hidden panels suspend requests');
  assert.match(source, /online: \(\) => isOnline\(owner\)/, 'offline cores suspend requests');
  const jobs = component('SidebarJobs');
  assert.doesNotMatch(jobs, /timer = setTimeout\(\(\) => void refresh/);
  assert.doesNotMatch(jobs, /setInterval/);
  assert.match(jobs, /polls nothing/);
 });

test('run rows follow the shared parent/leaf contract', () => {
  const jobs = component('SidebarJobs');
  const sidebar = component('NetworkSidebar');
  assert.match(jobs, /class="tree-row job"/, 'run rows reuse the TreeRow presentation primitives');
  assert.match(jobs, /:aria-expanded="workers \? open : undefined"/);
  assert.match(jobs, /aria-label="`Stop \$\{item.title\}`"/);
  assert.match(jobs, /:disabled="!online"/, 'run actions are gated on reachability');
  assert.match(sidebar, /runWorkers\(row.node, row.job\)/, 'runs with workers behave as parents');
  assert.match(sidebar, /expanded.has\(row.key\)/, 'keyboard toggling uses the run expansion key');
});
