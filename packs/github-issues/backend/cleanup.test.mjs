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
    const output = 'apps/fleet-web/apps/fleet-web-fe/dist';
    await mkdir(join(root, output), {recursive:true});
    await writeFile(join(root, output, 'index.html'), 'committed');
    await g('add', '.');
    await g('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','base');
    await g('init','--bare',join(area,'remote.git'));
    await g('remote','add','origin',join(area,'remote.git'));
    await g('push','origin','main');
    const branch = 'fleet/issue-5';
    const worktree = await prepareWorktree(root, undefined, {number:5,branch,base:'main',pr:null}, 1);
    await git(worktree, undefined, 'push', 'origin', branch);
    await writeFile(join(worktree, output, 'index.html'), 'rebuilt');
    await writeFile(join(worktree, output, 'new.js'), 'generated');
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
test('generated ignored logs, pack archives and browser results are removed, unknown files retained',async()=>{
 const {removeGeneratedArtifacts}=await import('./cleanup.mjs');
 const {lstat,readFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'generated-cleanup-'));
 try {
 await git(root,undefined,'init');
 await writeFile(join(root,'.gitignore'),'*.zip\n*.log\ntest-results/\nprivate.txt\n');
 await mkdir(join(root,'test-results'));
 for(const name of ['pack.zip','run.log','test-results/screen.png','private.txt','source.txt']) await writeFile(join(root,name),'keep');
 await removeGeneratedArtifacts(root);
 for(const name of ['pack.zip','run.log','test-results']) await assert.rejects(lstat(join(root,name)),{code:'ENOENT'});
 for(const name of ['private.txt','source.txt']) assert.ok(await lstat(join(root,name)));
 } finally {await rm(root,{recursive:true,force:true});}
});

test('owned build outputs are reset before final validation, source and unknown files survive', async()=>{
 const {removeKnownBuildOutputs}=await import('./cleanup.mjs');
 const {readFile,lstat,symlink}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'build-cleanup-'));
 try {
  await git(root,undefined,'init');
  const dist=join(root,'apps/fleet-web/apps/fleet-web-fe/dist');
  await mkdir(join(dist,'assets'),{recursive:true});
  await writeFile(join(dist,'index.html'),'committed');
  await writeFile(join(root,'source.ts'),'original');
  await git(root,undefined,'add','.');
  await git(root,undefined,'-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','base');
  await writeFile(join(dist,'index.html'),'rebuilt');
  await writeFile(join(dist,'assets/new.js'),'generated');
  await writeFile(join(root,'source.ts'),'uncommitted source');
  await writeFile(join(root,'unknown.txt'),'keep');
  await removeKnownBuildOutputs(root);
  assert.equal(await readFile(join(dist,'index.html'),'utf8'),'committed');
  await assert.rejects(lstat(join(dist,'assets/new.js')),{code:'ENOENT'});
  assert.equal(await readFile(join(root,'source.ts'),'utf8'),'uncommitted source');
  assert.equal(await readFile(join(root,'unknown.txt'),'utf8'),'keep');
  await symlink(join(root,'source.ts'),join(dist,'unsafe'));
  await assert.rejects(removeKnownBuildOutputs(root),/symlink/);
  assert.equal(await readFile(join(root,'source.ts'),'utf8'),'uncommitted source');
 } finally {await rm(root,{recursive:true,force:true});}
});

test('entirely ignored build outputs are removed, unknown untracked sources survive', async()=>{
 const {removeKnownBuildOutputs}=await import('./cleanup.mjs');
 const {lstat,readFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'build-cleanup-'));
 try {
  await git(root,undefined,'init');
  await writeFile(join(root,'.gitignore'),'/apps/fleet-web/apps/fleet-web-fe/dist/\n');
  await writeFile(join(root,'source.ts'),'original');
  await git(root,undefined,'add','.gitignore','source.ts');
  await git(root,undefined,'-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','base');
  const dist=join(root,'apps/fleet-web/apps/fleet-web-fe/dist');
  await mkdir(join(dist,'assets'),{recursive:true});
  await writeFile(join(dist,'index.html'),'generated');
  await writeFile(join(dist,'assets/app.js'),'generated');
  await writeFile(join(root,'unknown.txt'),'keep');
  await removeKnownBuildOutputs(root);
  await assert.rejects(lstat(dist),{code:'ENOENT'});
  assert.equal(await readFile(join(root,'unknown.txt'),'utf8'),'keep');
  // A non-ignored untracked path is never authorized.
  await mkdir(join(root,'other/dist'),{recursive:true});
  await writeFile(join(root,'other/dist/index.html'),'generated');
  await removeKnownBuildOutputs(root);
  assert.ok(await lstat(join(root,'other/dist/index.html')));
 } finally {await rm(root,{recursive:true,force:true});}
});

test('pack-owned progress notes are removed before the ignored check', async()=>{
 const {cleanupPreservedWorktree,removeProgressNotes}=await import('./cleanup.mjs');
 const {lstat,symlink,readFile}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'progress-note-'));
 try {
  await git(root,undefined,'init');
  await writeFile(join(root,'.gitignore'),'.impl-progress.md\n');
  await writeFile(join(root,'source.ts'),'original');
  await git(root,undefined,'add','.gitignore','source.ts');
  await git(root,undefined,'-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','base');
  await mkdir(join(root,'apps/fleet-web/apps/fleet-web-fe'),{recursive:true});
  await writeFile(join(root,'.impl-progress.md'),'note');
  await writeFile(join(root,'apps/fleet-web/apps/fleet-web-fe/.impl-progress.md'),'note');
  await writeFile(join(root,'other.md'),'keep');
  await removeProgressNotes(root);
  await assert.rejects(lstat(join(root,'.impl-progress.md')),{code:'ENOENT'});
  await assert.rejects(lstat(join(root,'apps/fleet-web/apps/fleet-web-fe/.impl-progress.md')),{code:'ENOENT'});
  assert.equal(await readFile(join(root,'other.md'),'utf8'),'keep');
  // Tracked progress-note names are never deleted.
  await mkdir(join(root,'tracked'),{recursive:true});
  await writeFile(join(root,'tracked/.impl-progress.md'),'x');
  await git(root,undefined,'add','-f','tracked/.impl-progress.md');
  await git(root,undefined,'-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','tracked');
  await removeProgressNotes(root);
  assert.equal(await readFile(join(root,'tracked/.impl-progress.md'),'utf8'),'x');
 } finally {await rm(root,{recursive:true,force:true});}
});

test('declared leftover files are removed by cleanup, undeclared leftovers still refuse', async () => {
  const { removeDeclaredKeepFiles } = await import('./cleanup.mjs');
  const { lstat, symlink, readFile } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(), 'keep-declaration-'));
  try {
    await git(root, undefined, 'init');
    await writeFile(join(root, '.gitignore'), 'dist/\n*.log\n');
    await writeFile(join(root, 'source.ts'), 'original');
    await writeFile(join(root, 'tracked.txt'), 'tracked');
    await git(root, undefined, 'add', '.gitignore', 'source.ts', 'tracked.txt');
    await git(root, undefined, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'base');
    // Declared: an untracked build directory and an ignored log; a never-created path is skipped.
    await mkdir(join(root, 'dist'));
    await writeFile(join(root, 'dist', 'bundle.js'), 'generated');
    await writeFile(join(root, 'debug.log'), 'log');
    await writeFile(join(root, '.impl-keep.json'), JSON.stringify({paths: ['dist', 'debug.log', 'missing-scratch.txt']}));
    await removeDeclaredKeepFiles(root);
    for (const name of ['dist', 'dist/bundle.js', 'debug.log', '.impl-keep.json', 'missing-scratch.txt']) {
      try { await assert.rejects(lstat(join(root, name)), {code:'ENOENT'}); } catch (e) { if (name === 'missing-scratch.txt') continue; throw e; }
    }
    assert.equal(await readFile(join(root, 'source.ts'), 'utf8'), 'original');
    // Symlinks and tracked files are never deleted, even when declared.
    await mkdir(join(root, 'sub'));
    await writeFile(join(root, 'sub/inner.txt'), 'x');
    await symlink(join(root, 'tracked.txt'), join(root, 'sub/link.txt'));
    await writeFile(join(root, '.impl-keep.json'), JSON.stringify(['sub/link.txt']));
    await assert.rejects(removeDeclaredKeepFiles(root), /symlink/);
    assert.equal(await readFile(join(root, 'tracked.txt'), 'utf8'), 'tracked');
    await rm(join(root, 'sub/link.txt'));
    await writeFile(join(root, '.impl-keep.json'), JSON.stringify(['tracked.txt']));
    await assert.rejects(removeDeclaredKeepFiles(root), /tracked file: tracked\.txt/);
    assert.equal(await readFile(join(root, 'tracked.txt'), 'utf8'), 'tracked');
    // Unsafe path entries are refused.
    await rm(join(root, '.impl-keep.json'));
    await writeFile(join(root, '.impl-keep.json'), JSON.stringify(['../outside']));
    await assert.rejects(removeDeclaredKeepFiles(root), /unsafe path/);
    await writeFile(join(root, '.impl-keep.json'), 'not json');
    await assert.rejects(removeDeclaredKeepFiles(root), /invalid .*impl-keep\.json/);
  } finally { await rm(root, {recursive:true, force:true}); }
});

test('full cleanup succeeds when only declared files remain, refuses undeclared leftovers', async () => {
  const area = await mkdtemp(join(tmpdir(), 'cleanup-keep-test-'));
  try {
    const root = join(area, 'checkout');
    await mkdir(root);
    const g = (...args) => git(root, undefined, ...args);
    await g('init', '-b', 'main');
    await writeFile(join(root, '.gitignore'), 'scratch/\n.impl-keep.json\n');
    await g('add', '.');
    await g('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'base');
    await g('init', '--bare', join(area, 'remote.git'));
    await g('remote', 'add', 'origin', join(area, 'remote.git'));
    await g('push', 'origin', 'main');
    const branch = 'fleet/issue-6';
    const worktree = await prepareWorktree(root, undefined, {number:6, branch, base:'main', pr:null}, 2);
    await git(worktree, undefined, 'push', 'origin', branch);
    // The declaration file is gitignored, like .impl-progress.md: a fresh worktree must not list it as a change.
    await git(worktree, undefined, 'check-ignore', '.impl-keep.json');
    // Undeclared leftover must still refuse, listing the path.
    await mkdir(join(worktree, 'undeclared'));
    await writeFile(join(worktree, 'undeclared', 'leftover.bin'), 'x');
    await assert.rejects(cleanupPreservedWorktree(root, worktree, branch, undefined, 2, 6), /uncommitted files remain.*undeclared/s);
    // Declaring it makes cleanup pass.
    await writeFile(join(worktree, '.impl-keep.json'), JSON.stringify(['undeclared']));
    await cleanupPreservedWorktree(root, worktree, branch, undefined, 2, 6);
    // Replay after removal reconciles preservation, not failure.
    await cleanupPreservedWorktree(root, worktree, branch, undefined, 2, 6);
  } finally { await rm(area, {recursive:true, force:true}); }
});

test('the implementation worker prompt instructs worktree cleanup and .impl-keep.json', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./index.ts', import.meta.url), 'utf8');
  for (const snippet of [
    'delete any temporary or untracked files you created that are not meant to be committed',
    '.impl-keep.json',
  ]) assert.ok(source.includes(snippet), `worker prompt missing: ${snippet}`);
  assert.match(source, /never commit \.impl-keep\.json/i);
});
