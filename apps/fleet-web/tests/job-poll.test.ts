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
  assert.match(source, /session\(target.sessionId\).abortTask\(run.id\)/);
});
test('private forms require device, session and agent ownership; mutations gate stale results', () => {
  const source = component('OperatorInputPanel');
  assert.match(source, /props.deviceId === selected.value\?\.deviceId/);
  assert.match(source, /props.sessionId === selected.value\?\.sessionId/);
  assert.match(source, /r.agentId === String\(selected.value\?\.agentId\)/);
  assert.equal((source.match(/if \(run === generation && props.deviceId === deviceId && props.sessionId === sessionId\)/g) ?? []).length, 4);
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

 test('owner polling survives hiding the sidebar and is independent of expanded rows', () => {
  const source = component('NetworkSidebar');
  const poller = source.indexOf('v-for="owner in pollingOwners"');
  assert.ok(poller > 0);
  assert.ok(poller < source.indexOf('<template v-if="layout.tree || ui.drawer">'));
  assert.match(source, /poll-only @runs=/);
  assert.match(source, /delete ownerRuns.value\[key\]/);
 });
