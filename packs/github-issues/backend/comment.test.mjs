import { test } from "node:test";
import assert from "node:assert/strict";
import { commentMarker, commentBody, findComment, validateCommentInput, postPanelComment } from "./comment.mjs";

const KEY = "panel-abc123";
const OPEN = { number: 7, state: "open" };

function mockCall({ target = OPEN, comments = [], failPost = false } = {}) {
  let posts = 0;
  const state = { posts };
  const call = async (args) => {
    const post = args[3] === "--method";
    const path = post ? args[5] : args[3];
    if (path === "repos/o/r/issues/7") return target;
    if (path === "repos/o/r/issues/7/comments?per_page=100") return comments;
    if (post && path === "repos/o/r/issues/7/comments") {
      state.posts += 1;
      comments.push({ body: args[7].replace("body=", ""), html_url: `https://github.com/o/r/issues/7#issuecomment-${state.posts}` });
      if (failPost) throw new Error("network down"); // GitHub accepted it; the response failed
      return { html_url: `https://github.com/o/r/issues/7#issuecomment-${state.posts}` };
    }
    throw new Error(`unexpected call: ${path}`);
  };
  return { call, state };
}

test("commentMarker and commentBody embed the key and stay capped", () => {
  assert.equal(commentMarker(KEY), `<!-- fleet-panel-comment:${KEY} -->`);
  const body = commentBody("hello", KEY);
  assert.ok(body.includes("hello") && body.endsWith(commentMarker(KEY)));
  const huge = "x".repeat(70000);
  const capped = commentBody(huge, KEY);
  assert.ok(capped.length < 58100);
  assert.ok(capped.endsWith(commentMarker(KEY)), "marker survives truncation");
  assert.throws(() => commentBody("   ", KEY), /empty/);
});

test("findComment matches only the exact marker key", () => {
  const comments = [{ body: `text\n\n${commentMarker("other-key")}` }, { body: "plain" }];
  assert.equal(findComment(comments, commentMarker(KEY)), undefined);
  assert.equal(findComment(comments, commentMarker("other-key")).body.includes("other-key"), true);
  assert.equal(findComment(undefined, commentMarker(KEY)), undefined);
});

test("validateCommentInput rejects bad repo, number, body and key before any write", () => {
  assert.throws(() => validateCommentInput({ repository: "bad", number: 1, body: "x", idempotencyKey: KEY }), /owner\/repo/);
  assert.throws(() => validateCommentInput({ repository: "o/r", number: 0, body: "x", idempotencyKey: KEY }), /number/);
  assert.throws(() => validateCommentInput({ repository: "o/r", number: 1, body: "", idempotencyKey: KEY }), /empty/);
  assert.throws(() => validateCommentInput({ repository: "o/r", number: 1, body: "x", idempotencyKey: "short" }), /idempotency/);
  validateCommentInput({ repository: "o/r", number: 1, body: "x", idempotencyKey: KEY });
});

test("postPanelComment posts once and returns the confirmed URL", async () => {
  const { call, state } = mockCall();
  const result = await postPanelComment(call, { repository: "o/r", number: 7, body: "From Fleet", idempotencyKey: KEY });
  assert.equal(result.posted, true);
  assert.ok(result.url.startsWith("https://github.com/o/r/issues/7#issuecomment-"));
  assert.equal(state.posts, 1);
});

test("postPanelComment deduplicates: an existing marker prevents a second POST", async () => {
  const { call, state } = mockCall({ comments: [{ body: `earlier\n\n${commentMarker(KEY)}`, html_url: "https://github.com/o/r/issues/7#issuecomment-1" }] });
  const result = await postPanelComment(call, { repository: "o/r", number: 7, body: "From Fleet", idempotencyKey: KEY });
  assert.deepEqual(result, { posted: false, url: "https://github.com/o/r/issues/7#issuecomment-1" });
  assert.equal(state.posts, 0);
});

test("postPanelComment recovers the receipt when the POST response fails", async () => {
  const { call, state } = mockCall({ failPost: true });
  const result = await postPanelComment(call, { repository: "o/r", number: 7, body: "From Fleet", idempotencyKey: KEY });
  assert.equal(result.posted, true, "recovered receipt counts as posted");
  assert.equal(state.posts, 1);
});

test("postPanelComment rejects closed or missing targets", async () => {
  const closed = mockCall({ target: { number: 7, state: "closed" } });
  await assert.rejects(postPanelComment(closed.call, { repository: "o/r", number: 7, body: "x", idempotencyKey: KEY }), /not open/);
  const missing = mockCall({ target: { message: "Not Found" } });
  await assert.rejects(postPanelComment(missing.call, { repository: "o/r", number: 7, body: "x", idempotencyKey: KEY }), /not found/);
});

test("postPanelComment fails honestly when the post truly failed", async () => {
  const { call, state } = mockCall({ failPost: true });
  // Make the recovery read also return nothing posted.
  const failing = async (args) => {
    const path = args[3];
    if (path === "repos/o/r/issues/7") return OPEN;
    if (path?.startsWith("repos/o/r/issues/7/comments?")) return [];
    throw new Error("network down");
  };
  await assert.rejects(postPanelComment(failing, { repository: "o/r", number: 7, body: "x", idempotencyKey: KEY }), /not be confirmed/);
  assert.equal(state.posts, 0);
});
