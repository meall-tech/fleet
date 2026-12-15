import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedRunner, lockInstructions } from './resource-lock.mjs';
test('operations use one exclusive kernel lock and preserve cancellation', async () => {
 const signal = new AbortController().signal;
 await lockedRunner(async (cmd,args,opts) => {
  assert.equal(cmd,'flock'); assert.deepEqual(args,['--exclusive','--timeout','1800','/lock','npm','ci']); assert.equal(opts.signal,signal);
 },'/lock')('npm',['ci'],{signal});
 assert.match(lockInstructions('/lock'),/Commands mutating a shared checkout/);
});
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resourceLock } from './resource-lock.mjs';
test('real concurrent processes serialize and release on failure', async () => {
 const dir=await mkdtemp(join(tmpdir(),'fleet-lock-test-'));
 try {
  const path=await resourceLock(dir), run=lockedRunner(promisify(execFile),path), out=join(dir,'events');
  const code=`const f=require('fs');f.appendFileSync(process.argv[1],'start\\n');setTimeout(()=>{f.appendFileSync(process.argv[1],'end\\n')},100)`;
  await Promise.all([run(process.execPath,['-e',code,out],{}),run(process.execPath,['-e',code,out],{})]);
  assert.equal(await readFile(out,'utf8'),'start\nend\nstart\nend\n');
  await assert.rejects(run(process.execPath,['-e','process.exit(1)'],{}));
  await run(process.execPath,['-e',''],{});
 } finally {await rm(dir,{recursive:true,force:true});}
});

test('isolated workspaces have independent locks while shared paths agree', async () => {
 const dir=await mkdtemp(join(tmpdir(),'fleet-scoped-lock-'));
 try {
  assert.notEqual(await resourceLock(dir,'/tmp/a'),await resourceLock(dir,'/tmp/b'));
  assert.equal(await resourceLock(dir,'/tmp/a'),await resourceLock(dir,'/tmp/a/.'));
 } finally {await rm(dir,{recursive:true,force:true});}
});
test('different workspace locks overlap real processes', async () => {
 const dir=await mkdtemp(join(tmpdir(),'fleet-overlap-'));
 try {
  const exec=promisify(execFile);
  const code=`const fs=require('fs');fs.writeFileSync(process.argv[1],'ready');const start=Date.now();const t=setInterval(()=>{if(fs.existsSync(process.argv[2])){clearInterval(t)}else if(Date.now()-start>3000){clearInterval(t);process.exit(1)}},10)`;
  await Promise.all(['a','b'].map(async (name)=>lockedRunner(exec,await resourceLock(dir,join(dir,name)))(process.execPath,['-e',code,join(dir,name),join(dir,name==='a'?'b':'a')],{})));
 } finally {await rm(dir,{recursive:true,force:true});}
});
