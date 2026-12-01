import { realpath, rm, readFile, writeFile, rename, lstat } from 'node:fs/promises';
import { dirname, basename, join } from 'node:path';
import { discoverPackages, dependencyCache } from './setup.mjs';
import { git } from './implement.mjs';

// Force removal is permitted only for an owned, clean, remotely preserved worktree.
export async function cleanupPreservedWorktree(cwd, worktree, branch, signal, taskId, issue) {
  const root = await realpath(await git(cwd, signal, 'rev-parse', '--show-toplevel'));
  const expected = join(dirname(root), '.fleet-worktrees', `${basename(root)}-issue-${issue}-${taskId}`);
  if (!worktree || worktree !== expected || worktree === cwd) throw Error('Refusing to clean the primary checkout');
  const receipt = expected + '.preserved.json';
  let missing = false;
  try { await lstat(worktree); } catch (error) { if (error.code !== 'ENOENT') throw error; missing = true; }
  if (missing) {
    const saved = JSON.parse(await readFile(receipt, 'utf8'));
    if (saved.worktree !== expected || saved.branch !== branch || saved.taskId !== taskId || saved.issue !== issue || !/^[a-f0-9]{40,64}$/.test(saved.head)) throw Error('Invalid cleanup preservation receipt');
    const remote = await git(cwd, signal, 'ls-remote', '--heads', 'origin', `refs/heads/${branch}`);
    if (remote.split(/\s+/)[0] !== saved.head) throw Error('Cleanup replay refused: remote preservation is unconfirmed');
    await rm(dependencyCache(worktree), {recursive:true, force:true});
    return;
  }
  if (await realpath(worktree) !== expected) throw Error('Refusing to clean the primary checkout');
  if (await git(worktree, signal, 'branch', '--show-current') !== branch) throw Error('Cleanup refused: branch changed');
  const head = await git(worktree, signal, 'rev-parse', 'HEAD');
  const remote = await git(worktree, signal, 'ls-remote', '--heads', 'origin', `refs/heads/${branch}`);
  if (remote.split(/\s+/)[0] !== head) throw Error('Cleanup refused: remote preservation is unconfirmed');
  if (await git(worktree, signal, 'status', '--porcelain', '--untracked-files=all')) throw Error('Cleanup refused: uncommitted files remain');
  await removePrivateDependencies(worktree, signal);
  if (await git(worktree, signal, 'status', '--porcelain', '--untracked-files=all', '--ignored=matching')) throw Error('Cleanup refused: uncommitted or ignored files remain');
  await writeFile(receipt + '.tmp', JSON.stringify({worktree:expected, branch, taskId, issue, head}), {mode:0o600});
  await rename(receipt + '.tmp', receipt);
  await git(cwd, signal, 'worktree', 'remove', '--force', '--', worktree);
  await rm(dependencyCache(worktree), {recursive:true, force:true});
}

// Delete only ignored, untracked, non-symlink dependency roots belonging to
// lockfile-discovered packages. All other ignored files still block cleanup.
export async function removePrivateDependencies(worktree, signal) {
  for (const pkg of await discoverPackages(worktree)) {
    const path = join(pkg.cwd, 'node_modules');
    let stat;
    try { stat = await lstat(path); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Dependency cleanup refused: not a private directory');
    const relative = path.slice(worktree.length + 1);
    if (await git(worktree, signal, 'ls-files', '--', relative)) throw Error('Dependency cleanup refused: tracked dependencies');
    if (await git(worktree, signal, 'check-ignore', '--', relative) !== relative) throw Error('Dependency cleanup refused: dependencies are not ignored');
    await rm(path, {recursive:true, force:false});
  }
}
