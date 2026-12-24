import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collectOverview, collectDetail, resolveRepository, repositoryFromRemoteUrl, truncate,
  DEFAULT_REPOSITORY, LIST_LIMIT, COMMENT_BODY_LIMIT,
} from "./overview.mjs";

const ISSUE = (n, state, updated, extra = {}) => ({
  number: n, title: `Issue ${n}`, state, updated_at: updated,
  html_url: `https://github.com/o/r/issues/${n}`, labels: [], ...extra,
});
const PULL = (n, state, draft, updated, extra = {}) => ({
  number: n, title: `PR ${n}`, state, draft, updated_at: updated,
  html_url: `https://github.com/o/r/pull/${n}`, labels: [], ...extra,
});

const REPO_META = { full_name: "o/r", description: "A repository", html_url: "https://github.com/o/r", default_branch: "main" };
const COMMIT = (sha, msg) => ({ sha, html_url: `https://github.com/o/r/commit/${sha}`, commit: { message: msg } });

function mockCall({ repoMeta = REPO_META, issues = [], pulls = [], commits = [], comments = [] } = {}) {
  return async (args) => {
    const path = args[args.length - 1];
    if (path === `repos/o/r`) return repoMeta;
    if (path.startsWith(`repos/o/r/issues?per_page=100`)) return issues;
    if (path.startsWith(`repos/o/r/pulls?per_page=100`)) return pulls;
    if (path.startsWith(`repos/o/r/commits`)) return commits;
    if (path.startsWith(`repos/o/r/issues/`) && path.includes("/comments")) return comments;
    if (/^repos\/o\/r\/(issues|pulls)\/\d+$/.test(path)) {
      const number = Number(path.match(/\/(\d+)$/)[1]);
      return issues.find(i => i.number === number) ?? pulls.find(p => p.number === number) ?? { message: "Not Found" };
    }
    throw new Error(`unexpected call: ${path}`);
  };
}

test("collectOverview returns exact counts split by state and draft flag", async () => {
  const overview = await collectOverview(mockCall({
    issues: [ISSUE(1, "open", "2026-01-02"), ISSUE(2, "closed", "2026-01-01"), PULL(3, "open", true, "2026-01-03", { pull_request: {} }), PULL(4, "open", false, "2026-01-04", { pull_request: {} }), PULL(5, "closed", false, "2026-01-01", { pull_request: {} })],
    pulls: [PULL(3, "open", true, "2026-01-03"), PULL(4, "open", false, "2026-01-04"), PULL(5, "closed", false, "2026-01-01")],
  }), "o/r");
  assert.deepEqual(overview.counts, { issuesOpen: 1, issuesClosed: 1, prsDraft: 1, prsReady: 1, prsClosed: 1 });
  assert.equal(overview.status, "ok");
  assert.equal(overview.repository.name, "o/r");
  assert.equal(overview.repository.defaultBranch, "main");
});

test("collectOverview lists issues and pulls separately with ordered rows", async () => {
  const overview = await collectOverview(mockCall({
    issues: [ISSUE(1, "open", "2026-01-02"), ISSUE(2, "closed", "2026-03-01")],
    pulls: [PULL(3, "open", true, "2026-02-01")],
  }), "o/r");
  assert.deepEqual(overview.issues.map(r => r.number), [2, 1]); // newest updated first
  assert.deepEqual(overview.pulls.map(r => r.number), [3]);
  assert.equal(overview.pulls[0].draft, true);
  assert.equal(overview.issues[0].draft, false);
  assert.ok(overview.issues[0].url.startsWith("https://github.com/"));
});

test("collectOverview returns the last 5 commits in order with links", async () => {
  const commits = [1, 2, 3, 4, 5, 6].map(i => COMMIT(`s${i}`, `Commit ${i}\n\nbody`));
  const overview = await collectOverview(mockCall({ commits }), "o/r");
  assert.equal(overview.commits.length, 5);
  assert.deepEqual(overview.commits.map(c => c.title), ["Commit 1", "Commit 2", "Commit 3", "Commit 4", "Commit 5"]);
  assert.ok(overview.commits[0].url.endsWith("/commit/s1"));
});

test("collectOverview tolerates a repository without commits", async () => {
  const overview = await collectOverview(mockCall({ commits: null }), "o/r");
  assert.deepEqual(overview.commits, []);
  assert.deepEqual(overview.counts, { issuesOpen: 0, issuesClosed: 0, prsDraft: 0, prsReady: 0, prsClosed: 0 });
});

test("collectOverview paginates past the first 100 issues and caps rows", async () => {
  const pages = [[...Array(100).keys()].map(i => ISSUE(i + 1, "open", "2026-01-01")), [ISSUE(200, "closed", "2026-02-01")]];
  const seen = [];
  const call = async (args) => {
    const path = args[args.length - 1];
    if (path.startsWith("repos/o/r/issues?per_page=100")) {
      seen.push(path);
      return pages[seen.length - 1] ?? [];
    }
    if (path.startsWith("repos/o/r/pulls")) return [];
    if (path === "repos/o/r") return REPO_META;
    if (path.startsWith("repos/o/r/commits")) return [];
    throw new Error(`unexpected: ${path}`);
  };
  const overview = await collectOverview(call, "o/r");
  assert.ok(seen.length >= 2, "second page was requested");
  assert.equal(overview.counts.issuesOpen, 100);
  assert.equal(overview.counts.issuesClosed, 1);
  assert.equal(overview.issues.length, LIST_LIMIT);
});

test("collectOverview rejects invalid repositories and truncates oversized text", async () => {
  await assert.rejects(collectOverview(mockCall(), "bad path"), /owner\/repo/);
  await assert.rejects(collectOverview(mockCall(), "o/r/.."), /owner\/repo/);
  const overview = await collectOverview(mockCall({ repoMeta: { ...REPO_META, description: "x".repeat(2000) }, issues: [ISSUE(1, "open", "2026-01-01", { title: "y".repeat(400) })] }), "o/r");
  assert.ok(overview.repository.description.length <= 601);
  assert.ok(overview.issues[0].title.length <= 201);
});

test("truncate is deterministic", () => {
  assert.equal(truncate("short", 10), "short");
  assert.equal(truncate("abcdefghij", 5), "abcd…");
  assert.equal(truncate(null, 5), "");
});

test("repositoryFromRemoteUrl parses HTTPS and SSH remotes only", () => {
  assert.equal(repositoryFromRemoteUrl("https://github.com/meall-tech/fleet.git"), "meall-tech/fleet");
  assert.equal(repositoryFromRemoteUrl("https://github.com/meall-tech/fleet"), "meall-tech/fleet");
  assert.equal(repositoryFromRemoteUrl("git@github.com:meall-tech/fleet.git"), "meall-tech/fleet");
  assert.equal(repositoryFromRemoteUrl("git@gitlab.com:a/b.git"), "a/b");
  assert.equal(repositoryFromRemoteUrl("https://evil.example/a/b.git"), "a/b"); // generic parser; resolveRepository filters hosts
  assert.equal(repositoryFromRemoteUrl("not a url"), null);
  assert.equal(repositoryFromRemoteUrl(null), null);
});

test("resolveRepository uses origin, falls back to the pack default", async () => {
  assert.equal(await resolveRepository(async () => "https://github.com/acme/widgets.git"), "acme/widgets");
  assert.equal(await resolveRepository(async () => "git@github.com:acme/widgets.git"), "acme/widgets");
  assert.equal(await resolveRepository(async () => { throw new Error("no origin"); }), DEFAULT_REPOSITORY);
  assert.equal(await resolveRepository(async () => "https://gitlab.com/acme/widgets.git", "fallback/repo"), "fallback/repo");
  assert.equal(await resolveRepository(async () => "https://github.com/acme/widgets.git", "fallback/repo"), "acme/widgets");
});

test("collectDetail returns item body, commentability and capped comments", async () => {
  const long = "c".repeat(COMMENT_BODY_LIMIT + 500);
  const detail = await collectDetail(mockCall({
    issues: [ISSUE(7, "open", "2026-01-01", { body: "b".repeat(9000) })],
    comments: [{ user: { login: "op" }, body: long, html_url: "https://github.com/o/r/issues/7#issuecomment-1", created_at: "2026-01-02" }],
  }), "o/r", "issue", 7);
  assert.equal(detail.status, "ok");
  assert.equal(detail.kind, "issue");
  assert.equal(detail.commentable, true);
  assert.ok(detail.body.length <= 8001);
  assert.equal(detail.comments.length, 1);
  assert.ok(detail.comments[0].body.length <= COMMENT_BODY_LIMIT + 1);
});

test("collectDetail validates inputs and marks closed items uncommentable", async () => {
  await assert.rejects(collectDetail(mockCall(), "o/r", "release", 1), /issue or pull/);
  await assert.rejects(collectDetail(mockCall(), "o/r", "issue", 0), /number/);
  await assert.rejects(collectDetail(mockCall(), "o/r", "issue", "x"), /number/);
  const closed = await collectDetail(mockCall({ issues: [ISSUE(1, "closed", "2026-01-01")] }), "o/r", "issue", 1);
  assert.equal(closed.commentable, false);
});
