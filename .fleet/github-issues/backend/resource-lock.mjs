import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { join } from 'node:path';
// Kernel-owned lock: release follows process exit, never wall-clock expiry.
// All pack instances use the same host-local inode; do not unlink it.
export async function resourceLock(directory, scope) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, scope ? `workspace-${createHash('sha256').update(resolve(scope)).digest('hex')}.lock` : 'dependency-operations.lock');
  await writeFile(path, '', { flag: 'a', mode: 0o600 });
  return path;
}
export function lockedRunner(run, path) {
  return (command, args, options) => run('flock', ['--exclusive', '--timeout', '1800', path, command, ...args], options);
}
export function lockInstructions(path) {
  const quoted = "'" + path.replaceAll("'", "'\\''") + "'";
  return `Host resource coordination: Commands mutating a shared checkout, dependency tree, fixed port or named Docker resource must run under the resource lock: flock --exclusive --timeout 1800 ${quoted} COMMAND ARGS. For compound commands use flock ... sh -c '...'. Never delete/replace the lock file, bypass the lock, or launch background commands that outlive it. Lock timeout is a blocker, not permission to bypass. Independent worktree builds/tests may run concurrently only with separate dependency/output directories, disposable HOME/data, dynamic ports, unique Docker names and no inherited credentials. Browser suites must use disposable faux backends/hubs, never the operator hub. Ordinary source inspection/editing does not require this lock. `;
}
