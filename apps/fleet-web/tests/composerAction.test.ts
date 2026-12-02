import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composerAction } from '../apps/fleet-web-fe/src/components/composerAction';

test('foreground action precedence and protection across every state combination', () => {
  for (const draft of ['', ' \n ', 'hello', '/help'])
  for (const busy of [false, true])
  for (const pending of [false, true])
  for (const interrupting of [false, true])
  for (const ready of [false, true])
  for (const online of [false, true]) {
    const result = composerAction({ draft, busy, pending, interrupting, ready, online });
    const abort = busy && !draft.trim();
    assert.equal(result.kind, abort ? 'abort' : 'send');
    assert.equal(result.disabled, abort ? interrupting : !draft.trim() || pending || !ready || !online);
  }
});
