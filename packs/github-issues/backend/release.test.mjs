import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitBump, nextVersion, parseCommits, parseTag, publishRelease, referencedPulls, relevantPulls, releaseFrom, validateBump } from './release.mjs';

test('parseTag accepts v-prefixed semver and rejects the rest', () => {
  assert.deepEqual(parseTag('v1.0.0'), [1, 0, 0]);
  assert.deepEqual(parseTag('2.10.3'), [2, 10, 3]);
  assert.equal(parseTag('v1.0'), null);
  assert.equal(parseTag('main'), null);
  assert.equal(parseTag(null), null);
});

test('commitBump derives patch/minor/major', () => {
  assert.equal(commitBump([{subject: 'fix(#144): surface YAML config errors'}]), 'patch');
  assert.equal(commitBump([{subject: 'fix: a'}, {subject: 'feat: b'}]), 'minor');
  assert.equal(commitBump([{subject: 'feat(api)!: breaking change'}]), 'major');
  assert.equal(commitBump([{subject: 'fix: x', body: 'BREAKING CHANGE: y'}]), 'major');
  assert.equal(commitBump([]), 'patch');
});

test('nextVersion bumps from the previous tag', () => {
  assert.equal(nextVersion('v1.0.0', 'patch'), 'v1.0.1');
  assert.equal(nextVersion('v1.0.0', 'minor'), 'v1.1.0');
  assert.equal(nextVersion('v1.9.9', 'major'), 'v2.0.0');
  assert.equal(nextVersion('1.2.3', 'patch'), '1.2.4');
  assert.throws(() => nextVersion(null, 'patch'), /explicit version/);
});

test('parseCommits splits NUL/RS records', () => {
  const raw = 'abc\x00fix: one\x00body\x01def\x00Merge pull request #7 from other\x00\x01';
  assert.deepEqual(parseCommits(raw), [
    {sha: 'abc', subject: 'fix: one', body: 'body'},
    {sha: 'def', subject: 'Merge pull request #7 from other', body: ''}
  ]);
});

test('referencedPulls collects merge and squash references', () => {
  assert.deepEqual(referencedPulls([
    {subject: 'Merge pull request #145 from meall-tech/x', body: ''},
    {subject: 'fix(#144): surface YAML errors', body: ''}
  ]), new Set([145, 144]));
});

test('relevantPulls filters to merged base PRs, commit-referenced or after the last release', () => {
  const pulls = [
    {number: 144, title: 'fix', merged_at: '2026-01-02T00:00:00Z', html_url: 'u144', base: {ref: 'main'}, user: {login: 'a'}},
    {number: 130, title: 'squash merged', merged_at: '2026-01-01T00:00:00Z', html_url: 'u130', base: {ref: 'main'}, user: null},
    {number: 150, title: 'closed unmerged', merged_at: null, html_url: 'u150', base: {ref: 'main'}, user: null},
    {number: 160, title: 'other base', merged_at: '2026-01-05T00:00:00Z', html_url: 'u160', base: {ref: 'dev'}, user: null}
  ];
  const relevant = relevantPulls(pulls, 'main', new Set([144]), '2025-12-15T00:00:00Z');
  assert.deepEqual(relevant.map(pr => pr.number), [130, 144]);
  assert.equal(relevant[0].author, null);
});

test('relevantPulls without a previous release relies on commit references only', () => {
  const pulls = [{number: 130, title: 'old', merged_at: '2025-12-01T00:00:00Z', html_url: 'u130', base: {ref: 'main'}, user: null}];
  assert.deepEqual(relevantPulls(pulls, 'main', new Set(), null), []);
});

test('releaseFrom validates the drafted notes', () => {
  assert.deepEqual(releaseFrom('```json\n{"title":"v1.0.1","body":"## Fixes\\n- x"}\n```'), {title: 'v1.0.1', body: '## Fixes\n- x'});
  assert.throws(() => releaseFrom('not json'), /valid release notes/);
  assert.throws(() => releaseFrom('{"title":"","body":"b"}'), /valid title/);
  assert.throws(() => releaseFrom('{"title":"t","body":""}'), /valid release notes body/);
  assert.throws(() => releaseFrom('{"title":"a\\nb","body":"b"}'), /valid title/);
});

test('validateBump normalizes and rejects unknown values', () => {
  assert.equal(validateBump(' Auto '), 'auto');
  assert.equal(validateBump(undefined), 'auto');
  assert.throws(() => validateBump('huge'), /bump must be/);
});

test('publishRelease returns the awaited release URL string after a first successful attempt', async () => {
  let created = 0;
  const seen = [];
  const view = async () => (created ? {html_url: 'https://github.com/owner/repo/releases/tag/v1.0.1', target_commitish: 'abc'} : null);
  const url = await publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view,
    create: async () => { created++; seen.push('create'); return 'https://github.com/owner/repo/releases/tag/v1.0.1'; },
    isAttempted: async () => false,
    markAttempted: async () => {}
  });
  assert.equal(typeof url, 'string');
  assert.match(url, /^https:\/\//);
  assert.equal(url, 'https://github.com/owner/repo/releases/tag/v1.0.1');
  assert.deepEqual(seen, ['create']);
  assert.match(JSON.stringify({result: url}), /^((?!\[object Promise\]).)*$/);
});

test('publishRelease confirms via the API when create throws but the release landed', async () => {
  let attempted = false;
  const url = await publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view: async () => (attempted ? {html_url: 'https://github.com/owner/repo/releases/tag/v1.0.1', target_commitish: 'abc'} : null),
    create: async () => { attempted = true; throw new Error('gh failed'); },
    isAttempted: async () => attempted,
    markAttempted: async () => {}
  });

  assert.equal(url, 'https://github.com/owner/repo/releases/tag/v1.0.1');
});

test('publishRelease throws the confirmation error when create fails and nothing landed', async () => {
  await assert.rejects(publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view: async () => null,
    create: async () => { throw new Error('gh failed'); },
    isAttempted: async () => false,
    markAttempted: async () => {}
  }), /Publication could not be confirmed/);
});

test('publishRelease rejects an existing release targeting a different commit', async () => {
  await assert.rejects(publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view: async () => ({html_url: 'https://github.com/owner/repo/releases/tag/v1.0.1', target_commitish: 'def'}),
    create: async () => { throw new Error('must not create'); },
    isAttempted: async () => false,
    markAttempted: async () => {}
  }), /targets def.*head abc/);
});

test('publishRelease fires the no-blind-retry guard on a repeated ambiguous attempt', async () => {
  await assert.rejects(publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view: async () => null,
    create: async () => { throw new Error('must not create'); },
    isAttempted: async () => true,
    markAttempted: async () => {}
  }), /No automatic retry was made/);
});

test('publishRelease treats a non-URL create output as ambiguous and requires API confirmation', async () => {
  const views = [null, {html_url: 'https://github.com/owner/repo/releases/tag/v1.0.1', target_commitish: 'abc'}];
  const url = await publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view: async () => views.shift(),
    create: async () => '',
    isAttempted: async () => false,
    markAttempted: async () => {}
  });
  assert.equal(url, 'https://github.com/owner/repo/releases/tag/v1.0.1');
});

test('publishRelease requires a real https URL even on the pre-existing release path', async () => {
  await assert.rejects(publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view: async () => ({target_commitish: 'abc'}),
    create: async () => { throw new Error('must not create'); },
    isAttempted: async () => false,
    markAttempted: async () => {}
  }), /Publication could not be confirmed/);
});

test('publishRelease reports the tag alongside the URL in a resolved result string', async () => {
  const url = await publishRelease({
    tag: 'v1.0.1', sha: 'abc', base: 'main',
    view: async () => ({html_url: 'https://github.com/owner/repo/releases/tag/v1.0.1', target_commitish: 'abc'}),
    create: async () => { throw new Error('must not create'); },
    isAttempted: async () => false,
    markAttempted: async () => {}
  });
  const text = `Release v1.0.1 (tag refs/tags/v1.0.1) created: ${url}`;
  assert.match(text, /https:\/\/github\.com\/owner\/repo\/releases\/tag\/v1\.0\.1/);
  assert.match(text, /refs\/tags\/v1\.0\.1/);
  assert.doesNotMatch(text, /\[object Promise\]/);
});
