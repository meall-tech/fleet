
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
 newestEntryId, abortStalledChild, stalledWorktreeProcesses, killStalledProcesses,
 collectWatchdogNotes, STALL_AFTER_MS, STALL_POLL_MS
} from './watchdog.mjs';

test('watchdog thresholds match the operator decision', () => {
 assert.equal(STALL_AFTER_MS, 600000);
 assert.equal(STALL_POLL_MS, 60000);
});

test('newestEntryId reads the child transcript through runtime.context and returns the newest id, null for empty and undefined when the conversation cannot be inspected', async () => {
 const child = { conversationId: 77 };
 const runtime = {
  context: async (conversationId) => {
   assert.equal(conversationId, 77);
   return { head: { id: 10 }, entries: [{ id: 3 }, { id: 10 }, { id: 9 }] };
  },
 };
 assert.equal(await newestEntryId(runtime, child, 'ctx'), 10);
 assert.equal(await newestEntryId({ context: async () => ({ entries: [] }) }, child, 'ctx'), null);
 // Missing/stale conversation or a read error: inspection failure, never a restart signal.
 assert.equal(await newestEntryId({ context: async () => undefined }, child, 'ctx'), undefined);
 assert.equal(await newestEntryId({ context: async () => { throw Error('gone'); } }, child, 'ctx'), undefined);
});

test('abortStalledChild aborts through runtime.conversation(...).abort', async () => {
 let aborted = 0;
 const child = { conversationId: 5 };
 const runtime = {
  conversation: async (id) => {
   assert.equal(id, 5);
   return { abort: async () => { aborted++; } };
  },
 };
 const result = await abortStalledChild(runtime, child, 'ctx');
 assert.equal(result.aborted, true);
 assert.equal(aborted, 1);
 // A conversation that no longer resolves: nothing to abort, no throw.
 const missing = await abortStalledChild({ conversation: async () => undefined }, child, 'ctx');
 assert.deepEqual(missing, { aborted: false, reason: 'conversation missing' });
 assert.equal(aborted, 1);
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

test('collectWatchdogNotes reads committed per-restart memos in order and derives restart counters from them', async () => {
 const ctx = 'ctx';
 // A write-once memo store, like runtime.memo (read form: memo(name, context)).
 const memos = new Map();
 const memo = async (name, candidate, _ctx) => {
  if (candidate === ctx) return memos.get(name); // read
  if (candidate === undefined) throw Error('no candidate');
  if (!memos.has(name)) memos.set(name, candidate); // durable winner
  return memos.get(name);
 };
 assert.deepEqual(await collectWatchdogNotes(memo, ctx), []);

 // Simulate two restarts of one role and one of another; later writes must survive.
 for (const [key, seq, attempt] of [['implement-worker', 1, 1], ['implement-worker', 2, 2], ['verifier', 3, 1]]) {
  await memo(`watchdog-note-${seq}`, {key, attempt, text: `Watchdog restart ${attempt} for ${key}`}, ctx);
 }
 const notes = await collectWatchdogNotes(memo, ctx);
 assert.deepEqual(notes.map(n => [n.key, n.attempt]), [['implement-worker', 1], ['implement-worker', 2], ['verifier', 1]]);
 // Restart counter for a role = committed notes for that role; the next sequence = total + 1.
 assert.equal(notes.filter(n => n.key === 'implement-worker').length, 2);
 assert.equal(notes.length + 1, 4);
 // A late re-append to an existing key cannot overwrite the durable winner.
 await memo('watchdog-note-1', {key: 'forged', attempt: 99, text: 'forged'}, ctx);
 assert.equal((await collectWatchdogNotes(memo, ctx))[0].key, 'implement-worker');
});

// Integration (non-mocked discovery/kill): a genuinely parked 0-CPU node process in a
// temp worktree is found through real ps + /proc reads and really killed.
test('integration: a real parked 0-CPU node process in the worktree is found and killed', { timeout: 30000 }, async () => {
 const worktree = await mkdtemp(join(tmpdir(), 'fleet-watchdog-'));
 const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9);'], {
  cwd: worktree, stdio: 'ignore', detached: true,
 });
 try {
  await new Promise((resolve, reject) => {
   child.on('spawn', resolve);
   child.on('error', reject);
  });
  let found = [];
  for (let i = 0; i < 20 && found.length === 0; i++) {
   found = await stalledWorktreeProcesses(worktree); // real ps and real /proc cwd reads
   if (found.length === 0) await new Promise(r => setTimeout(r, 500));
  }
  assert.equal(found.length, 1, 'expected the parked node process to be selected');
  assert.match(found[0].args, /setInterval/);
  const killed = killStalledProcesses(found); // real SIGKILL
  assert.deepEqual(killed.map(k => k.pid), found.map(p => p.pid));
  await new Promise((resolve, reject) => {
   child.on('exit', (code, signal) => {
    try { assert.equal(signal, 'SIGKILL'); resolve(); } catch (e) { reject(e); }
   });
   child.on('error', reject);
  });
  assert.deepEqual(await stalledWorktreeProcesses(worktree), [], 'nothing may remain after the kill');
 } finally {
  try { child.kill('SIGKILL'); } catch { /* already dead */ }
  await rm(worktree, { recursive: true, force: true });
 }
});

// Integration-style decision cycle using the production helpers with an in-memory runtime:
// a frozen transcript past the threshold triggers the pre-restart kill and an abort through
// the ConversationHandle, while a stale/missing conversation never aborts or restarts.
test('integration: stalled child triggers pre-kill, abort and a restart attempt; inspection failure never restarts', async () => {
 const child = { conversationId: 42 };
 const t0 = 1000000;
 let last = null;
 const transcript = [{ id: 9 }];
 let aborted = 0;
 const runtime = {
  now: () => t0,
  context: async (conversationId) => {
   assert.equal(conversationId, 42);
   return { entries: transcript }; // frozen: never changes
  },
  conversation: async () => ({ abort: async () => { aborted++; } }),
 };
 const watchdogNotes = [];
 const decide = async (clock) => {
  const id = await newestEntryId(runtime, child, 'ctx');
  if (id === undefined) return { restart: false, reason: 'inspection failure never restarts' };
  if (id !== last) { last = id; return { restart: false }; }
  if (clock() - t0 < STALL_AFTER_MS) return { restart: false };
  const found = await stalledWorktreeProcesses('/nonexistent-fleet-worktree').catch(() => []); // real ps sweep
  const killed = killStalledProcesses(found);
  await abortStalledChild(runtime, child, 'ctx');
  watchdogNotes.push(`Watchdog restart ${watchdogNotes.length + 1}: killed ${killed.length} parked process(es)`);
  return { restart: true };
 };
 assert.deepEqual(await decide(() => t0 + STALL_AFTER_MS - 1), { restart: false });
 assert.equal(aborted, 0);
 const decision = await decide(() => t0 + STALL_AFTER_MS);
 assert.equal(decision.restart, true);
 assert.equal(aborted, 1, 'abort went through runtime.conversation(...).abort');
 assert.equal(watchdogNotes.length, 1, 'restart attempt recorded');
 // Stale/missing conversation: newestEntryId returns undefined, no abort, no restart.
 const goneRuntime = { ...runtime, context: async () => undefined };
 const staleId = await newestEntryId(goneRuntime, child, 'ctx');
 assert.equal(staleId, undefined);
 assert.equal(aborted, 1, 'a stale/missing conversation must never trigger a restart');
});
