import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
// Kernel-owned lock: release follows process exit, never wall-clock expiry.
// All pack instances use the same host-local inode; do not unlink it.
export async function resourceLock(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'dependency-operations.lock');
  await writeFile(path, '', { flag: 'a', mode: 0o600 });
  return path;
}
export function lockedRunner(run, path) {
  return (command, args, options) => run('flock', ['--exclusive', '--timeout', '1800', path, command, ...args], options);
}
export function lockInstructions(path) {
  const quoted = "'" + path.replaceAll("'", "'\\''") + "'";
  return `Host resource coordination: EVERY dependency install, build, test, browser or Docker verification command must run under the shared kernel lock: flock --exclusive --timeout 1800 ${quoted} COMMAND ARGS. For compound commands use flock ... sh -c '...'. Never delete/replace the lock file, bypass the lock, or launch background commands that outlive it. Lock timeout is a blocker, not permission to bypass. Ordinary source inspection/editing and git operations do not require this lock. `;
}
