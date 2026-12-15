import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syncPrompt} from './sync.mjs';
test('initial and continuation workers synchronize first and resolve conflicts safely',()=>{
 for(const key of ['implementation','implementation-followup-0','implementation-followup-7']) {
 const p=syncPrompt(key,true);assert.match(p,/^FIRST/);assert.match(p,/git fetch origin main/);assert.match(p,/git merge --no-edit origin\/main/);assert.match(p,/Resolve every merge conflict/);assert.match(p,/never claim completion/);assert.match(p,/never merge a PR/);
 }
});
test('verification checks ancestry without mutating; admitted runs keep prompts',()=>{
 assert.match(syncPrompt('completion-review-0',true),/merge-base --is-ancestor/);
 assert.match(syncPrompt('completion-review-0',true),/MERGE_HEAD/);
 for(const key of ['implementation','implementation-followup-0','completion-review-0']) assert.equal(syncPrompt(key,undefined),'');
 assert.equal(syncPrompt('investigation',true),'');
});
