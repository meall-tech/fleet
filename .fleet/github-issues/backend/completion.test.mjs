import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completionDecision as d} from './completion.mjs';
test('fail closed on partial, malformed, failed checks or unsupported blockers',()=>{
 for(const x of ['partial','{}',JSON.stringify({status:'complete',scope:[],checks:[]}),JSON.stringify({status:'blocked'}),JSON.stringify({status:'complete',scope:[{requirement:'UI',done:true}],checks:[{command:'test',passed:false,evidence:'failure'}]})]) assert.equal(d(x).status,'continue');
 assert.equal(d(JSON.stringify({status:'complete',scope:[{requirement:'UI',done:true}],checks:[{command:'test',passed:true,evidence:'10 passed'}]})).status,'complete');
 assert.equal(d(JSON.stringify({status:'blocked',blocker:{evidence:'Denied after retry',needs:'Grant access'}})).status,'blocked');
});
test('setup blockers stop; null verification never completes',()=>{
 assert.equal(d('null').status,'continue');
 assert.equal(d(JSON.stringify({status:'blocked',blocker:{evidence:'npm ci: registry unavailable',needs:'Restore registry access and reinstall in worktree'}})).status,'blocked');
});
