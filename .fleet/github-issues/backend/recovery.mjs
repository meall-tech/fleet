import { realpath, readFile } from 'node:fs/promises';
import { dirname, basename, join } from 'node:path';
import { git } from './implement.mjs';
// Recovery never stages or commits files and never converts interruption into success.
// Worktree-local progress checkpoint the implementation worker maintains; gitignored, never committed.
export const PROGRESS_NOTE = '.impl-progress.md';
const NOTE_LIMIT = 4000;
export async function readProgressNote(worktree) {
  try {
    const text = await readFile(join(worktree, PROGRESS_NOTE), 'utf8');
    const trimmed = text.trim();
    return trimmed ? trimmed.slice(0, NOTE_LIMIT) : null;
  } catch { return null; }
}
export async function preserveCommittedWork(worktree, branch, signal, ownership) {
  if (ownership) {
    const root = await realpath(await git(ownership.cwd, signal, 'rev-parse', '--show-toplevel'));
    const expected = join(dirname(root), '.fleet-worktrees', `${basename(root)}-issue-${ownership.issue}-${ownership.taskId}`);
    if (worktree !== expected || await realpath(worktree) !== expected) throw Error('Recovery refused: worktree ownership mismatch');
  }
  if (!/^fleet\/[A-Za-z0-9._/-]+$/.test(branch)) throw Error('Recovery refused: unexpected branch');
  if (await git(worktree, signal, 'branch', '--show-current') !== branch) throw Error('Recovery refused: branch changed');
  const head = await git(worktree, signal, 'rev-parse', 'HEAD');
  await git(worktree, signal, 'push', 'origin', `${head}:refs/heads/${branch}`);
  const remote = await git(worktree, signal, 'ls-remote', '--heads', 'origin', `refs/heads/${branch}`);
  if (remote.split(/\s+/)[0] !== head) throw Error('Recovery refused: remote HEAD not confirmed');
  let message = `Committed HEAD ${head} preserved on ${branch}. Uncommitted files retained locally; implementation is not complete.`;
  // Surface the cheap progress checkpoint first so the successor does not re-derive it from the diff.
  const note = await readProgressNote(worktree);
  if (note) message += `\n\nWorktree progress note ${PROGRESS_NOTE} (read this first; resume from it):
${note}`;
  return message;
}
