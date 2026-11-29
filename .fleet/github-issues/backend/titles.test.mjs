import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workerTitle } from './titles.mjs';
test('worker titles identify stage and issue, safely bound Unicode context', () => {
  assert.equal(workerTitle('implementation', {repository:'meall-tech/fleet',issue:17}), 'Implement: #17 meall-tech/fleet');
  assert.equal(workerTitle('overlap', {theme:'UI\n polish'}), 'Check overlap: UI polish');
  const title = workerTitle('investigation', {theme:'😀'.repeat(200)+'\u001b'});
  assert.equal([...title].length,120);
  assert(!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(title));
});

test('implementation and continuation titles use actual issue subjects',()=>{
 assert.equal(workerTitle('implementation',{issue:17,issueTitle:'UI polish'}),'Implement: #17 UI polish');
 assert.equal(workerTitle('completion-review-0',{issue:17,issueTitle:'UI polish'}),'Verify: #17 UI polish');
 assert.equal(workerTitle('implementation-followup-0',{issue:17,issueTitle:'UI polish'}),'Continue: #17 UI polish');
});
