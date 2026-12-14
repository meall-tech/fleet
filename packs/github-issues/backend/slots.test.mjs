import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admitSlot } from './slots.mjs';
test('cross-session admission is idempotent and capped across restart', () => {
  let owners = {};
  for (const session of ['a','b','c']) admitSlot(owners, [], `${session}:1`, {session,task:1});
  owners = JSON.parse(JSON.stringify(owners));
  admitSlot(owners, [], 'a:1', {session:'a',task:1});
  assert.throws(() => admitSlot(owners, [], 'd:1', {session:'d',task:1}), /limit/);
  assert.equal(Object.keys(owners).length, 3);
});
test('only terminal reconciliation frees capacity, including failed/aborted jobs', () => {
  const owners = {'a:1':{},'b:1':{},'c:1':{}};
  // A crash before terminal commit, an abort request, or unavailable session
  // supplies no proof, so cannot release ownership.
  assert.throws(() => admitSlot(owners, [], 'd:1', {}), /limit/);
  admitSlot(owners, ['a:1'], 'd:1', {});
  assert.deepEqual(Object.keys(owners).sort(), ['b:1','c:1','d:1']);
  // A stale snapshot cannot evict the newly admitted owner.
  admitSlot(owners, ['a:1'], 'd:1', {});
  assert.equal(Object.keys(owners).length, 3);
});
