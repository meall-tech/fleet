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
 * Newest visible transcript entry id of a conversation, or undefined when the
 * conversation cannot be inspected. Inspection failure must never trigger a restart.
 */
export async function newestEntryId(child, context) {
  try {
    const page = await child.entries({ order: 'descending' }, 1, undefined, context);
    return page.items[0]?.id ?? null;
  } catch { return undefined; }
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
