// Unit tests for the GitHub panel's pure formatting helpers (issue #204).
// Non-browser node --test coverage of escaping, URL safety, state filtering,
// grouping, relative time and label colors — the seams the revamped web
// component delegates to.
import test from "node:test";
import assert from "node:assert/strict";
import {
  escapeHtml, safeGitHubUrl, link, count, shortSha, relativeTime,
  stateChip, filterRows, groupRows, nextCursor, labelColor,
} from "./format.js";

const row = (number, state, extra = {}) => ({ number, state, title: `Item ${number}`, updatedAt: "", ...extra });

test("escapeHtml escapes the full dangerous set", () => {
  assert.equal(escapeHtml(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  assert.equal(escapeHtml(undefined), "");
  assert.equal(escapeHtml(null), "");
});

test("safeGitHubUrl accepts only github.com item URLs", () => {
  assert.equal(safeGitHubUrl("https://github.com/owner/repo/issues/12"), "https://github.com/owner/repo/issues/12");
  assert.equal(safeGitHubUrl("https://github.com/owner/repo/pull/3#issuecomment-9"), "https://github.com/owner/repo/pull/3#issuecomment-9");
  assert.equal(safeGitHubUrl("https://github.com/owner/repo/commit/abc123"), "https://github.com/owner/repo/commit/abc123");
  for (const bad of ["http://github.com/owner/repo/issues/1", "https://evil.example/owner/repo/issues/1",
    "https://github.com/owner/repo/actions/1", "javascript:alert(1)", "https://github.com/own er/repo/issues/1", ""]) {
    assert.equal(safeGitHubUrl(bad), "", bad);
  }
});

test("link renders anchors only for safe URLs and plain text otherwise", () => {
  assert.match(link("https://github.com/o/r/issues/7", "hi"), /^<a href="https:\/\/github\.com\/o\/r\/issues\/7"/);
  assert.equal(link("javascript:alert(1)", "<b>"), "&lt;b&gt;");
});

test("count and shortSha format compactly", () => {
  assert.equal(count(1234), "1,234");
  assert.equal(count(undefined), "0");
  assert.equal(shortSha("abcdef1234567890"), "abcdef1");
  assert.equal(shortSha(null), "");
});

test("relativeTime degrades gracefully and buckets sanely", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  assert.equal(relativeTime("2026-01-01T12:00:30Z", now), "just now");
  assert.equal(relativeTime("2026-01-01T11:30:00Z", now), "30m ago");
  assert.equal(relativeTime("2026-01-01T08:00:00Z", now), "4h ago");
  assert.equal(relativeTime("2025-12-28T12:00:00Z", now), "4d ago");
  assert.equal(relativeTime("2025-06-01T00:00:00Z", now), "2025-06-01");
  assert.equal(relativeTime("not-a-date", now), "");
  assert.equal(relativeTime(undefined, now), "");
  assert.equal(relativeTime("", now), "");
});

test("stateChip covers open, closed, draft and unknown rows", () => {
  assert.deepEqual(stateChip(row(1, "open")), { key: "open", label: "Open", tone: "open" });
  assert.deepEqual(stateChip(row(1, "open", { draft: true })), { key: "draft", label: "Draft", tone: "draft" });
  assert.deepEqual(stateChip(row(1, "closed")), { key: "closed", label: "Closed", tone: "closed" });
  assert.deepEqual(stateChip(row(1, "weird")), { key: "unknown", label: "weird", tone: "unknown" });
  assert.deepEqual(stateChip(null), { key: "unknown", label: "unknown", tone: "unknown" });
});

test("filterRows filters by state and falls back to all rows", () => {
  const rows = [row(1, "open"), row(2, "open", { draft: true }), row(3, "closed")];
  assert.deepEqual(filterRows(rows, "open").map(r => r.number), [1, 2]);
  assert.deepEqual(filterRows(rows, "closed").map(r => r.number), [3]);
  assert.deepEqual(filterRows(rows, "draft").map(r => r.number), [2]);
  assert.deepEqual(filterRows(rows, "ready").map(r => r.number), [1]);
  assert.deepEqual(filterRows(rows, "all").length, 3);
  assert.deepEqual(filterRows(rows, undefined).length, 3);
  assert.deepEqual(filterRows(null, "open"), []);
});

test("groupRows yields one section unless the filter is all", () => {
  const rows = [row(1, "open"), row(2, "closed"), row(3, "closed"), row(4, "open", { draft: true })];
  assert.deepEqual(groupRows(rows, "open"), [{ key: "list", label: "", rows: [rows[0], rows[3]] }]);
  const sections = groupRows(rows, "all");
  assert.deepEqual(sections.map(s => s.key), ["open", "draft", "closed"]);
  assert.deepEqual(sections[0].rows.map(r => r.number), [1]);
  assert.deepEqual(sections[2].rows.map(r => r.number), [2, 3]);
  assert.equal(sections.every(s => s.label.length > 0), true);
});

test("nextCursor clamps and initializes from either direction", () => {
  assert.equal(nextCursor(-1, 1, 3), 0);
  assert.equal(nextCursor(-1, -1, 3), 2);
  assert.equal(nextCursor(0, -1, 3), 0);
  assert.equal(nextCursor(2, 1, 3), 2);
  assert.equal(nextCursor(1, 1, 3), 2);
  assert.equal(nextCursor(1, 5, 3), 2);
  assert.equal(nextCursor(0, 1, 0), -1);
});

test("labelColor is deterministic and bounded to the palette", () => {
  assert.deepEqual(labelColor("bug"), labelColor("bug"));
  assert.notDeepEqual(labelColor("bug"), labelColor("bug bug bug enhancement"));
  for (const name of ["a", "", "x".repeat(40), "ünicode"]) {
    const [bg, fg] = labelColor(name);
    assert.match(bg, /^hsl\(/);
    assert.match(fg, /^hsl\(/);
  }
});

test("commitGraph lays the chain on one lane and offsets branch tips", async () => {
  const { commitGraph } = await import("./format.js");
  const commits = [
    { sha: "c1", title: "one", parents: ["c2"], author: "a", date: "2026-01-01T00:00:00Z" },
    { sha: "c2", title: "two", parents: [], author: "", date: "" },
  ];
  const graph = commitGraph(commits, [{ name: "feature", sha: "c2" }]);
  assert.equal(graph.dots.length, 3);
  const commitDots = graph.dots.filter((dot) => dot.kind === "commit");
  assert.equal(commitDots[0].y, commitDots[1].y); // straight chain
  const branch = graph.dots.find((dot) => dot.kind === "branch");
  assert.equal(branch.branch, "feature");
  assert.notEqual(branch.y, commitDots[0].y); // tip sits on an offset lane
  assert.ok(graph.edges.some((edge) => edge.x2 > edge.x1)); // child -> older parent to the right
});

test("commitGraph skips tips outside the visible window and degrades on empty input", async () => {
  const { commitGraph } = await import("./format.js");
  assert.equal(commitGraph([], [{ name: "x", sha: "nope" }]).dots.length, 0);
  const graph = commitGraph([{ sha: "a", title: "t", parents: ["ghost"] }], []);
  assert.equal(graph.dots.length, 1);
  assert.equal(graph.edges.length, 0); // parent not visible: no phantom edge
});
