import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { git, prepareWorktree } from './implement.mjs';
import { cleanupPreservedWorktree } from './cleanup.mjs';

test('cleanup preserves ignored files even when tracked HEAD is pushed', async () => {
  const area = await mkdtemp(join(tmpdir(), 'cleanup-test-'));
  try {
    const root = join(area, 'checkout');
    await mkdir(root);
    const g = (...args) => git(root, undefined, ...args);
    await g('init', '-b', 'main');
    await writeFile(join(root, '.gitignore'), 'private.txt\n');
    await g('add', '.gitignore');
    await g('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','base');
    await g('init','--bare',join(area,'remote.git'));
    await g('remote','add','origin',join(area,'remote.git'));
    await g('push','origin','main');
    const branch = 'fleet/issue-5';
    const worktree = await prepareWorktree(root, undefined, {number:5,branch,base:'main',pr:null}, 1);
    await git(worktree, undefined, 'push', 'origin', branch);
    await writeFile(join(worktree, 'private.txt'), 'must survive');
    await assert.rejects(cleanupPreservedWorktree(root, worktree, branch, undefined, 1, 5), /ignored files remain/);
    await rm(join(worktree, 'private.txt'));
    await cleanupPreservedWorktree(root, worktree, branch, undefined, 1, 5);
    // Crash/replay after removal must reconcile preservation, not fail on realpath.
    await cleanupPreservedWorktree(root, worktree, branch, undefined, 1, 5);
  } finally { await rm(area, {recursive:true, force:true}); }
});

test('dependency deletion requires an ignored untracked real directory', async () => {
  const { removePrivateDependencies } = await import('./cleanup.mjs');
  const { symlink, lstat } = await import('node:fs/promises');
  for (const mode of ['ignored','tracked','symlink','nonignored']) {
    const root = await mkdtemp(join(tmpdir(), 'dependency-cleanup-'));
    try {
      await git(root, undefined, 'init');
      await writeFile(join(root,'package.json'), '{}');
      await writeFile(join(root,'package-lock.json'), '{}');
      if (mode !== 'nonignored') await writeFile(join(root,'.gitignore'), 'node_modules/\n');
      const dep = join(root,'node_modules');
      if (mode === 'symlink') await symlink(root, dep);
      else { await mkdir(dep); await writeFile(join(dep,'keep'), 'fixture'); }
      if (mode === 'tracked') await git(root,undefined,'add','-f','node_modules/keep');
      if (mode === 'ignored') {
        await removePrivateDependencies(root);
        await assert.rejects(lstat(dep), {code:'ENOENT'});
      } else {
        await assert.rejects(removePrivateDependencies(root));
        assert.ok(await lstat(dep));
      }
    } finally { await rm(root,{recursive:true,force:true}); }
  }
});
