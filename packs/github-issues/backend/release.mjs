// Release job helpers: derive the next version from the previous tag and merged
// commits, collect the release-relevant pull requests, and validate the drafted
// release notes. All string inputs coming from GitHub or workers are data.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { extractJson } from './completion.mjs';
const exec = promisify(execFile);

export function parseTag(tag) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(tag ?? '').trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

// Deterministic bump from conventional-commit subjects: breaking wins, then feat.
export function commitBump(commits) {
  let bump = 'patch';
  for (const commit of commits) {
    const subject = String(commit.subject ?? '');
    if (/BREAKING[\s-]?CHANGE/i.test(subject) || /BREAKING[\s-]?CHANGE/i.test(String(commit.body ?? '')) || /^[a-z]+(?:\([^)]*\))?!:/i.test(subject)) return 'major';
    if (/^(?:feat|feature)(?:\(|:)/i.test(subject)) bump = 'minor';
  }
  return bump;
}

export function nextVersion(previousTag, bump) {
  const parts = parseTag(previousTag);
  if (!parts) throw new Error('No previous release tag was found; provide an explicit version for the first release.');
  const [major, minor, patch] = parts;
  const next = bump === 'major' ? [major + 1, 0, 0] : bump === 'minor' ? [major, minor + 1, 0] : [major, minor, patch + 1];
  return `${previousTag.startsWith('v') ? 'v' : ''}${next.join('.')}`;
}

// git log --format='%H%x00%s%x00%b%x01' output; NUL separators inside messages are unlikely but tolerated.
export function parseCommits(raw) {
  return String(raw ?? '').split('\x01').map(entry => entry.trim()).filter(Boolean).map(entry => {
    const [sha, subject = '', body = ''] = entry.split('\x00');
    return { sha: sha.trim(), subject, body };
  });
}

// PR numbers referenced by merge commits or squash subjects (`(#123)`).
export function referencedPulls(commits) {
  const numbers = new Set();
  for (const commit of commits) {
    const text = `${commit.subject}\n${commit.body}`;
    for (const match of text.matchAll(/(?:^|\s)(?:Merge pull request |merge pull request )?#(\d+)(?![0-9])|\(#(\d+)\)(?![0-9])/g)) {
      const number = Number(match[1] ?? match[2]);
      if (Number.isSafeInteger(number) && number > 0) numbers.add(number);
    }
  }
  return numbers;
}

// Merged PRs referenced by the collected commits, plus merged-into-base PRs that
// landed after the previous release (covers squash merges without a merge commit).
export function relevantPulls(pulls, base, numbers, previousCreatedAt) {
  return pulls
    .filter(pr => pr.merged_at && (!pr.base || !pr.base.ref || pr.base.ref === base))
    .filter(pr => numbers.has(pr.number) || (previousCreatedAt && pr.merged_at > previousCreatedAt))
    .sort((a, b) => String(a.merged_at).localeCompare(String(b.merged_at)))
    .map(pr => ({ number: pr.number, title: pr.title, url: pr.html_url, mergedAt: pr.merged_at, author: pr.user?.login ?? null }));
}

export function releaseFrom(answer) {
  const value = extractJson(answer);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Release drafting did not return valid release notes.');
  if (typeof value.title !== 'string' || !value.title.trim() || /[\r\n]/.test(value.title) || value.title.length > 200) throw new Error('Release drafting did not return a valid title.');
  if (typeof value.body !== 'string' || !value.body.trim() || value.body.length > 50000) throw new Error('Release drafting did not return valid release notes body.');
  return { title: value.title.trim(), body: value.body.trim() };
}

export function validateBump(bump) {
  const value = String(bump ?? 'auto').trim().toLowerCase();
  if (!['auto', 'patch', 'minor', 'major'].includes(value)) throw new Error('bump must be auto, patch, minor or major.');
  return value;
}

// Publish or confirm a GitHub release for `tag` and return the real, awaited
// release URL string. `view` looks the release up by tag (null when absent),
// `create` runs `gh release create`, and `isAttempted`/`markAttempted` expose the
// durable release-attempted memo that forbids blind retries after an ambiguous
// attempt. Throws on every path where publication cannot be confirmed.
export async function publishRelease({tag, sha, base, view, create, isAttempted, markAttempted, signal} = {}) {
  if (typeof view !== 'function' || typeof create !== 'function') throw new Error('publishRelease requires view and create adapters.');
  let release = await view();
  if (!release) {
    if (typeof isAttempted === 'function' && await isAttempted()) throw new Error('A previous release attempt could not be confirmed; check GitHub before retrying. No automatic retry was made.');
    if (typeof markAttempted === 'function') await markAttempted(true);
    try {
      const url = await create();
      if (signal?.aborted) throw new Error('Release publication interrupted.');
      if (!/^https:\/\//.test(String(url ?? ''))) throw new Error('gh release create returned no URL.');
    } catch { /* ambiguous: confirm via the API below, never blind-retry. */ }
    release = await view();
    if (!release) throw new Error('Publication could not be confirmed; check GitHub before retrying. No automatic retry was made.');
  }
  if (release.target_commitish && release.target_commitish !== sha) throw new Error(`Existing release ${tag} targets ${release.target_commitish}, not the prepared ${base ?? 'base'} head ${sha}.`);
  const url = String(release.html_url ?? '');
  if (!/^https:\/\//.test(url)) throw new Error(`Publication could not be confirmed; check GitHub before retrying. No automatic retry was made.`);
  return url;
}

// gh release create prints a plain-text URL, not JSON; keep arguments out of errors
// because they can contain the drafted release notes.
export async function ghText(args, cwd, signal) {
  try {
    const { stdout } = await exec('gh', args, { cwd, signal, timeout: 120000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1' } });
    return stdout.trim();
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? 'Install gh on the Fleet core and authenticate it.' : `gh ${args[0]} ${args[1] ?? ''} failed; check core authentication, repository access, and connectivity.`);
  }
}
