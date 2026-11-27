import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSubagentTitle } from '../src/node/agent-runtime.js';
test('launch title validation counts Unicode and rejects terminal controls', () => {
  assert.equal(validateSubagentTitle(), undefined);
  assert.equal(validateSubagentTitle('  <worker>  '), '<worker>');
  assert.equal(validateSubagentTitle('😀'.repeat(120)), '😀'.repeat(120));
  for (const value of ['', '  ', '😀'.repeat(121), 'a\nb', '\x1b[31m', 'a\u202eb']) {
    assert.throws(() => validateSubagentTitle(value));
  }
});
