// Phase-ordering and observability tests for the github-issue-implement
// cleanup phase (issue #204): cleanup must run as its own visible phase after
// the Report phase and strictly before any success claim (ready-for-review
// mark, final PR/issue comments, completion), a cleanup refusal must fail the
// run with the offending path listed and leave the worktree intact, and
// abort/error recovery outcomes must surface on the cleanup phase, not only in
// the raw error string. Uses the same esbuild + vm fixture as lifecycle.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../../apps/fleet-backend/package.json', import.meta.url));
const { transformSync } = require('esbuild');

const source = (await readFile(new URL('./index.ts', import.meta.url), 'utf8'))
  .replace(/^import .*?;\n/gm, '')
  .replace('export async function register', 'async function register');

const IMPLEMENT_PHASES = [
  { id: 'prepare', label: 'Prepare' },
  { id: 'implement', label: 'Implement' },
  { id: 'report', label: 'Report' },
  { id: 'cleanup', label: 'Cleanup' },
];

async function compile(sandbox, host) {
  sandbox.defineDoc = x => x;
  sandbox.defineTask = x => x;
  sandbox.JobRuns = {};
  sandbox.structuredClone = structuredClone;
  sandbox.SyntaxError = SyntaxError;
  vm.createContext(sandbox);
  vm.runInContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code + '\nglobalThis.register = register;', sandbox);
  return await (await sandbox.register(host ?? { dataDir: '/fixture', durable: { open: async () => ({ commit: async fn => fn({ doc: async () => ({ owners: {} }) }) }) } })).session({ id: 'fixture', cwd: '/fixture' });
}

function runtimeFor(run, saved) {
  return {
    signal: new AbortController().signal,
    now: () => 1,
    agent: async () => ({ cwd: '/repo' }),
    memo: async (key, ...args) => args.length === 2 ? (saved[key] = args[0]) : saved[key],
    commit: async fn => fn({ doc: async () => ({ items: { 1: run } }) }),
  };
}

function implementSandbox(sequence) {
  const pr = { state: 'open', head: { ref: 'fleet/issue-5' }, body: 'original', draft: false, node_id: 'n1' };
  return {
    manifest: { components: { jobs: [{ id: 'github-issue-implement', phases: IMPLEMENT_PHASES }] } },
    collectWatchdogNotes: async () => [],
    admitSlot: () => {},
    resourceLock: async () => '',
    lockedRunner: () => ({}),
    lockInstructions: () => '',
    syncPrompt: () => '',
    git: async () => '/fixture/tree',
    newestEntryId: async () => 1,
    waitForSubagent: async () => ({ status: 'done', text: 'WORKER REPORT' }),
    startSubagent: async () => ({ conversationId: 9 }),
    chooseTarget: async () => ({ pr: 'https://github.com/meall-tech/fleet/pull/5', branch: 'fleet/issue-5', prNumber: 5, base: 'main' }),
    prepareWorktree: async () => '/fixture/tree',
    linkIssue: body => body,
    cleanupPreservedWorktree: async () => { sequence.push('cleanup'); },
    github: async (args) => {
      if (args.includes('--method') && args.includes('POST')) {
        sequence.push(args.some(a => String(a).includes('issues/5/comments')) ? 'comment-final' : 'comment-issue-final');
        return {};
      }
      return pr;
    },
    list: async () => [],
    STALL_POLL_MS: 50, STALL_AFTER_MS: 10 ** 12,
    preserveCommittedWork: async () => 'Committed HEAD abc preserved on fleet/issue-5.',
    setTimeout, clearTimeout, setInterval, clearInterval,
  };
}

test('manifest declares a fourth cleanup phase for github-issue-implement', async () => {
  const manifest = JSON.parse(await readFile(new URL('../fleet-pack.json', import.meta.url), 'utf8'));
  const job = manifest.components.jobs.find(j => j.id === 'github-issue-implement');
  assert.deepEqual(job.phases.map(p => p.id), ['prepare', 'implement', 'report', 'cleanup']);
  assert.match(job.phases[3].summary, /worktree/i);
});

test('success path: cleanup runs after the report phase and before any final comment or completion', async () => {
  const sequence = [];
  const sandbox = implementSandbox(sequence);
  const pack = await compile(sandbox);
  const run = { phases: [{ status: 'pending' }, { status: 'pending' }, { status: 'pending' }, { status: 'pending' }] };
  const saved = {};
  const task = { id: 1, conversationId: 1, input: { input: { issue: 5, repository: 'meall-tech/fleet' } }, state: { checkpoint: {} } };
  await pack.tasks[0].phases.run(task, runtimeFor(run, saved), {});
  assert.equal(run.status, 'completed');
  // Cleanup is observable as its own phase and precedes every final success claim.
  assert.equal(run.phase, 'cleanup');
  // One in-flight worker outcome comment may post during Implement; everything
  // after cleanup is the final PR/issue readiness publication.
  assert.equal(sequence[1], 'cleanup');
  assert.equal(sequence.length, 4);
  assert.ok(sequence.slice(2).every(step => step.startsWith('comment')));
  // No success claim before cleanup: the run result is published only afterwards.
  assert.match(run.result, /pull\/5/);
  assert.equal(run.phases[2].status, 'done');
  assert.equal(run.phases[3].status, 'done');
  // Plain success is reported explicitly on the Cleanup phase, and the run
  // result no longer references the removed worktree path.
  assert.match(run.phases[3].summary, /Worktree removed after verifying branch fleet\/issue-5 is preserved on origin/);
  assert.doesNotMatch(run.result ?? '', /Worktree:/);
});

test('cleanup refusal fails the run with the offending path and posts no success claims', async () => {
  const sequence = [];
  const sandbox = implementSandbox(sequence);
  sandbox.cleanupPreservedWorktree = async () => { sequence.push('cleanup'); throw Error('Cleanup refused: uncommitted files remain: .env.local'); };
  const pack = await compile(sandbox);
  const run = { phases: [{ status: 'pending' }, { status: 'pending' }, { status: 'pending' }, { status: 'pending' }] };
  const saved = {};
  const task = { id: 1, conversationId: 1, input: { input: { issue: 5, repository: 'meall-tech/fleet' } }, state: { checkpoint: {} } };
  await pack.tasks[0].phases.run(task, runtimeFor(run, saved), {});
  assert.equal(run.status, 'failed');
  assert.match(run.error, /Cleanup refused: uncommitted files remain: \.env\.local/);
  assert.equal(sequence[1], 'cleanup');
  assert.ok(sequence.slice(2).every(step => !step.startsWith('comment')));
  assert.equal(run.result, undefined);
});

test('abort surfaces the preservation outcome on the cleanup phase, not only in the error string', async () => {
  const sandbox = { manifest: { components: { jobs: [{ id: 'github-issue-implement', phases: IMPLEMENT_PHASES }] } }, preserveCommittedWork: async () => 'Committed HEAD abc preserved on fleet/issue-5.' };
  const pack = await compile(sandbox);
  const run = { phases: [{ status: 'running' }, { status: 'pending' }, { status: 'pending' }, { status: 'pending' }] };
  const saved = { target: { branch: 'fleet/issue-5' }, worktree: '/fixture/tree' };
  sandbox.collectWatchdogNotes = async () => [];
  const task = { id: 1, conversationId: 1, input: { input: { issue: 5, repository: 'meall-tech/fleet' } }, state: { checkpoint: {} } };
  await pack.tasks[0].abort(task, runtimeFor(run, saved), {});
  assert.equal(run.status, 'aborted');
  assert.match(run.error, /preserved on fleet\/issue-5/);
  assert.match(run.phases[3].summary, /preserved on fleet\/issue-5/);
  assert.equal(run.phases[3].status, 'aborted');
  assert.equal(run.result, undefined);
});

test('error path surfaces the recovery outcome on the cleanup phase summary', async () => {
  const sandbox = { manifest: { components: { jobs: [{ id: 'github-issue-implement', phases: IMPLEMENT_PHASES }] } }, collectWatchdogNotes: async () => [] };
  const pack = await compile(sandbox, { dataDir: '/fixture', durable: { open: async () => { throw new SyntaxError('invalid fixture'); } } });
  const run = { phases: [{ status: 'running' }, { status: 'pending' }, { status: 'pending' }, { status: 'pending' }] };
  const saved = { target: { branch: 'fleet/issue-5' }, worktree: '/fixture/tree' };
  sandbox.preserveCommittedWork = async () => 'RECOVERED: committed work preserved.';
  const task = { id: 1, conversationId: 1, input: { input: { issue: 5, repository: 'meall-tech/fleet' } }, state: { checkpoint: {} } };
  await pack.tasks[0].phases.run(task, runtimeFor(run, saved), {});
  assert.equal(run.status, 'failed');
  assert.match(run.error, /invalid JSON[\s\S]*RECOVERED/);
  assert.match(run.phases[3].summary, /RECOVERED/);
});
