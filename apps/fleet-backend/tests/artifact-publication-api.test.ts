import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { bootServer, faux, newToken, tempStore } from './helpers.js';

test('authenticated operator publishes scoped immutable files without a model turn, including restart replay', async () => {
  const t = await tempStore(), token = newToken();
  const server = await bootServer({ home: t.options.dataDir, startDirs: t.work, token });
  try {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const created = await fetch(server.base + '/v1/sessions', { method: 'POST', headers, body: JSON.stringify({ name: 'Publication', cwd: t.work, model: faux }) });
    assert.equal(created.status, 201);
    const session = await created.json();
    const base = `${server.base}/v1/sessions/${session.id}/agents/main`;
    const path = join(t.work, 'report.json'), original = '{"verified":true}\n';
    await writeFile(path, original);
    const publish = (file: string, key?: string, authenticated = true) => fetch(base + '/artifacts', {
      method: 'POST', headers: { ...(authenticated ? headers : { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) },
      body: JSON.stringify({ path: file, caption: 'Verified report' }),
    });
    assert.equal((await publish('report.json', 'unauthenticated', false)).status, 401);
    assert.equal((await publish('report.json')).status, 400);
    const response = await publish('report.json', 'immutable-report');
    assert.equal(response.status, 201);
    const artifact = await response.json();
    assert.equal(artifact.sha256, createHash('sha256').update(original).digest('hex'));
    await writeFile(path, 'Changed after publication');
    assert.equal((await (await publish('report.json', 'immutable-report')).json()).id, artifact.id);
    const content = await fetch(`${base}/artifacts/${artifact.id}/content`, { headers });
    assert.equal(await content.text(), original);
    await writeFile(join(t.work, '.env'), 'A private file');
    assert.equal((await publish('.env', 'private-env')).status, 400);
    await writeFile(join(t.root, 'outside.txt'), 'Outside workspace');
    assert.equal((await publish('../outside.txt', 'outside')).status, 400);
    await symlink(join(t.root, 'outside.txt'), join(t.work, 'linked.txt'));
    assert.equal((await publish('linked.txt', 'linked')).status, 400);
    await server.stop(); await server.start();
    assert.equal((await (await publish('report.json', 'immutable-report')).json()).id, artifact.id);
    const entries = await (await fetch(base + '/entries', { headers })).json();
    assert.equal(entries.items.filter((e: { kind: string }) => e.kind === 'fleet.artifact').length, 1);
    assert.equal(entries.items.filter((e: { kind: string }) => e.kind === 'pi.assistant').length, 0, 'publication must not start inference');
  } finally { await server.stop(); await t.cleanup(); }
});
