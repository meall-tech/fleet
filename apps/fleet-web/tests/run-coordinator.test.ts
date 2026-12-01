// Coordinator behavior tests: adaptive polling, terminal silence, offline/hidden suspension,
// stale-response discard, error backoff, dedupe and per-owner fairness — production coordinator
// code with a disposable scripted transport, no browsers and no real network.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { JobRun } from '../../fleet-sdk/src/jobs.js';
import { reconcileOwnerRuns, setRunsReader, watchOwnerRuns } from '../apps/fleet-web-fe/src/client/run-coordinator.js';

const run = (id: number, status: JobRun['status']): JobRun => ({
  id, job: 'demo', title: `Run ${id}`, run: 1, input: {}, startedBy: 'you', background: true,
  status, phases: [], resumed: 0, startedAt: 1, updatedAt: 1,
});

type Transport = {
  calls: { deviceId: string; sessionId: string; agentId: number; filter: string }[];
  setScript: (runs: JobRun[]) => void;
  setFault: () => void;
};
// One scripted transport per test; each call records owner and filter.
function transport(): Transport {
  const calls: Transport['calls'][number][] = [];
  let script: JobRun[] = [];
  let fault = false;
  setRunsReader(async (deviceId, sessionId, agentId, filter) => {
    calls.push({ deviceId, sessionId, agentId, filter });
    if (fault) throw new Error('core is down');
    return script;
  });
  return {
    calls,
    setScript: (runs) => { script = runs; fault = false; },
    setFault: () => { fault = true; },
  };
}


const ONLINE = { visible: () => true, online: () => true };
const tick = async () => new Promise<void>((r) => setImmediate(r));
// Mocked timers need an explicit pump: run due timers, then let async turns settle.
const flush = async () => { mock.timers.tick(0); await tick(); await tick(); };

test('active runs poll on their cadence; terminal runs stop recurring polling and reconcile on demand', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const t = transport();
  try {
    const seen: number[][] = [];
    t.setScript([run(10, 'running')]);
    watchOwnerRuns({ deviceId: 'd1', sessionId: 's1', agentId: 1 }, { onRuns: (runs) => seen.push(runs.map((r) => r.id)), ...ONLINE });
    await flush();
    assert.equal(t.calls.length, 1, 'discovery fetches once on subscribe');
    assert.deepEqual(t.calls[0], { deviceId: 'd1', sessionId: 's1', agentId: 1, filter: 'active' });

    mock.timers.tick(2000);
    await flush();
    assert.equal(t.calls.length, 2, 'an active run keeps its 2s cadence');

    t.setScript([run(10, 'waiting')]);
    mock.timers.tick(2000);
    await flush();
    assert.equal(t.calls.length, 3, 'waiting runs still poll');

    t.setScript([run(10, 'completed')]);
    mock.timers.tick(2000);
    await flush();
    const afterTerminal = t.calls.length;
    assert.equal(afterTerminal, 4, 'the terminal transition is fetched once');

    mock.timers.tick(60_000);
    await flush();
    assert.equal(t.calls.length, afterTerminal, 'terminal runs generate no dedicated constant polling');

    reconcileOwnerRuns();
    await flush();
    assert.equal(t.calls.length, afterTerminal + 1, 'reconcile() re-checks terminal owners on demand');
    assert.deepEqual(seen.at(-1), [10]);
  } finally {
    setRunsReader();
    mock.timers.reset();
  }
});

test('offline cores are suspended and resume with a reconcile on reconnect', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const t = transport();
  try {
    let online = false;
    const seen: JobRun[][] = [];
    watchOwnerRuns({ deviceId: 'd1', sessionId: 's2', agentId: 1 }, { onRuns: (runs) => seen.push(runs), visible: ONLINE.visible, online: () => online });
    await flush();
    assert.equal(t.calls.length, 0, 'no discovery request against an unreachable core');
    t.setScript([run(10, 'running')]);
    online = true;
    reconcileOwnerRuns();
    await flush();
    assert.equal(t.calls.length, 1, 'reconnect reconciles immediately');
    assert.equal(seen.length, 1);
    mock.timers.tick(2000);
    await flush();
    assert.equal(t.calls.length, 2, 'recurring polling resumes while reachable');
    online = false;
    reconcileOwnerRuns();
    await flush();
    const frozen = t.calls.length;
    mock.timers.tick(20_000);
    await flush();
    assert.equal(t.calls.length, frozen, 'disconnecting suspends recurring requests');
  } finally {
    setRunsReader();
    mock.timers.reset();
  }
});

test('hidden views suspend requests; unmount cancels timers and late responses never overwrite', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const t = transport();
  try {
    let visible = false;
    const seen: number[][] = [];
    t.setScript([run(10, 'completed')]);
    const stop = watchOwnerRuns({ deviceId: 'd1', sessionId: 's3', agentId: 1 }, { onRuns: (runs) => seen.push(runs.map((r) => r.id)), visible: () => visible, online: ONLINE.online });
    await flush();
    assert.equal(t.calls.length, 0, 'hidden panels do not fetch');
    visible = true;
    reconcileOwnerRuns();
    await flush();
    assert.equal(t.calls.length, 1);
    t.setScript([run(10, 'running')]);
    // The coordinator rate-limits reconcile behind its own cadence, so advance past it.
    mock.timers.tick(2000);
    reconcileOwnerRuns();
    await flush();
    assert.equal(t.calls.length, 2, 'a newly active run keeps polling');
    mock.timers.tick(2000);
    await flush();
    assert.equal(t.calls.length, 3, 'an active run keeps its cadence');
    visible = false;
    reconcileOwnerRuns();
    await flush();
    const frozen = t.calls.length;
    mock.timers.tick(20_000);
    await flush();
    assert.equal(t.calls.length, frozen, 'a hidden view stops the active-run cadence');
    t.setScript([run(10, 'completed')]);
    visible = true;
    stop();
    reconcileOwnerRuns();
    await flush();
    assert.equal(t.calls.length, frozen, 'a cancelled subscription issues nothing further');
    assert.deepEqual(seen, [[10], [10], [10]]);
  } finally {
    setRunsReader();
    mock.timers.reset();
  }
});

test('stale responses cannot overwrite newer state; errors retain last-known data and back off', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    // A fetch still in flight when its subscription is cancelled must never deliver: the late
    // response is stale after the unmount bumped the generation.
    let release: ((runs: JobRun[]) => void) | undefined;
    const pending = new Promise<JobRun[]>((resolve) => { release = resolve; });
    let hangCalls = 0;
    setRunsReader(async () => (hangCalls++ === 0 ? pending : []));
    const late: number[][] = [];
    const stopHanging = watchOwnerRuns({ deviceId: 'd1', sessionId: 's7', agentId: 1 }, { onRuns: (runs) => late.push(runs.map((r) => r.id)), ...ONLINE });
    await flush();
    assert.equal(hangCalls, 1, 'the in-flight fetch started');
    stopHanging();
    release([run(99, 'running')]);
    await flush();
    assert.deepEqual(late, [], 'stale queued responses never overwrite newer state');

    // Error path on the production reader.
    const t2 = transport();
    t2.setScript([run(10, 'completed')]);
    const seen2: number[][] = [];
    watchOwnerRuns({ deviceId: 'd1', sessionId: 's4', agentId: 1 }, { onRuns: (runs) => seen2.push(runs.map((r) => r.id)), ...ONLINE });
    await flush();
    assert.equal(seen2.length, 1);
    t2.setFault();
    // Terminal owners only fetch through reconcile; advance past the rate-limit then request one.
    mock.timers.tick(2000);
    reconcileOwnerRuns();
    await flush();
    assert.equal(t2.calls.length, 2, 'the failed fetch keeps the last known runs and backs off');
    assert.equal(seen2.length, 1, 'failed fetches keep the last known runs');
    t2.setScript([run(10, 'completed')]);
    mock.timers.tick(5000);
    await flush();
    assert.equal(t2.calls.length, 3, 'the error backoff retry fires');
    mock.timers.tick(20_000);
    await flush();
    const recovered = t2.calls.length;
    assert.equal(seen2.at(-1)?.[0], 10, 'recovery delivers fresh data');
    mock.timers.tick(20_000);
    await flush();
    assert.equal(t2.calls.length, recovered, 'success stops the error loop');
  } finally {
    setRunsReader();
    mock.timers.reset();
  }
});

test('many subscribers share one fetch per owner and devices stay independent', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const t = transport();
  try {
    t.setScript([run(10, 'running'), run(9, 'completed')]);
    const a: number[][] = [];
    const b: number[][] = [];
    const stopA = watchOwnerRuns({ deviceId: 'd1', sessionId: 's5', agentId: 1 }, { onRuns: (runs) => a.push(runs.map((r) => r.id)), ...ONLINE });
    watchOwnerRuns({ deviceId: 'd1', sessionId: 's5', agentId: 2 }, { onRuns: (runs) => b.push(runs.map((r) => r.id)), ...ONLINE });
    await flush();
    assert.equal(t.calls.filter((c) => c.agentId === 1).length, 1, 'deduped per owner');
    assert.equal(t.calls.filter((c) => c.agentId === 2).length, 1, 'a second owner fetches its own summary');
    assert.equal(t.calls.filter((c) => c.deviceId === 'd2').length, 0, 'unrelated devices are untouched');
    assert.deepEqual(a.at(-1), [10, 9]);
    assert.deepEqual(b.at(-1), [10, 9]);
    stopA();
    t.setScript([run(10, 'completed')]);
    reconcileOwnerRuns();
    await flush();
    assert.equal(a.length, 1, 'a removed subscriber stops receiving updates');
  } finally {
    setRunsReader();
    mock.timers.reset();
  }
});

test('archive view reads archived runs; collapsed owners still discover runs once', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const t = transport();
  try {
    let archived = false;
    t.setScript([run(10, 'completed')]);
    watchOwnerRuns({ deviceId: 'd1', sessionId: 's6', agentId: 1 }, { onRuns: () => {}, ...ONLINE, archived: () => archived });
    await flush();
    assert.equal(t.calls[0].filter, 'active');
    archived = true;
    mock.timers.tick(2000);
    reconcileOwnerRuns();
    await flush();
    assert.equal(t.calls.at(-1)?.filter, 'archived', 'the archive view queries archived runs');
  } finally {
    setRunsReader();
    mock.timers.reset();
  }
});
