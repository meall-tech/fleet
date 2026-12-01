import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchingPulls, prepareWorktree, git, linkIssue } from './implement.mjs';

test('matches issue references and stable branch without matching longer issue numbers', () => {
  const prs = [{title:'Fix #54'}, {body:'Refs acme/fleet#5'}, {body:'https://github.com/acme/fleet/issues/5'}, {head:{ref:'fleet/issue-5'}}, {body:'Refs other/fleet#5'}];
  assert.deepEqual(matchingPulls(prs,'acme/fleet',5,'fleet/issue-5'),prs.slice(1,4));
});

test('isolates new branches, reuses a replayed worktree, and starts existing PR branches at remote head', async () => {
  const area = await mkdtemp(join(tmpdir(),'fleet-implement-'));
  try {
    const root = join(area,'checkout');
    await mkdir(root);
    const g = (...args) => git(root,undefined,...args);
    await g('init','-b','main');
    await g('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','--allow-empty','-m','base');
    await g('init','--bare',join(area,'remote.git'));
    await g('remote','add','origin',join(area,'remote.git'));
    await g('push','origin','main','main:refs/heads/existing');
    const target = {number:5,branch:'fleet/issue-5',base:'main',pr:null};
    const path = await prepareWorktree(root,undefined,target,1);
    assert.equal(await prepareWorktree(root,undefined,target,1),path);
    assert.equal(await git(path,undefined,'branch','--show-current'),target.branch);
    const existing = await prepareWorktree(root,undefined,{...target,branch:'existing',pr:'fixture'},2);
    assert.equal(await git(existing,undefined,'branch','--show-current'),'existing');
    assert.equal(await g('branch','--show-current'),'main');
  } finally { await rm(area,{recursive:true,force:true}); }
});

test('rejects cross-task worktree reuse and preserves its branch', async () => {
  const area = await mkdtemp(join(tmpdir(),'fleet-implement-recover-'));
  try {
    const root = join(area,'checkout');
    await mkdir(root);
    const g = (...args) => git(root,undefined,...args);
    await g('init','-b','main');
    await g('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','--allow-empty','-m','base');
    await g('init','--bare',join(area,'remote.git'));
    await g('remote','add','origin',join(area,'remote.git'));
    await g('push','-u','origin','main');
    await g('branch','fleet/issue-40');
    await g('push','origin','fleet/issue-40');
    const target = {number:40,branch:'fleet/issue-40',base:'main',pr:'https://github.test/pr/1'};
    const prior = await prepareWorktree(root,undefined,target,24);
    await assert.rejects(prepareWorktree(root,undefined,target,49), /owned by another task/);
    assert.equal(await git(prior,undefined,'branch','--show-current'),target.branch);
    assert.equal(await prepareWorktree(root,undefined,target,24), prior);
  } finally { await rm(area,{recursive:true,force:true}); }
});

test('adds a closing reference without replacing an existing PR description', () => {
  assert.equal(linkIssue('## Notes',6,'acme/fleet',true),'Closes #6\n\n## Notes');
  assert.equal(linkIssue('Fixes acme/fleet#6\n\nNotes',6,'acme/fleet',true),'Fixes acme/fleet#6\n\nNotes');
  assert.equal(linkIssue('Refs #6',6,'acme/fleet',true),'Closes #6\n\nRefs #6');
  assert.equal(linkIssue('',6,'acme/fleet',false),'Refs #6');
});
