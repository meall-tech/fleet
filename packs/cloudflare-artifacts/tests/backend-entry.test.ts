import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { register } from "../backend/index.js";

/** A host stub exercising registration, tools and job wiring without a live core. */
function stubHost(dataDir: string) {
  const routes = new Map();
  return {
    dataDir,
    router: { get: (path: string, handler: any) => routes.set(path, handler) },
    inputs: { ask: async () => { throw new Error("no operator input in unit test"); } },
    routes,
  };
}

test("backend entry registers tools, read-only set, jobs and the panel route", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "cfart-entry-"));
  const host = stubHost(dataDir);
  const runtime = await register(host as any);
  assert.equal(typeof runtime.session, "function");
  assert.ok(host.routes.has("/cloudflare-artifacts/board"));

  const session: any = await runtime.session({ id: "s1" });
  const extension = session.extensions[0].extension;
  const names = extension.tools.map((t: any) => t.name);
  for (const expected of ["cfart_status", "cfart_connect", "cfart_request", "cfart_repo_create", "cfart_token_issue"]) {
    assert.ok(names.includes(expected), `missing ${expected}`);
  }
  assert.deepEqual(session.readOnlyTools.sort(), ["cfart_receipt", "cfart_repo_list", "cfart_status"]);
  const jobIds = session.jobs.map((j: any) => j.definition.id);
  assert.deepEqual(jobIds, ["cf-artifacts-workspace", "cf-artifacts-diff"]);
  assert.equal(extension.tools.filter((t: any) => t.replay === "safe").length, 3);
});

test("cfart_status tool execution returns fully awaited JSON output, never [object Promise]", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "cfart-await-"));
  const host = stubHost(dataDir);
  const runtime = await register(host as any);
  const session: any = await runtime.session({ id: "s1" });
  const status = session.extensions[0].extension.tools.find((t: any) => t.name === "cfart_status");
  const result = await status.execute({}, { taskId: "t", conversationId: 1 }, { abortSignal: undefined });
  const text = result.output[0].text;
  assert.ok(!text.includes("Promise"));
  assert.deepEqual(JSON.parse(text), { provider: "cloudflare-artifacts", configured: false, namespace: "default", authentication: "Not checked; use a read request to verify permissions" });
});

test("unauthenticated high-level tools fail with a clear configuration error", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "cfart-auth-"));
  const host = stubHost(dataDir);
  const runtime = await register(host as any);
  const session: any = await runtime.session({ id: "s1" });
  const list = session.extensions[0].extension.tools.find((t: any) => t.name === "cfart_repo_list");
  await assert.rejects(() => list.execute({}, { taskId: "t", conversationId: 1 }, { abortSignal: undefined }), /cfart_connect first/);
});

test("panel route reads the board snapshot and surfaces it as the endpoint payload", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "cfart-panel-"));
  const host = stubHost(dataDir);
  await register(host as any);
  const handler = host.routes.get("/cloudflare-artifacts/board");
  let payload: any;
  const res = { json: (value: any) => { payload = value; }, };
  await handler({}, res, (error?: unknown) => { if (error) throw error; });
  assert.equal(payload.connected.configured, false);
  assert.deepEqual(payload.repos, []);
});
