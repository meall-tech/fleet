// Overview collection for the GitHub inspector panel: pure data shaping over
// `gh api` calls, fully unit-testable against a mocked call function.
// The browser never contacts GitHub; the refresh job writes the result into
// the exposed GitHubOverview durable document.

// Deterministic truncation bounds so a huge repository cannot bloat the
// session snapshot (comment bodies and list rows are also capped downstream).
export const LIST_LIMIT = 100;
// Pagination window for counts: the issues/pulls endpoints return the most
// recently updated items first, so counts cover this window honestly.
export const COUNT_WINDOW = 500;
export const COMMIT_LIMIT = 5;
export const ROW_TITLE_LIMIT = 200;
export const REPO_DESCRIPTION_LIMIT = 600;
export const DETAIL_BODY_LIMIT = 8000;
export const COMMENT_BODY_LIMIT = 2000;
export const COMMENT_COUNT_LIMIT = 50;

export const DEFAULT_REPOSITORY = "meall-tech/fleet";

/** Parse owner/repo from an HTTPS or SSH git remote URL; null when unrecognized. */
export function repositoryFromRemoteUrl(url) {
  if (typeof url !== "string") return null;
  const https = url.match(/^https:\/\/[^/]+\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
  if (https) return `${https[1]}/${https[2]}`;
  const ssh = url.match(/^git@[^:]+:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  return null;
}

/** Resolve the panel's default repository from the agent checkout origin, falling back. */
export async function resolveRepository(runGit, fallback = DEFAULT_REPOSITORY) {
  let remote = null;
  try { remote = await runGit("remote", "get-url", "origin"); } catch { /* no origin */ }
  const value = typeof remote === "string" ? remote.trim() : "";
  // Only a GitHub origin maps to a panel target; other hosts use the fallback.
  return (value.includes("github.com") ? repositoryFromRemoteUrl(value) : null) ?? fallback;
}

const validRepo = (repo) => typeof repo === "string" && /^[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+$/.test(repo) && !/\/\.{1,2}$/.test(repo);

/** Deterministic truncation with an ellipsis marker. */
export function truncate(text, limit) {
  const value = String(text ?? "");
  return value.length <= limit ? value : value.slice(0, Math.max(0, limit - 1)) + "…";
}

const rowFor = (item, isPull) => ({
  number: item.number,
  title: truncate(item.title, ROW_TITLE_LIMIT),
  state: item.state,
  draft: isPull ? Boolean(item.draft) : false,
  url: String(item.html_url ?? ""),
  ...(isPull ? { headSha: String(item.head?.sha ?? "") } : {}),
  labels: (Array.isArray(item.labels) ? item.labels : [])
    .map(label => typeof label === "string" ? label : label?.name)
    .filter(name => typeof name === "string")
    .slice(0, 8),
  updatedAt: typeof item.updated_at === "string" ? item.updated_at : "",
});

const sortedRows = (rows) => rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, LIST_LIMIT);

/**
 * Collect the whole panel snapshot with a `gh api` call function.
 * `call(args)` returns parsed JSON; it is the same github() helper used by the
 * other jobs, mocked in tests.
 */
export async function collectOverview(call, repo) {
  if (!validRepo(repo)) throw new Error("Provide a GitHub owner/repo.");
  const repoMeta = await call(["api", "--hostname", "github.com", `repos/${repo}`]);
  if (!repoMeta || typeof repoMeta !== "object") throw new Error("Repository metadata was unreadable.");

  const issues = await listAll(call, `repos/${repo}/issues`, "state=all");
  const issueRows = issues.filter(row => !row.pull_request);
  const pulls = await listAll(call, `repos/${repo}/pulls`, "state=all");

  let commits;
  try {
    const raw = await call(["api", "--hostname", "github.com", `repos/${repo}/commits?per_page=${COMMIT_LIMIT}`]);
    commits = await Promise.all((Array.isArray(raw) ? raw : []).slice(0, COMMIT_LIMIT).map(async entry => ({
      sha: String(entry?.sha ?? "").slice(0, 40),
      title: truncate(entry?.commit?.message?.split("\n", 1)[0] ?? "", ROW_TITLE_LIMIT),
      url: String(entry?.html_url ?? ""),
      author: String(entry?.author?.login ?? entry?.commit?.author?.name ?? ""),
      date: String(entry?.commit?.author?.date ?? ""),
      // Parent SHAs power the horizontal commit-graph strip in the panel.
      parents: (Array.isArray(entry?.parents) ? entry.parents : []).map(parent => String(parent?.sha ?? "")).filter(Boolean),
      // Associated pull request per commit (best effort; empty when unavailable).
      pull: null,
    })));
    await Promise.all(commits.map(async commit => {
      if (!commit.sha) return;
      try {
        const associated = await call(["api", "--hostname", "github.com", `repos/${repo}/commits/${commit.sha}/pulls`]);
        const first = (Array.isArray(associated) ? associated : [])[0];
        if (first?.number) commit.pull = { number: Number(first.number), title: truncate(first.title, ROW_TITLE_LIMIT), url: String(first.html_url ?? "") };
      } catch { /* association stays null rather than failing the refresh */ }
    }));
  } catch {
    commits = []; // Empty/new repositories have no commits; counts still publish.
  }

  // Branch tips for the commit-graph lanes (best effort, bounded).
  let branches = [];
  try {
    const raw = await call(["api", "--hostname", "github.com", `repos/${repo}/branches?per_page=100`]);
    branches = (Array.isArray(raw) ? raw : []).slice(0, 30).map(branch => ({
      name: String(branch?.name ?? ""),
      sha: String(branch?.commit?.sha ?? ""),
    })).filter(branch => branch.name && branch.sha);
  } catch { /* the graph renders without branch tips */ }

  return {
    status: "ok",
    repository: {
      name: String(repoMeta.full_name ?? repo),
      description: truncate(repoMeta.description ?? "", REPO_DESCRIPTION_LIMIT),
      url: String(repoMeta.html_url ?? `https://github.com/${repo}`),
      defaultBranch: String(repoMeta.default_branch ?? ""),
    },
    counts: {
      issuesOpen: issueRows.filter(row => row.state === "open").length,
      issuesClosed: issueRows.filter(row => row.state === "closed").length,
      prsDraft: pulls.filter(row => row.state === "open" && row.draft).length,
      prsReady: pulls.filter(row => row.state === "open" && !row.draft).length,
      prsClosed: pulls.filter(row => row.state !== "open").length,
    },
    issues: sortedRows(issueRows.map(row => rowFor(row, false))),
    pulls: sortedRows(pulls.map(row => rowFor(row, true))),
    commits,
    branches,
  };
}

/** Paginated `gh api` collection, capped at LIST_LIMIT rows overall. */
async function listAll(call, endpoint, query) {
  const rows = [];
  let page = 1;
  for (;;) {
    const batch = await call(["api", "--hostname", "github.com", `${endpoint}?per_page=100&page=${page}&${query}`]);
    if (!Array.isArray(batch) || !batch.length) break;
    rows.push(...batch);
    if (batch.length < 100 || rows.length >= COUNT_WINDOW) break;
    page += 1;
  }
  return rows;
}

/** One issue/PR detail (body + comments) for the on-demand detail document. */
export async function collectDetail(call, repo, kind, number) {
  if (!validRepo(repo)) throw new Error("Provide a GitHub owner/repo.");
  if (kind !== "issue" && kind !== "pull") throw new Error("Detail kind must be issue or pull.");
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Provide an issue or pull request number.");
  const endpoint = kind === "pull" ? `repos/${repo}/pulls/${number}` : `repos/${repo}/issues/${number}`;
  const item = await call(["api", "--hostname", "github.com", endpoint]);
  if (!item || typeof item !== "object" || item.message) throw new Error(`GitHub item #${number} was not found.`);
  let comments = [];
  try {
    const raw = await call(["api", "--hostname", "github.com", `repos/${repo}/issues/${number}/comments?per_page=${COMMENT_COUNT_LIMIT}`]);
    comments = (Array.isArray(raw) ? raw : []).slice(0, COMMENT_COUNT_LIMIT).map(comment => ({
      author: String(comment?.user?.login ?? ""),
      body: truncate(comment?.body ?? "", COMMENT_BODY_LIMIT),
      url: String(comment?.html_url ?? ""),
      createdAt: String(comment?.created_at ?? ""),
    }));
  } catch { /* comments stay empty rather than failing the detail read */ }
  return {
    status: "ok",
    kind,
    number,
    title: truncate(item.title, ROW_TITLE_LIMIT),
    state: String(item.state ?? ""),
    draft: Boolean(item.draft),
    body: truncate(item.body ?? "", DETAIL_BODY_LIMIT),
    url: String(item.html_url ?? ""),
    labels: (Array.isArray(item.labels) ? item.labels.map(l => typeof l === "string" ? l : l?.name).filter(n => typeof n === "string") : []).slice(0, 8),
    comments,
    commentable: kind === "issue" ? item.state === "open" : item.state === "open",
  };
}
