import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewThenVerify } from './review-flow.mjs';
const report = status => JSON.stringify({status,reason:'findings',scope:[{requirement:'scope',done:status==='complete'}],checks:[{command:'inspect',passed:true,evidence:'actual code'}],blocker:status==='blocked'?{evidence:'unavailable',needs:'input'}:null});
for (const status of ['continue','blocked']) test(`review ${status} prevents premature test execution`,async()=>{
 let tests=0; const result=await reviewThenVerify(async()=>report(status),async()=>{tests++;});
 assert.equal(tests,0); assert.equal(result.verification,report(status));
});
test('passing code review precedes focused verification and preserves findings',async()=>{
 const events=[];
 const result=await reviewThenVerify(async()=>{events.push('review');return report('complete');},async code=>{events.push('verify');assert.equal(code,report('complete'));return 'focused result';});
 assert.deepEqual(events,['review','verify']);assert.equal(result.verification,'focused result');
});
