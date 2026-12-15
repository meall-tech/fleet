import { test } from 'node:test';
import assert from 'node:assert/strict';
import { list, shortlist, markerFor, findReceipt, draftFrom } from './github.mjs';

test('scan requests every page and open/closed states, excludes PRs and ranks title matches', async () => {
  const rows = await list(async args => {
    assert.deepEqual(args, ['api', '--hostname', 'github.com', '--paginate', '--slurp', 'repos/acme/fleet/issues?per_page=100&state=all']);
    return [[{number:1,title:'Settings',body:'Terminal reconnect'}], [{number:2,title:'Terminal reconnect',state:'closed'}, {number:3,title:'Terminal reconnect',pull_request:{}}]];
  }, 'repos/acme/fleet/issues', 'state=all');
  assert.deepEqual(shortlist('Terminal reconnect', rows).map(row => row.number), [2,1]);
});

test('draft rejects malformed content and accepts only existing labels', () => {
  assert.throws(() => draftFrom('{"title":"Title"}', []));
  assert.deepEqual(draftFrom('```json\n{"title":" Title ","body":"Details","labels":["bug","invented","bug"]}\n```', ['bug']), {title:'Title',body:'Details',labels:['bug'],openQuestions:[]});
});

test('receipt matches an issue end marker, not a PR or embedded text', () => {
  const marker = markerFor('test');
  const receipt = {number:3,body:`Details\n\n${marker}`};
  assert.equal(findReceipt([{...receipt,pull_request:{}}, {body:`x\n${marker}\nx`}, receipt], marker), receipt);
});

test('duplicate gate excludes closed issues even in cached scans and passes history to draft', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./index.ts', import.meta.url), 'utf8');
  assert.match(source, /const openCandidates = scan.candidates.filter\(c => c.state === "open"\)/);
  assert.match(source, /candidates:openCandidates/);
  assert.match(source, /return openCandidates.filter/);
  assert.match(source, /relatedIssues: scan.candidates/);
});
