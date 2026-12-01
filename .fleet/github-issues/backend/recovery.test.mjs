import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { git } from './implement.mjs';
import { preserveCommittedWork } from './recovery.mjs';
test('recovery pushes only existing commits, retains dirty files, rejects branch mismatch', async () => {
 const root = await mkdtemp(join(tmpdir(),'recovery-'));
 try {
  const g = (...args) => git(root,undefined,...args);
  await g('init','-b','fleet/issue-1');
  await writeFile(join(root,'file'),'committed'); await g('add','file');
  await g('-c','user.name=Fixture','-c','user.email=f@example.test','commit','-m','base');
  await g('init','--bare',join(root,'remote.git')); await g('remote','add','origin',join(root,'remote.git'));
  await writeFile(join(root,'file'),'dirty');
  assert.match(await preserveCommittedWork(root,'fleet/issue-1'), /not complete/);
  assert.match(await g('diff'), /dirty/);
  await preserveCommittedWork(root,'fleet/issue-1');
  await assert.rejects(preserveCommittedWork(root,'fleet/issue-2'), /branch changed/);
 } finally { await rm(root,{recursive:true,force:true}); }
});
test('recovery rejects a repository that is not the task-owned worktree before pushing', async () => {
 const root = await mkdtemp(join(tmpdir(),'recovery-owner-'));
 try {
  await git(root,undefined,'init','-b','fleet/issue-1');
  await assert.rejects(preserveCommittedWork(root,'fleet/issue-1',undefined,{cwd:root,issue:1,taskId:7}), /ownership mismatch/);
 } finally { await rm(root,{recursive:true,force:true}); }
});
