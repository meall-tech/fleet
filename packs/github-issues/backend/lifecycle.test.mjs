import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../../apps/fleet-backend/package.json', import.meta.url));
const { transformSync } = require('esbuild');
const source = (await readFile(new URL('./index.ts', import.meta.url), 'utf8')).replace(/^import .*?;\n/gm, '').replace('export async function register', 'async function register');
async function fixture(implementing) {
  let pushes = 0;
  const run = { phases: [{ status: 'running' }, {status:'pending'}] };
  const sandbox = { manifest: {components:{jobs:[{id: implementing ? 'github-issue-implement' : 'github-issue-create', phases:[{id:'run'}]}]}}, defineDoc:x=>x, defineTask:x=>x, JobRuns:{}, collectWatchdogNotes:async()=>[], preserveCommittedWork:async()=>{pushes++; return 'RECOVERED';}, structuredClone, SyntaxError };
  vm.createContext(sandbox);
  vm.runInContext(transformSync(source, {loader:'ts',format:'cjs'}).code + '\nglobalThis.register = register;', sandbox);
  const pack = await sandbox.register({durable:{open:async()=>{throw new SyntaxError('invalid fixture');}}});
  const contributions = await pack.session({id:'fixture',cwd:'/fixture'});
  const runtime = {signal:new AbortController().signal, now:()=>1, memo:async key=>({target:{branch:'fleet/issue-1'},worktree:'/fixture/tree'})[key], commit:async fn=>fn({doc:async()=>({items:{1:run}})})};
  const task = {id:1,conversationId:1,input:{input:{}},state:{checkpoint:{}}};
  return {definition:contributions.tasks[0],runtime,task,run,pushes:()=>pushes};
}
test('actual implementation failure lifecycle retains recovery in invalid JSON error', async()=>{
 const f=await fixture(true); await f.definition.phases.run(f.task,f.runtime,{});
 assert.equal(f.run.status,'failed'); assert.match(f.run.error,/invalid JSON.*RECOVERED/s); assert.equal(f.pushes(),1);
});
test('actual abort finalization recovers implementation without claiming success',async()=>{
 const f=await fixture(true); await f.definition.abort(f.task,f.runtime,{});
 assert.equal(f.run.status,'aborted'); assert.match(f.run.error,/RECOVERED/); assert.equal(f.pushes(),1); assert.equal(f.run.result,undefined);
});
test('issue creation abort cannot recover implementation memo data',async()=>{
 const f=await fixture(false); await f.definition.abort(f.task,f.runtime,{}); assert.equal(f.pushes(),0); assert.equal(f.run.status,'aborted');
});
test('actual phase admits proxied coordinator document and reaches preparation', async()=>{
 let admitted = false;
 const owners = new Proxy({'old:7':new Proxy({session:'old',task:7},{})},{});
 assert.throws(()=>structuredClone(owners));
 const run={phases:[{status:'pending'}]};
 const sandbox={manifest:{components:{jobs:[{id:'github-issue-implement',phases:[{id:'prepare'}]}]}},defineDoc:x=>x,defineTask:x=>x,JobRuns:{},structuredClone,SyntaxError,
 admitSlot:(state,terminal,key,owner)=>{assert.deepEqual(Array.from(terminal),['old:7']);state[key]=owner;admitted=true;},
 collectWatchdogNotes:async()=>[],
 chooseTarget:async()=>{throw Error('PREPARATION_REACHED');}};
 vm.createContext(sandbox);
 vm.runInContext(transformSync(source,{loader:'ts',format:'cjs'}).code+'\nglobalThis.register=register;',sandbox);
 const coordinator={commit:async fn=>fn({doc:async()=>({owners})})};
 const pack=await sandbox.register({dataDir:'/fixture',durable:{open:async()=>coordinator},sessions:{resolve:async()=>({harness:{getTask:async()=>({state:{status:'terminal'}})}})}});
 const c=await pack.session({id:'current',cwd:'/fixture'});
 const runtime={signal:new AbortController().signal,now:()=>1,memo:async()=>undefined,agent:async()=>({cwd:'/fixture'}),commit:async fn=>fn({doc:async()=>({items:{1:run}})})};
 await c.tasks[0].phases.run({id:1,conversationId:1,input:{input:{issue:35,repository:'meall-tech/fleet'}},state:{checkpoint:{}}},runtime,{});
 assert.equal(admitted,true);assert.match(run.error,/PREPARATION_REACHED/);
});
for (const failSetup of [false,true]) test(`preparation ${failSetup?'failure skips worker':'success precedes worker launch'}`,async()=>{
 const run={phases:[{status:'pending'},{status:'pending'},{status:'pending'}]};let workers=0;
 const sandbox={manifest:{components:{jobs:[{id:'github-issue-implement',phases:[{id:'prepare'},{id:'implement'},{id:'report'}]}]}},defineDoc:x=>x,defineTask:x=>x,JobRuns:{}, collectWatchdogNotes:async()=>[], SyntaxError,
 admitSlot:()=>{},git:async()=> '/fixture/tree',resourceLock:async()=>'',lockedRunner:()=>{},promisify:()=>{},execFile:()=>{},
 setupDependencies:async()=>{assert.equal(run.phase,'prepare');assert.equal(run.phases[1].status,'pending');if(failSetup)throw Error('INSTALL_FAILED');return 2;},
 lockInstructions:()=>'',syncPrompt:()=>'',startSubagent:async()=>{workers++;assert.equal(run.phases[0].status,'done');assert.match(run.phases[0].summary,/Preparation succeeded/);throw Error('WORKER_LAUNCH_REACHED');}};
 vm.createContext(sandbox);vm.runInContext(transformSync(source,{loader:'ts',format:'cjs'}).code+'\nglobalThis.register=register;',sandbox);
 const pack=await sandbox.register({durable:{open:async()=>({commit:async fn=>fn({doc:async()=>({owners:{}})})})}});const c=await pack.session({id:'s'});
 const saved={cwd:'/fixture',target:{branch:'fleet/issue-35'},worktree:'/fixture/tree','early-pr':{number:45}};
 const runtime={signal:new AbortController().signal,now:()=>1,memo:async(k,...args)=>args.length===2?(saved[k]=args[0]):saved[k],commit:async fn=>fn({doc:async()=>({items:{1:run}})})};
 await c.tasks[0].phases.run({id:1,conversationId:1,input:{input:{issue:35,repository:'meall-tech/fleet'}},state:{checkpoint:{isolatedSetup:true}}},runtime,{});
 assert.equal(workers,failSetup?0:1);assert.equal(run.phases[0].status,failSetup?'failed':'done');assert.equal(run.phases[1].status,failSetup?'skipped':'failed');
});
test('new runs opt into evidence workflow without changing legacy checkpoints',async()=>{
 const f=await fixture(true);
 assert.equal(f.definition.initial().evidenceWorkflow,true);
 assert.equal(f.task.state.checkpoint.evidenceWorkflow,undefined);
 assert.match(source,/evidenceHistory\.push\(review\)/);
 assert.match(source,/Prior durable evidence/);
 assert.match(source,/Write regression tests at the END/);
 assert.match(source,/reuse passing evidence unless relevant changes or scope\/environment invalidate it/);
});
