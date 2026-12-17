import assert from "node:assert/strict";
import { test } from "node:test";
import { repoList, repoCreate, repoImport, repoFork, tokenIssue, repoDelete } from "../backend/tools.js";

const account = "a".repeat(32);
const base = `/client/v4/accounts/${account}/artifacts/namespaces/default`;

test("repo_list maps to GET /repos with bounded pagination parameters", () => {
  const plan = repoList({ account_id: account, limit: 20, search: "agent" });
  assert.equal(plan.method, "GET");
  assert.equal(plan.path, `${base}/repos?limit=20&search=agent`);
  assert.match(plan.request_id, /^cfart-[0-9a-f]{24}$/);
});

test("repo_create maps to POST /repos with the documented body", () => {
  const plan = repoCreate({ account_id: account, name: "starter", description: "d", default_branch: "main", read_only: false });
  assert.equal(plan.method, "POST");
  assert.equal(plan.path, `${base}/repos`);
  assert.deepEqual(JSON.parse(plan.body!), { name: "starter", description: "d", default_branch: "main", read_only: false });
  assert.match(plan.expected_result, /remote URL and a short-lived token/);
});

test("repo_import maps to POST /repos/:name/import and rejects non-HTTPS remotes", () => {
  const plan = repoImport({ account_id: account, name: "mirror", url: "https://github.com/facebook/react", branch: "main", depth: 100 });
  assert.equal(plan.method, "POST");
  assert.equal(plan.path, `${base}/repos/mirror/import`);
  assert.deepEqual(JSON.parse(plan.body!), { url: "https://github.com/facebook/react", branch: "main", depth: 100 });
  assert.throws(() => repoImport({ account_id: account, name: "mirror", url: "http://insecure.example/r" }), /HTTPS/);
});

test("repo_fork maps to POST /repos/:name/fork", () => {
  const plan = repoFork({ account_id: account, name: "baseline", fork_name: "workspace-x", read_only: false, default_branch_only: true });
  assert.equal(plan.method, "POST");
  assert.equal(plan.path, `${base}/repos/baseline/fork`);
  assert.deepEqual(JSON.parse(plan.body!), { name: "workspace-x", read_only: false, default_branch_only: true });
});

test("token_issue maps to POST /tokens with scope and ttl validation", () => {
  const plan = tokenIssue({ account_id: account, repo: "starter", scope: "read", ttl: 600 });
  assert.equal(plan.method, "POST");
  assert.equal(plan.path, `${base}/tokens`);
  assert.deepEqual(JSON.parse(plan.body!), { repo: "starter", scope: "read", ttl: 600 });
  assert.throws(() => tokenIssue({ account_id: account, repo: "starter", scope: "admin" } as any), /read or write/);
  assert.throws(() => tokenIssue({ account_id: account, repo: "starter", ttl: 10 }), /60\.\.31536000/);
});

test("repo_delete maps to DELETE /repos/:name and warns it is destructive", () => {
  const plan = repoDelete({ account_id: account, name: "starter" });
  assert.equal(plan.method, "DELETE");
  assert.equal(plan.path, `${base}/repos/starter`);
  assert.match(plan.action_summary, /destructive/);
});

test("identical arguments produce a stable request_id; changed arguments produce a new one", () => {
  const a = repoCreate({ account_id: account, name: "same" });
  const b = repoCreate({ account_id: account, name: "same" });
  const c = repoCreate({ account_id: account, name: "other" });
  assert.equal(a.request_id, b.request_id);
  assert.notEqual(a.request_id, c.request_id);
});

test("token_issue nonce is mint-fresh: new request_id per run, HTTP body unchanged", () => {
  const run1 = tokenIssue({ account_id: account, repo: "fork", scope: "read", ttl: 600, nonce: "diff-task-1-fork" });
  const run2 = tokenIssue({ account_id: account, repo: "fork", scope: "read", ttl: 600, nonce: "diff-task-2-fork" });
  const plain = tokenIssue({ account_id: account, repo: "fork", scope: "read", ttl: 600 });
  assert.notEqual(run1.request_id, run2.request_id);
  assert.notEqual(run1.request_id, plain.request_id);
  assert.deepEqual(JSON.parse(run1.body!), JSON.parse(run2.body!));
  assert.deepEqual(JSON.parse(run1.body!), { repo: "fork", scope: "read", ttl: 600 });
});

test("request_id stays within the receipt charset", () => {
  for (const plan of [
    repoList({ account_id: account }),
    repoCreate({ account_id: account, name: "x" }),
    repoDelete({ account_id: account, name: "x" }),
  ]) assert.match(plan.request_id, /^[A-Za-z0-9_-]{1,100}$/);
});

test("regression (issue #160): plans are plain awaited values, never promises or [object Promise]", async () => {
  const plan = repoCreate({ account_id: account, name: "r" }) as any;
  assert.ok(!(plan instanceof Promise));
  assert.equal(String(plan), String(plan)); // Stringifying twice must be identical, not [object Promise] second time
  assert.ok(!JSON.stringify(plan).includes("Promise"));
});
