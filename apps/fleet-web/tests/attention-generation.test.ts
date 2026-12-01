import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attentionGeneration } from '../apps/fleet-web-fe/src/client/attention-generation';

test('disconnect and same-ID reconnect cannot publish an old response', async () => {
  const epoch = attentionGeneration();
  const published: string[] = [];
  let release!: () => void;
  const captured = epoch.capture();
  const old = new Promise<void>(resolve => { release = resolve; }).then(() => {
    if (epoch.accepts(captured)) published.push('stale');
  });
  epoch.invalidate(); // disconnected
  epoch.invalidate(); // same device/session IDs return
  release();
  await old;
  assert.deepEqual(published, []);
  assert.equal(epoch.accepts(epoch.capture()), true);
});

test('independent pollers do not invalidate each other', () => {
  const a = attentionGeneration(), b = attentionGeneration();
  const captured = b.capture();
  a.invalidate();
  assert.equal(b.accepts(captured), true);
});
