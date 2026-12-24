// Unit tests for the GitHub panel's document-read helper (issue #200).
// Non-browser coverage: the store and fetch/store logic run in plain node with
// a mocked fetch, exercising success, failure, abort and error-scoping paths
// that the custom element delegates to this module.
import test from "node:test";
import assert from "node:assert/strict";
import { OVERVIEW_KIND, DETAIL_KIND, createDocsStore, parseDocResponse, readDoc } from "./docs.js";

const ok = (kind, value) => ({ ok: true, status: 200, json: async () => ({ kind, value }) });
const notFound = (message) => ({ ok: false, status: 404, json: async () => ({ error: { message } }) });

test("createDocsStore starts with an honest empty state", () => {
  const store = createDocsStore();
  assert.equal(store.overview, null);
  assert.equal(store.detail, null);
  assert.equal(store.error, "");
  assert.equal(store.detailError, "");
});

test("parseDocResponse validates kind and value", () => {
  assert.deepEqual(parseDocResponse(OVERVIEW_KIND, { kind: OVERVIEW_KIND, value: { ready: true } }), { ready: true });
  assert.throws(() => parseDocResponse(OVERVIEW_KIND, { kind: DETAIL_KIND, value: {} }), /kind mismatch/);
  assert.throws(() => parseDocResponse(OVERVIEW_KIND, { kind: OVERVIEW_KIND }), /missing a value/);
  assert.throws(() => parseDocResponse(OVERVIEW_KIND, null), /Malformed/);
  assert.throws(() => parseDocResponse(OVERVIEW_KIND, [1]), /Malformed/);
});

test("apply stores overview values and clears the top-level error", () => {
  const store = createDocsStore();
  store.error = "stale error";
  store.apply(OVERVIEW_KIND, { ready: true, counts: { issuesOpen: 1 } });
  assert.deepEqual(store.overview, { ready: true, counts: { issuesOpen: 1 } });
  assert.equal(store.error, "");
});

test("apply stores detail values and clears only the detail error", () => {
  const store = createDocsStore();
  store.detailError = "details unavailable: HTTP 404";
  store.error = "overview unavailable: HTTP 500";
  store.apply(DETAIL_KIND, { ready: true, number: 3, comments: [] });
  assert.equal(store.detail?.number, 3);
  assert.equal(store.detailError, "");
  // A healthy detail must not blank the overview's own error.
  assert.equal(store.error, "overview unavailable: HTTP 500");
});

test("apply rejects unknown kinds", () => {
  const store = createDocsStore();
  assert.throws(() => store.apply("fleet-project-github-issues.github-other", {}), /Unknown document kind/);
});

test("fail scopes errors by kind: overview top level, detail scoped", () => {
  const store = createDocsStore();
  store.fail(OVERVIEW_KIND, "HTTP 503");
  assert.equal(store.error, "github-overview unavailable: HTTP 503");
  assert.equal(store.detailError, "");
  store.fail(DETAIL_KIND, "HTTP 404");
  assert.equal(store.detailError, "github-detail unavailable: HTTP 404");
  assert.equal(store.error, "github-overview unavailable: HTTP 503");
});

test("missingSelection writes an actionable error", () => {
  const store = createDocsStore();
  store.missingSelection();
  assert.match(store.error, /Select an agent/);
});

test("readDoc applies a successful response", async () => {
  const store = createDocsStore();
  const fetchImpl = async (url, init) => {
    assert.match(url, /\/docs\/fleet-project-github-issues\.github-overview$/);
    assert.equal(init.credentials, "same-origin");
    return ok(OVERVIEW_KIND, { ready: true, repository: { name: "meall-tech/fleet" } });
  };
  const changed = await readDoc(store, OVERVIEW_KIND, fetchImpl, "/docs/fleet-project-github-issues.github-overview");
  assert.equal(changed, true);
  assert.equal(store.overview.repository.name, "meall-tech/fleet");
  assert.equal(store.error, "");
});

test("readDoc maps non-ok responses to a scoped failure", async () => {
  const store = createDocsStore();
  const changed = await readDoc(store, DETAIL_KIND, async () => notFound("document not found"), `/docs/${DETAIL_KIND}`);
  assert.equal(changed, false);
  assert.equal(store.detailError, "github-detail unavailable: document not found");
  assert.equal(store.error, "");
});

test("readDoc maps a malformed successful body to a failure", async () => {
  const store = createDocsStore();
  const changed = await readDoc(store, OVERVIEW_KIND, async () => ({ ok: true, status: 200, json: async () => ({ kind: "wrong", value: 1 }) }), "/docs/x");
  assert.equal(changed, false);
  assert.match(store.error, /kind mismatch/);
});

test("readDoc leaves both errors untouched on an aborted fetch", async () => {
  const store = createDocsStore();
  store.error = "previous";
  store.detailError = "previous detail";
  const signal = { aborted: true };
  const changed = await readDoc(store, OVERVIEW_KIND, async () => { const e = new Error("The operation was aborted"); e.name = "AbortError"; throw e; }, "/docs/x", { signal });
  assert.equal(changed, false);
  assert.equal(store.error, "previous");
  assert.equal(store.detailError, "previous detail");
});

test("readDoc reports non-abort network failures", async () => {
  const store = createDocsStore();
  const changed = await readDoc(store, OVERVIEW_KIND, async () => { throw new Error("network down"); }, "/docs/x");
  assert.equal(changed, false);
  assert.equal(store.error, "github-overview unavailable: network down");
});

test("sequential overview + detail reads mirror the panel's poll order", async () => {
  const store = createDocsStore();
  const responses = {
    [OVERVIEW_KIND]: ok(OVERVIEW_KIND, { ready: false }),
    [DETAIL_KIND]: notFound("no detail yet"),
  };
  const fetchImpl = (url) => responses[url.split("/docs/")[1]];
  await readDoc(store, OVERVIEW_KIND, fetchImpl, `/docs/${OVERVIEW_KIND}`);
  await readDoc(store, DETAIL_KIND, fetchImpl, `/docs/${DETAIL_KIND}`);
  assert.deepEqual(store.overview, { ready: false });
  assert.equal(store.overview, store.overview);
  assert.equal(store.detail, null);
  assert.match(store.detailError, /no detail yet/);
  assert.equal(store.error, "");
});
