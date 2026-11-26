import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { github, list } from './github.mjs';
const exec = promisify(execFile);
export async function git(cwd, signal, ...args) {
  try { return (await exec('git', args, {cwd, signal, timeout:120000})).stdout.trim(); }
  catch { throw new Error(`Git ${args[0]} failed in the implementation checkout. Check Git access and worktree state.`); }
}
export function matchingPulls(pulls, repo, issue, branch) {
  const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ref = new RegExp(`(?:^|[\\s(])(?:${escaped})?#${issue}(?![0-9])|https://github\\.com/${escaped}/issues/${issue}(?![0-9])`, 'i');
  return pulls.filter(pr => pr.head?.ref === branch || ref.test(`${pr.title}\n${pr.body ?? ''}`));
}
export function linkIssue(body, issue, repo, closes) {
  const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ref = `(?:${escaped})?#${issue}(?![0-9])`;
  const keyword = closes ? 'clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)' : 'refs?|clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)';
  if (new RegExp(`^(?:${keyword})[\\s:]+${ref}(?=[\\s.,;]|$)`, 'im').test(body)) return body;
  return `${closes ? 'Closes' : 'Refs'} #${issue}${body ? `\n\n${body}` : ''}`;
}
export async function chooseTarget(cwd, signal, repo, number) {
  const call = args => github(args, cwd, signal);
  const remote = await git(cwd, signal, 'remote', 'get-url', 'origin');
  const remoteRepo = remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+)\/?$/i)?.[1]?.replace(/\.git$/i, '').toLowerCase();
  if (remoteRepo !== repo) throw new Error('The selected checkout origin does not match the requested GitHub repository.');
  const issue = await call(['api', '--hostname', 'github.com', `repos/${repo}/issues/${number}`]);
  if (issue.pull_request || issue.state !== 'open') throw new Error('Choose an open GitHub issue, not a pull request.');
  const branch = `fleet/issue-${number}`;
  const pulls = await list(call, `repos/${repo}/pulls`, 'state=open');
  // GitHub timeline supplies linked PRs that need not mention the issue in their current body.
  const timeline = await list(call, `repos/${repo}/issues/${number}/timeline`);
  const linked = new Set(timeline.filter(e => e.event === 'cross-referenced' && e.source?.issue?.pull_request && e.source.issue.repository_url?.toLowerCase() === `https://api.github.com/repos/${repo}`).map(e => e.source.issue.number));
  const matches = pulls.filter(p => linked.has(p.number) || matchingPulls([p], repo, number, branch).length);
  if (matches.length > 1) throw new Error(`Multiple open PRs match; which should be continued? ${matches.map(p => p.html_url).join(' ')}`);
  const pr = matches[0];
  if (pr && pr.head?.repo?.full_name?.toLowerCase() !== repo) throw new Error(`Existing PR ${pr.html_url} uses a fork. Which writable checkout should we use? No replacement PR was opened.`);
  const metadata = await call(['api','--hostname','github.com',`repos/${repo}`]);
  const target = { number, title:issue.title, body:issue.body ?? '', branch:pr?.head.ref ?? branch, base:pr?.base.ref ?? metadata.default_branch, pr:pr?.html_url ?? null, prNumber:pr?.number ?? null, defaultBranch:metadata.default_branch };
  if (target.branch === target.base) throw new Error('The implementation branch must not be the PR base branch.');
  for (const ref of [target.branch,target.base]) await git(cwd,signal,'check-ref-format',`refs/heads/${ref}`);
  return target;
}
export async function prepareWorktree(cwd, signal, target, taskId) {
  const root = await git(cwd,signal,'rev-parse','--show-toplevel');
  const path = join(dirname(root), '.fleet-worktrees', `${root.split('/').at(-1)}-issue-${target.number}-${taskId}`);
  const entries = await git(root,signal,'worktree','list','--porcelain');
  if (entries.split('\n').includes(`worktree ${path}`)) {
    if (await git(path,signal,'branch','--show-current') !== target.branch) throw new Error('The existing job worktree has a different branch.');
    return path;
  }
  await mkdir(dirname(path),{recursive:true});
  // Fetch remote branch heads without touching the main worktree. Reuse an existing local branch without resetting it.
  await git(root,signal,'fetch','--prune','origin');
  const refs = (await git(root,signal,'for-each-ref','--format=%(refname)','refs/heads','refs/remotes/origin')).split('\n');
  if (refs.includes(`refs/heads/${target.branch}`)) {
    if (refs.includes(`refs/remotes/origin/${target.branch}`)) {
      await git(root,signal,'merge-base','--is-ancestor',`refs/remotes/origin/${target.branch}`,`refs/heads/${target.branch}`);
    }
    await git(root,signal,'worktree','add','--',path,target.branch);
  } else {
    const remoteBranch = `refs/remotes/origin/${target.branch}`;
    if (target.pr && !refs.includes(remoteBranch)) throw new Error('The existing PR branch was not fetched.');
    await git(root,signal,'worktree','add','-b',target.branch,'--',path, refs.includes(remoteBranch) ? remoteBranch : `refs/remotes/origin/${target.base}`);
  }
  return path;
}
