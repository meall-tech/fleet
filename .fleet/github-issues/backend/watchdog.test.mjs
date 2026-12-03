
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newestEntryId, stalledWorktreeProcesses, killStalledProcesses, STALL_AFTER_MS, STALL_POLL_MS } from './watchdog.mjs';

test('watchdog thresholds match the operator decision', () => {
 assert.equal(STALL_AFTER_MS, 600000);
 assert.equal(STALL_POLL_MS, 60000);
});

test('newestEntryId returns the newest id, null for empty and undefined on inspection failure', async () => {
 const page = { items: [{ id: 42 }] };
 assert.equal(await newestEntryId({ entries: async () => page }, undefined), 42);
 assert.equal(await newestEntryId({ entries: async () => ({ items: [] }) }, undefined), null);
 assert.equal(await newestEntryId({ entries: async () => { throw Error('gone'); } }, undefined), undefined);
});

test('stalledWorktreeProcesses selects only 0-CPU test/build processes inside the worktree', async () => {
 const root = '/tmp/fleet-worktree-fixture';
 const stdout = [
  ' 100  0.0 node --import tsx --test tests/leak.test.ts',   // 0-CPU node in worktree: stalled
  ' 101  0.2 npm run build',                                  // <0.5 CPU but outside worktree
  ' 102  7.4 node --test tests/other.test.ts',                // busy CPU: not stalled
  ' 103  0.0 vim notes.txt',                                  // not a test/build command
  ' 104  0.0 tsx --test tests/hub.test.ts',                   // 0-CPU tsx in worktree: stalled
  '  12  0.0 node server.js',                                 // cwd unreadable: skipped
  'garbage line',
 ].join('\n');
 const run = async (cmd, args) => {
  assert.equal(cmd, 'ps'); assert.deepEqual(args, ['-eo','pid=,pcpu=,args=']);
  return { stdout };
 };
 const cwdOf = async pid => {
  if (pid === 100 || pid === 104) return root;
  if (pid === 101) return '/tmp/other-place';
  throw Error('no /proc');
 };
 const procs = await stalledWorktreeProcesses(root, run, cwdOf);
 assert.deepEqual(procs.map(p => p.pid), [100, 104]);
 assert.match(procs[0].args, /tests\/leak.test.ts/);
});

test('killStalledProcesses kills what it finds and survives already-exited pids', () => {
 const killed = [];
 const kill = (pid, sig) => { if (pid === 999) throw Error('ESRCH'); killed.push([pid, sig]); };
 const result = killStalledProcesses([{pid: 7, args: 'node --test'}, {pid: 999, args: 'npm ci'}], kill);
 assert.deepEqual(killed, [[7, 'SIGKILL']]);
 assert.equal(result.length, 1);
 assert.equal(result[0].pid, 7);
});
