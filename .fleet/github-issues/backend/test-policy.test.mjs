import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testPolicy, verificationBudget } from './test-policy.mjs';
import { readFile } from 'node:fs/promises';
test('all iterative roles prohibit monolithic browser execution and defer pending coverage', () => {
  for (const role of ['implementation','completion-review-0','implementation-followup-1','final-repair-2']) {
    const policy = testPolicy(role);
    assert.match(policy,/Do NOT invoke monolithic browser runners/);
    assert.match(policy,/pending-final/);
    assert.match(policy,/NOT grounds for implementation continuation/);
    assert.match(policy,/concrete invalidation reason/);
  }
});
test('final gate retains full suites and accepts unchanged relevant evidence', () => {
  assert.match(testPolicy('final-validation-0'),/Run full relevant suites only at this final gate/);
  assert.match(testPolicy('final-validation-1'),/After a repair rerun failed checks first/);
});
test('bounded new runs preserve legacy checkpoint budgets and briefings', async () => {
  assert.equal(verificationBudget({focusedVerification:true}),4);
  assert.equal(verificationBudget({targetedFinal:true}),16);
  assert.equal(verificationBudget({}),8);
  const source = await readFile(new URL('./index.ts',import.meta.url),'utf8');
  assert.match(source,/checkpoint.focusedVerification\) prompt = testPolicy\(key\)/);
  assert.match(source,/focusedVerification:true/);
  assert.match(source,/Final validation repair budget exhausted/);
});

test('browser-free admission applies to every job role, with no browser evidence gate', async () => {
  const { browserFreePrompt } = await import('./test-policy.mjs');
  for (const stage of ['implementation','code-review','completion-review','final-validation','final-repair','investigation','overlap']) {
    const prompt = browserFreePrompt(`${stage}: Run the full relevant suites`);
    assert.match(prompt,/at ANY stage, including final validation and repairs/);
    assert.match(prompt,/NOT pending work, a blocker, a failed requirement, or grounds for continue/);
    assert.match(prompt,/Existing browser tests and fixtures must remain intact/);
    assert.match(prompt,/unit and non-browser integration coverage/);
    assert.match(prompt,/full relevant NON-BROWSER suites/);
  }
  const source = await readFile(new URL('./index.ts',import.meta.url),'utf8');
  assert.match(source,/browserFree:true/);
  assert.match(source,/if \(task.state.checkpoint.browserFree\) prompt = browserFreePrompt\(prompt\)/);
  assert.match(source,/else if \(implementing && task.state.checkpoint.focusedVerification\)/);
});
