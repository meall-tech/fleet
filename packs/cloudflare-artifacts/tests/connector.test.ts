import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createConnector, boundedResponse, redact, validateCredential, safeId, prepare, envelopeErrors, DEFAULT_NAMESPACE } from "../backend/connector.js";
import { tokenIssue } from "../backend/tools.js";

function tempDir() {
  return mkdtemp(path.join(tmpdir(), "cfart-connector-"));
}

const mockAsk = (secret: string, approval = "Approve this request") => async (spec: { secret?: boolean }) => (spec?.secret ? secret : approval);

test("credential validation accepts a well-formed Cloudflare API token and rejects repo tokens", () => {
  validateCredential("a".repeat(40));
  assert.throws(() => validateCredential("art_v2_0123456789abcdef0123456789abcdef"), /repo-scoped git token/);
  assert.throws(() => validateCredential("short"), /Invalid credential format/);
  assert.throws(() => validateCredential("has space in it"), /Invalid credential format/);
});

test("redaction strips JWT-like and art_v2_ tokens and sensitive keys", () => {
  const out = redact({
    token: "art_v2_0123456789abcdef0123456789abcdef",
    nested: { api_key: "k", text: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c" },
  }, ["sekret"]);
  const json = JSON.stringify(out);
  assert.ok(!json.includes("art_v2_"));
  assert.ok(!json.includes("eyJ"));
  assert.ok(json.includes("[REDACTED]"));
  assert.ok(!JSON.stringify(redact("value sekret value", ["sekret"])).includes("sekret"));
});

test("boundedResponse rejects responses over 96 KiB instead of truncating silently", async () => {
  const small = new Response("x".repeat(10));
  assert.equal(await boundedResponse(small), "x".repeat(10));
  const huge = new Response("y".repeat(96 * 1024 + 1));
  await assert.rejects(() => boundedResponse(huge), /96 KiB/);
});

test("safeId enforces a strict request_id charset", () => {
  safeId("cfart-abc_123");
  assert.throws(() => safeId("bad id"), /request_id/);
  assert.throws(() => safeId(""), /request_id/);
});

test("prepare enforces the verified Artifacts path prefix and rejects traversal", () => {
  const account = "a".repeat(32);
  const ok = prepare({ path: `/client/v4/accounts/${account}/artifacts/namespaces/default/repos`, account_id: account, write: false }, { accountId: account });
  assert.equal(ok.method, "GET");
  assert.equal(ok.url, `https://api.cloudflare.com/client/v4/accounts/${account}/artifacts/namespaces/default/repos`);
  assert.throws(() => prepare({ path: `/client/v4/accounts/${"b".repeat(32)}/artifacts/repos`, account_id: account }, { accountId: account }), /Artifacts paths must start/);
  assert.throws(() => prepare({ path: `/client/v4/accounts/${account}/artifacts/namespaces/../repos`, account_id: account }, { accountId: account }), /traversal/);
  assert.throws(() => prepare({ path: `/client/v4/accounts/${"b".repeat(32)}/artifacts/repos?x=1`, account_id: account }, { accountId: account }), /Artifacts paths must start/);
  assert.throws(() => prepare({ path: `/client/v4/accounts/${account}/artifacts/namespaces/default/repos?token=x`, account_id: account }, { accountId: account }), /credentials in URL query/);
  assert.throws(() => prepare({ path: `/client/v4/accounts/${account}/artifacts/repos`, method: "TRACE", account_id: account, write: true, request_id: "x" }, { accountId: account }), /Unsupported HTTP method/);
});

test("receipt lifecycle in_flight -> completed reuses the receipt; uncertain never auto-resends", async () => {
  const dataDir = await tempDir();
  let calls = 0;
  const transport: typeof fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ result: { id: "repo_1", token: "art_v2_x" }, success: true, errors: [], messages: [] }), { status: 201 });
  };
  const connector = createConnector({ dataDir, ask: mockAsk("b".repeat(40)), transport });
  await connector.connect({ account_id: "b".repeat(32) });

  const args = { path: `/client/v4/accounts/${"b".repeat(32)}/artifacts/namespaces/default/repos`, method: "POST", body: '{"name":"r1"}', request_id: "op-1", write: true };
  const first: any = await connector.request(args, undefined, true);
  assert.equal(first.ok, true);
  assert.equal(first.status, 201);
  assert.equal(first.receipt, "op-1");
  assert.equal(calls, 1);

  // Same request_id, same bytes: reused, no second network call.
  const reused: any = await connector.request(args, undefined, true);
  assert.equal(reused.receipt_reused, true);
  assert.equal(calls, 1);

  // Different bytes under the same request_id are rejected.
  await assert.rejects(() => connector.request({ ...args, body: '{"name":"r2"}' }, undefined, true), /different request bytes/);

  // Uncertain path: transport failure records an uncertain receipt and refuses a resend.
  const failing = createConnector({ dataDir, ask: mockAsk("b".repeat(40)), transport: async () => { throw new Error("network down"); } });
  await failing.connect({ account_id: "c".repeat(32) });
  await assert.rejects(() => failing.request({ path: `/client/v4/accounts/${"c".repeat(32)}/artifacts/namespaces/default/repos`, method: "POST", body: '{"name":"r"}', request_id: "op-2" }, undefined, true), /uncertain/);
  const receipt = await failing.receipt("op-2");
  assert.equal(receipt.state, "uncertain");
  await assert.rejects(() => failing.request({ path: `/client/v4/accounts/${"c".repeat(32)}/artifacts/namespaces/default/repos`, method: "POST", body: '{"name":"r"}', request_id: "op-2" }, undefined, true), /may have executed/);
});

test("operator decline means no API request and no receipt", async () => {
  const dataDir = await tempDir();
  const connector = createConnector({ dataDir, ask: mockAsk("d".repeat(40), "Cancel"), transport: async () => new Response("{}", { status: 200 }) });
  await connector.connect({ account_id: "d".repeat(32) });
  await assert.rejects(() => connector.request({ path: `/client/v4/accounts/${"d".repeat(32)}/artifacts/namespaces/default/repos`, method: "POST", body: '{"name":"r"}', request_id: "op-3" }, undefined, true), /declined/);
  const receipt = await connector.receipt("op-3");
  assert.equal(receipt.state, "not_found");
});

test("error responses surface the provider message and real HTTP status", async () => {
  const dataDir = await tempDir();
  const connector = createConnector({ dataDir, ask: mockAsk("b".repeat(40)), transport: async () =>
    new Response(JSON.stringify({ result: null, success: false, errors: [{ code: 10000, message: "Artifacts repo not found" }], messages: [] }), { status: 404 }) });
  await connector.connect({ account_id: "e".repeat(32) });
  const result: any = await connector.request({ path: `/client/v4/accounts/${"e".repeat(32)}/artifacts/namespaces/default/repos/nope`, method: "POST", body: '{"name":"r"}', request_id: "op-4" }, undefined, true);
  assert.equal(result.ok, false);
  assert.equal(result.status, 404);
  assert.equal(result.provider_error, "Artifacts repo not found");
});

test("connect stores an owner-only 0600 credential file outside the workspace", async () => {
  const dataDir = await tempDir();
  const connector = createConnector({ dataDir, ask: mockAsk("  " + "f".repeat(45) + "  ") });
  const result = await connector.connect({ account_id: "0".repeat(32), namespace: "team" });
  assert.equal(result.configured, true);
  const file = path.join(dataDir, "connector/credentials/credential.json");
  const info = await stat(file);
  assert.equal(info.mode & 0o777, 0o600);
  const stored = JSON.parse(await readFile(file, "utf8"));
  assert.equal(stored.accountId, "0".repeat(32));
  assert.equal(stored.namespace, "team");
  // Plaintext secret is stored but never returned in tool results.
  assert.equal(JSON.stringify(result).includes(stored.secret), false);
});

test("status reports configured without authenticating or exposing secrets", async () => {
  const dataDir = await tempDir();
  const connector = createConnector({ dataDir, ask: mockAsk("g".repeat(40)) });
  const before = await connector.status({});
  assert.equal(before.configured, false);
  assert.equal(before.namespace, DEFAULT_NAMESPACE);
  await connector.connect({ account_id: "1".repeat(32) });
  const after = await connector.status({});
  assert.equal(after.configured, true);
  assert.equal(after.accountId, "1".repeat(32));
  assert.equal(JSON.stringify(after).includes("1".repeat(40)), false);
});

test("directory permission enforcement fails loudly on a group/world-readable store", async () => {
  const dataDir = await tempDir();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(path.join(dataDir, "connector"), { mode: 0o755 });
  const connector = createConnector({ dataDir, ask: mockAsk("h".repeat(40)) });
  await assert.rejects(() => connector.status({}), /owner-only directory/);
});

test("corrupt private files fail loudly instead of resetting credentials", async () => {
  const dataDir = await tempDir();
  const connector = createConnector({ dataDir, ask: mockAsk("i".repeat(40)) });
  await connector.connect({ account_id: "2".repeat(32) });
  await writeFile(path.join(dataDir, "connector/credentials/credential.json"), "{not json");
  await assert.rejects(() => connector.status({}), /corrupt/);
});

test("envelopeErrors extracts the Cloudflare v4 error message", () => {
  assert.equal(envelopeErrors({ errors: [{ code: 10200, message: "File not found" }] }), "File not found");
  assert.equal(envelopeErrors({}), "request failed");
});

test("readdir sanity: receipts live in pack-private storage only", async () => {
  const dataDir = await tempDir();
  const connector = createConnector({ dataDir, ask: mockAsk("b".repeat(40)), transport: async () => new Response("{}", { status: 200 }) });
  await connector.connect({ account_id: "3".repeat(32) });
  await connector.request({ path: `/client/v4/accounts/${"3".repeat(32)}/artifacts/namespaces/default/repos`, method: "POST", body: '{"name":"r"}', request_id: "op-5" }, undefined, true);
  const receipts = await readdir(path.join(dataDir, "connector/receipts"));
  assert.deepEqual(receipts, ["op-5.json"]);
});

test("second diff run with a stale completed receipt obtains a fresh token via a mint-fresh nonce", async () => {
  const dataDir = await tempDir();
  let calls = 0;
  const transport: typeof fetch = async (_url, init) => {
    calls++;
    const body = JSON.parse(String((init as any).body));
    return new Response(JSON.stringify({ result: { id: `tok_${calls}`, token: `art_v2_fresh_${calls}` }, success: true, errors: [], messages: [] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const connector = createConnector({ dataDir, ask: mockAsk("j".repeat(40)), transport });
  await connector.connect({ account_id: "c".repeat(32) });
  const account = "c".repeat(32);

  // Simulate two runs of the cf-artifacts-diff mint path for the same repo.
  const mint = async (nonce: string) => {
    const plan = tokenIssue({ account_id: account, namespace: "default", repo: "fork", scope: "read", ttl: 600, nonce });
    const minted: any = await connector.request({ ...plan, write: true }, undefined, true, { rawToken: true });
    if (!minted.ok) throw new Error(`Read-token mint failed (HTTP ${minted.status})`);
    return String(minted.token);
  };

  const run1Token = await mint("diff-task-1-fork");
  assert.equal(run1Token, "art_v2_fresh_1");
  assert.equal(calls, 1);

  // A stale completed receipt for the first request exists; the second run's
  // mint-fresh request_id must NOT replay it and must hit the provider again.
  const run2Token = await mint("diff-task-2-fork");
  assert.equal(run2Token, "art_v2_fresh_2");
  assert.equal(calls, 2);
  assert.notEqual(run1Token, run2Token);

  // Receipts stay redacted: neither request nor stored receipt leaks the raw token.
  const files = await readdir(path.join(dataDir, "connector/receipts"));
  for (const f of files) {
    const receipt = await readFile(path.join(dataDir, "connector/receipts", f), "utf8");
    assert.ok(!receipt.includes("art_v2_fresh"), "raw token leaked into receipt");
  }
});
