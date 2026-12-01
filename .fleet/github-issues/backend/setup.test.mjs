import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {discoverPackages,setupDependencies,dependencyCache,installPackage} from './setup.mjs';
async function fixture(fn) { const root=await mkdtemp(join(tmpdir(),'issue-setup-')); try {await fn(root);} finally {await rm(root,{recursive:true,force:true});} }
async function pkg(root,dir,manifest={},lock='package-lock.json') {const p=join(root,dir);await mkdir(p,{recursive:true});await writeFile(join(p,'package.json'),JSON.stringify(manifest));await writeFile(join(p,lock),'{}');return p;}
test('nested manifests install privately and concurrent worktrees do not share caches',()=>Promise.all([1,2].map(()=>fixture(async root=>{const p=await pkg(root,'apps/backend');assert.equal((await discoverPackages(root))[0].cwd,p);await setupDependencies(root,undefined,async(cmd,args,opts)=>{assert.equal(cmd,'npm');assert.equal(opts.cwd,p);assert.deepEqual(args.slice(0,3),['ci','--cache',dependencyCache(root)]);assert(args.includes('--maxsockets=4'));});}))));
test('workspace root owns installation, not nested packages',()=>fixture(async root=>{await pkg(root,'.',{workspaces:['apps/*']});await pkg(root,'apps/a');assert.equal((await discoverPackages(root)).length,1);}));
test('unsupported managers and failed installs give actionable errors',()=>fixture(async root=>{await pkg(root,'app',{},'pnpm-lock.yaml');await assert.rejects(setupDependencies(root),/documented frozen install/);}));
test('install failures are not swallowed',()=>fixture(async root=>{await pkg(root,'app');await assert.rejects(setupDependencies(root,undefined,async()=>{throw Error('registry unavailable');}),/registry unavailable/);}));
test('shared node_modules is rejected before install',()=>fixture(async root=>{const p=await pkg(root,'app');await symlink(root,join(p,'node_modules'));await assert.rejects(setupDependencies(root),/Shared node_modules/);}));

test('transient install failures retry at most twice; persistent failures stop',async()=>{
 let calls=0; await installPackage('/fixture','/fixture/app',undefined,async()=>{if(++calls===1) throw Error('ETXTBSY');}); assert.equal(calls,2);
 calls=0; await assert.rejects(installPackage('/fixture','/fixture/app',undefined,async()=>{calls++;throw Error('ETIMEDOUT');}),/attempt 2\/2/);assert.equal(calls,2);
 calls=0; await assert.rejects(installPackage('/fixture','/fixture/app',undefined,async()=>{calls++;throw Error('lock mismatch');}),/lock mismatch/); assert.equal(calls,1);
});
