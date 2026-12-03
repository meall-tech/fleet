// Stalled-worker watchdog helpers for github-issue-implement (issue #105 F).
// A worker phase whose conversation shows no history progress for ~10 minutes while
// running is restarted. Before restarting, any 0-CPU child test/build process the
// worker spawned inside its worktree is killed: the observed failure mode is a
// leaked handle (spawned hub, EventSource, keepalive fetch) that leaves a test
// process parked at 0% CPU while the worker waits on its bash tool forever.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { realpath, readlink } from 'node:fs/promises';
import { join } from 'node:path';

const exec = promisify(execFile);
const safeReal = (p) => realpath(p).catch(() => p);

/** No history progress for this long while the phase is running = stalled. */
export const STALL_AFTER_MS = 600000;
/** Poll cadence for transcript progress. */
export const STALL_POLL_MS = 60000;

/**
 * Newest committed entry id of a subagent conversation, via TaskRuntime.context()
 * (the supported progress scan for a conversation this task owns; TaskRuntime.entries
 * queries the task's own conversation only). Returns:
 *   number  - newest visible entry id
 *   null    - the conversation has no committed entries
 *   undefined - the conversation cannot be inspected (missing/stale, or read threw):
 *               inspection failure must never trigger a restart.
 */
export async function newestEntryId(runtime, child, context) {
  try {
    const view = await runtime.context(child.conversationId, context);
    // Missing conversation (undefined view) or an empty view: no evidence of progress.
    if (!view || !Array.isArray(view.entries)) return undefined;
    let newest = null;
    for (const entry of view.entries) {
      if (typeof entry?.id === 'number' && (newest === null || entry.id > newest)) newest = entry.id;
    }
    return newest;
  } catch { return undefined; }
}

/**
 * Abort a stalled subagent conversation through its ConversationHandle
 * (`runtime.conversation(id, context).abort`): withdraw queued inputs and stop the
 * run. A missing/stale conversation resolves without aborting; failures are reported
 * as an error so the caller can still decide to restart on the evidence it already has.
 */
export async function abortStalledChild(runtime, child, context) {
  const handle = await runtime.conversation(child.conversationId, context);
  if (!handle) return { aborted: false, reason: 'conversation missing' };
  await handle.abort(context);
  return { aborted: true, reason: 'aborted' };
}

/**
 * Test/build processes parked at ~0% CPU whose working directory is inside the
 * worktree (Linux /proc; other platforms return [] and the restart proceeds
 * without the pre-kill guard).
 */
export async function stalledWorktreeProcesses(worktree, run = exec, cwdOf = async pid => readlink(join('/proc', String(pid), 'cwd'))) {
  const root = await safeReal(worktree);
  const { stdout } = await run('ps', ['-eo', 'pid=,pcpu=,args='], { timeout: 15000, maxBuffer: 1024 * 1024 });
  const found = [];
  for (const line of stdout.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+([\d.]+)\s+(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const cpu = Number(match[2]);
    const args = match[3];
    if (!/\b(node|npm|npx|tsx|vitest|jest|tsc|vite|playwright)\b/.test(args)) continue;
    if (cpu >= 0.5) continue; // only genuinely parked processes
    try {
      const cwd = await safeReal(await cwdOf(pid));
      if (cwd === root || cwd.startsWith(root + '/')) found.push({ pid, args: args.slice(0, 200) });
    } catch { /* exited, or no /proc cwd */ }
  }
  return found;
}

/** Kill the parked processes found by stalledWorktreeProcesses. */
export function killStalledProcesses(found, kill = (pid, sig) => process.kill(pid, sig)) {
  const killed = [];
  for (const { pid, args } of found) {
    try { kill(pid, 'SIGKILL'); killed.push({ pid, args }); } catch { /* already gone */ }
  }
  return killed;
}

/**
 * Watchdog intervention notes, durable across task restarts. Each intervention is its
 * own memo key `watchdog-note-<n>` (runtime.memo is write-once, so an appended array
 * would silently drop later restarts); n = committed notes + 1 keeps the sequence
 * contiguous and ordered, and restart counters are derived from the committed notes.
 */
export async function collectWatchdogNotes(memo, context) {
  const notes = [];
  for (let n = 1; ; n++) {
    const note = await memo(`watchdog-note-${n}`, context);
    if (note === undefined) break;
    notes.push(note);
  }
  return notes;
}
