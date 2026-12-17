import { realpath, rm, readFile, writeFile, rename, lstat }  from 'node:fs/promises';
import { dirname, basename, join } from 'node:path';
import { discoverPackages, dependencyCache } from './setup.mjs';
import { PROGRESS_NOTE } from './recovery.mjs';
import { git } from './implement.mjs';

// Pack-owned, worktree-local declaration of files the worker deliberately left
// behind. It is written by workers, never committed, and removed by cleanup
// together with everything it declares.
export const KEEP_DECLARATION = '.impl-keep.json';

// Remove files or whole safe directories the worker declared in KEEP_DECLARATION
// at the worktree root. Every declared path must be inside the worktree, contain
// no symlinks, and be untracked; otherwise cleanup refuses with a clear error so
// genuinely unexpected leftovers still block it.
export async function removeDeclaredKeepFiles(worktree, signal) {
  let text;
  try { text = await readFile(join(worktree, KEEP_DECLARATION), 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return; }
  let declared;
  try {
    const parsed = JSON.parse(text);
    declared = Array.isArray(parsed) ? parsed : parsed?.paths;
    if (!Array.isArray(declared)) throw Error('not an array of paths');
  } catch (error) { throw Error(`Keep declaration cleanup refused: invalid ${KEEP_DECLARATION}: ${error.message}`); }
  const { rmdir } = await import('node:fs/promises');
  const removed = [];
  const parents = new Set();
  for (const entry of declared) {
    if (typeof entry !== 'string' || !entry.trim()) throw Error('Keep declaration cleanup refused: invalid path entry');
    const relative = entry.trim().replace(/\/+$/, '');
    if (relative === KEEP_DECLARATION || relative === PROGRESS_NOTE) continue;
    const parts = relative.split('/');
    if (parts.some(p => !p || p === '.' || p === '..')) throw Error(`Keep declaration cleanup refused: unsafe path: ${relative}`);
    if (await git(worktree, signal, 'ls-files', '--', relative)) throw Error(`Keep declaration cleanup refused: tracked file: ${relative}`);
    let exists = false;
    for (let i = 1; i <= parts.length; i++) {
      let stat;
      try { stat = await lstat(join(worktree, ...parts.slice(0, i))); }
      catch (error) { if (error.code === 'ENOENT') break; throw error; }
      exists = i === parts.length;
      if (stat.isSymbolicLink()) throw Error(`Keep declaration cleanup refused: symlink: ${relative}`);
      if (i === parts.length && !stat.isFile() && !stat.isDirectory()) throw Error(`Keep declaration cleanup refused: not a regular file or directory: ${relative}`);
      if (i < parts.length && !stat.isDirectory()) throw Error(`Keep declaration cleanup refused: not a directory: ${relative}`);
    }
    if (!exists) continue; // declared but never created
    await rm(join(worktree, relative), {recursive:true, force:false});
    removed.push(relative);
    for (let i = 1; i < parts.length; i++) parents.add(join(worktree, ...parts.slice(0, i)));
  }
  for (const path of [...parents].sort((a,b)=>b.length-a.length)) {
    try { await rmdir(path); } catch (e) { if (!['ENOTEMPTY','EEXIST','ENOENT'].includes(e.code)) throw e; }
  }
  await rm(join(worktree, KEEP_DECLARATION), {force:false});
  return removed;
}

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
  await removeKnownBuildOutputs(worktree, signal);
  // Declared leftover files are disposable: remove them before both status
  // checks. Anything still uncommitted afterwards is undeclared and must block
  // cleanup with a clear listing.
  const declared = await removeDeclaredKeepFiles(worktree, signal);
  const dirty = await git(worktree, signal, 'status', '--porcelain', '--untracked-files=all');
  if (dirty) throw Error(`Cleanup refused: uncommitted files remain (undeclared${declared?.length ? `, declared and removed: ${declared.join(', ')}` : ''}): ${dirty.trim()}`);
  await removePrivateDependencies(worktree, signal);
  await removeGeneratedArtifacts(worktree, signal);
  await removeProgressNotes(worktree, signal);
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

// Only ignored, untracked generated files are disposable. Unknown ignored data
// still blocks cleanup; never follow symlinks or delete tracked files.
export async function removeGeneratedArtifacts(worktree, signal) {
  const files = await git(worktree, signal, 'ls-files', '--others', '--ignored', '--exclude-standard', '-z');
  const parents = new Set();
  for (const relative of files.split('\0').filter(Boolean)) {
    if (!/\.(?:log|zip)$/.test(relative) && !relative.split('/').includes('test-results')) continue;
    const parts = relative.split('/');
    if (parts.some(p => !p || p === '.' || p === '..')) throw Error('Invalid generated artifact path');
    for (let i = 1; i <= parts.length; i++) {
      const stat = await lstat(join(worktree, ...parts.slice(0, i)));
      if (stat.isSymbolicLink()) throw Error('Artifact cleanup refused: symlink');
      if (i === parts.length && !stat.isFile()) throw Error('Artifact cleanup refused: not a regular file');
    }
    if (await git(worktree, signal, 'ls-files', '--', relative)) throw Error('Artifact cleanup refused: tracked file');
    await rm(join(worktree, relative));
    for (let i=1;i<parts.length;i++) parents.add(join(worktree,...parts.slice(0,i)));
  }
  const { rmdir } = await import('node:fs/promises');
  for (const path of [...parents].sort((a,b)=>b.length-a.length)) {
    try { await rmdir(path); } catch (e) { if (!['ENOTEMPTY','EEXIST','ENOENT'].includes(e.code)) throw e; }
  }
}

// The worktree-local progress checkpoint is pack-owned by design: workers are
// instructed to write it, it is gitignored, and it is never committed. Ignore
// it wherever it appears inside the owned worktree; never follow symlinks.
export async function removeProgressNotes(worktree, signal) {
  const files = await git(worktree, signal, 'ls-files', '--others', '--ignored', '--exclude-standard', '-z');
  for (const relative of files.split('\0').filter(Boolean)) {
    if (relative.split('/').some(p => !p || p === '.' || p === '..')) continue;
    if (basename(relative) !== PROGRESS_NOTE) continue;
    if (await git(worktree, signal, 'ls-files', '--', relative)) throw Error(`Progress note cleanup refused: tracked file: ${relative}`);
    const stat = await lstat(join(worktree, relative));
    if (stat.isSymbolicLink()) throw Error(`Progress note cleanup refused: symlink: ${relative}`);
    if (!stat.isFile()) throw Error(`Progress note cleanup refused: not a regular file: ${relative}`);
    await rm(join(worktree, relative));
  }
}

// Explicit repository-owned build output, not arbitrary dist directories.
// Refuse symlinks before restoring/removing anything inside the owned worktree.
export async function removeKnownBuildOutputs(worktree, signal) {
  const relative = 'apps/fleet-web/apps/fleet-web-fe/dist';
  const parts = relative.split('/');
  for (let i = 1; i <= parts.length; i++) {
    try {
      const stat = await lstat(join(worktree, ...parts.slice(0, i)));
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('Build cleanup refused: unsafe output directory');
    } catch (error) { if (error.code === 'ENOENT') break; throw error; }
  }
  const tracked = await git(worktree, signal, 'ls-files', '--', relative);
  if (!tracked) {
    // The output directory may be entirely ignored/untracked (repo moved dist to
    // .gitignore). It is still repo-owned generated output: authorize deletion
    // only when the repository itself ignores that exact path.
    try { if (await git(worktree, signal, 'check-ignore', '--', `${relative}/`) !== `${relative}/`) return; }
    catch { return; } // check-ignore exits 1 when the path is not ignored.
  }
  const { readdir } = await import('node:fs/promises');
  async function check(path) {
    for (const entry of await readdir(path, {withFileTypes:true})) {
      if (entry.isSymbolicLink()) throw Error('Build cleanup refused: symlink');
      if (entry.isDirectory()) await check(join(path, entry.name));
      else if (!entry.isFile()) throw Error('Build cleanup refused: special file');
    }
  }
  try { await check(join(worktree, relative)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await rm(join(worktree, relative), {recursive:true, force:true});
  if (tracked) await git(worktree, signal, 'restore', '--source=HEAD', '--worktree', '--', relative);
}
