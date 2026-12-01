import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disposableProcesses } from './disposable-processes.mjs';
test('cleanup waits for child termination and removes isolated home', async()=>{
 const root=mkdtempSync(join(tmpdir(),'fleet-fixture-test-'));
 const fixture=disposableProcesses(root);
 const child=fixture.run(['--eval','setInterval(()=>{},1000)'],{},process.cwd());
 await fixture.close();
 assert.ok(child.exitCode!==null || child.signalCode!==null);
 assert.equal(existsSync(root),false);
 fixture.cleanup();
});
test('spawn failure is observed and cleanup remains safe',async()=>{
 const root=mkdtempSync(join(tmpdir(),'fleet-fixture-test-'));
 const fixture=disposableProcesses(root);
 const child=fixture.run([],{},join(root,'missing'));
 await new Promise(resolve=>child.once('error',resolve));
 assert.match(child.log(),/ENOENT/);
 await fixture.close();
 assert.equal(existsSync(root),false);
});
