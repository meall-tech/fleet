import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completionDecision as d} from './completion.mjs';
test('extractJson finds arrays and objects in prose', async()=>{
 const {extractJson} = await import('./completion.mjs');
 assert.deepEqual(extractJson('Matches: []'), []);
 assert.deepEqual(extractJson('Here you go:\n```json\n[1,2]\n```'), [1,2]);
 assert.deepEqual(extractJson('Matches: [58] note: see also {"a":1}'), {a:1}, 'last candidate wins');
 assert.equal(extractJson('no json at all'), undefined);
 const draft = extractJson('## Draft\n{"title":"T","body":"B"}');
 assert.deepEqual(draft, {title:'T',body:'B'});
});
test('extractJson handles nested braces and strings', async()=>{
 const {extractJson} = await import('./completion.mjs');
 assert.deepEqual(extractJson('x {"a":{"b":[1,{"c":2}]},"d":"}{ odd"} e'), {a:{b:[1,{c:2}]},d:'}{ odd'});
});
test('fail closed on partial, malformed, failed checks or unsupported blockers',()=>{
 for(const x of ['partial','{}',JSON.stringify({status:'complete',scope:[],checks:[]}),JSON.stringify({status:'blocked'}),JSON.stringify({status:'complete',scope:[{requirement:'UI',done:true}],checks:[{command:'test',passed:false,evidence:'failure'}]})]) assert.equal(d(x).status,'continue');
 assert.equal(d(JSON.stringify({status:'complete',scope:[{requirement:'UI',done:true}],checks:[{command:'test',passed:true,evidence:'10 passed'}]})).status,'complete');
 assert.equal(d(JSON.stringify({status:'blocked',blocker:{evidence:'Denied after retry',needs:'Grant access'}})).status,'blocked');
});
test('prose without any JSON verdict is continue and flagged unparsed',()=>{
 const r = d('# Verification\n\nAll requirements are satisfied.\n\n- Archive view works\n- Tests pass');
 assert.equal(r.status,'continue');
 assert.equal(r.unparsed,true);
 assert.match(r.reason,/Re-request the verdict/);
});
test('accepts JSON embedded in prose, fences, headings and trailing notes',()=>{
 const verdict = JSON.stringify({status:'complete',reason:'ok',scope:[{requirement:'collapse',done:true},{requirement:'archive',done:true}],checks:[{command:'npm test',passed:true,evidence:'32 passed'}]});
 assert.equal(d(verdict).status,'complete');
 assert.equal(d('```json\n'+verdict+'\n```').status,'complete');
 assert.equal(d('## Verified in sources\n\nAll good.\n\n'+verdict+'\n\nNote: browser coverage intentionally excluded.').status,'complete');
 assert.equal(d('Leading prose.\n{"status":"continue","reason":"missing mobile rows","scope":[],"checks":[]}',).status,'continue');
 assert.equal(d('Two verdicts: {"status":"continue","reason":"x","scope":[],"checks":[]} then final: '+verdict).status,'complete','last verdict wins');
});
test('truthy done/passed accepted, empty requirement/command rejected',()=>{
 assert.equal(d(JSON.stringify({status:'complete',scope:[{requirement:'r',done:1}],checks:[{command:'t',passed:1,evidence:'ok'}]})).status,'complete');
 assert.equal(d(JSON.stringify({status:'complete',scope:[{requirement:'  ',done:true}],checks:[{command:'t',passed:true,evidence:'ok'}]})).status,'continue');
 assert.equal(d(JSON.stringify({status:'complete',scope:[{requirement:'r',done:true}],checks:[{command:'t',passed:true,evidence:'ok'}],blocker:{}})).status,'complete');
});
test('setup blockers stop; null verification never completes',()=>{
 assert.equal(d('null').status,'continue');
 assert.equal(d(JSON.stringify({status:'blocked',blocker:{evidence:'npm ci: registry unavailable',needs:'Restore registry access and reinstall in worktree'}})).status,'blocked');
});
