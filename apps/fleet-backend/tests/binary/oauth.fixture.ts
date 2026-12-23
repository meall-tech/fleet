// Compiled by oauth.test.ts. Import the production Store so the binary must
// use Fleet's real provider registration, auth resolution, and SQLite storage.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OAuthCredential } from "@earendil-works/pi-ai";
import { SqliteCredentialStore } from "../../src/credential-store.js";
import { Store } from "../../src/store.js";

const scenario = process.argv[2];
assert.ok(process.versions.bun, "the regression must run inside the compiled Bun binary");
const root = await mkdtemp(join(tmpdir(), "fleet-oauth-data-"));
const dataDir = join(root, "data");
const credentialPath = join(dataDir, "auth", "credentials.sqlite");
const original: OAuthCredential = {
  type: "oauth",
  access: "old-access",
  refresh: "old-refresh",
  expires: Date.now() + (scenario === "fresh" ? 3_600_000 : scenario === "near-expiry" ? 60_000 : -60_000),
};
// Only the OAuth endpoint is substituted. The real provider parses the token,
// derives request auth and persists the rotated credential under its real lock.
const payload = Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: "binary-test-account" },
})).toString("base64");
const access = `header.${payload}.signature`;
let requests = 0;
let failRefresh = scenario === "failed-refresh";
globalThis.fetch = async (input, init) => {
  requests++;
  const url = input instanceof Request ? input.url : String(input);
  assert.equal(init?.method, "POST");
  if (scenario === "login") {
    assert.equal(url, "https://auth.openai.com/api/accounts/deviceauth/usercode");
    assert.ok(JSON.parse(String(init?.body)).client_id);
    return new Response("offline login rejection", { status: 503 });
  }
  assert.equal(url, "https://auth.openai.com/oauth/token");
  const form = new URLSearchParams(String(init?.body));
  assert.equal(form.get("grant_type"), "refresh_token");
  assert.equal(form.get("refresh_token"), original.refresh);
  if (failRefresh) return new Response("offline refresh rejection", { status: 401 });
  return Response.json({ access_token: access, refresh_token: "rotated-refresh", expires_in: 3600 });
};

let store: Store | undefined;
const credentials = new SqliteCredentialStore(credentialPath);
try {
  if (scenario !== "login") await credentials.modify("openai-codex", async () => original);
  store = await Store.open({ dataDir, startDirs: [join(root, "work")], name: "oauth-binary", provider: "openai-codex" });
  if (scenario === "login") {
    await assert.rejects(store.models.login("openai-codex", "oauth", {
      signal: AbortSignal.timeout(5_000),
      prompt: async () => "device_code",
      notify: () => {},
    }), /OpenAI Codex device code request failed with status 503: offline login rejection/);
    assert.equal(requests, 1);
    assert.equal(await credentials.read("openai-codex"), undefined);
  } else {
    if (failRefresh) {
      await assert.rejects(store.models.getAuth("openai-codex"), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /OAuth refresh failed for openai-codex/);
        assert.ok(error.cause instanceof Error);
        assert.match(error.cause.message, /OpenAI Codex token refresh failed \(401\): offline refresh rejection/);
        return true;
      });
      assert.deepEqual(await credentials.read("openai-codex"), original, "failed refresh must preserve the credential for retry");
      failRefresh = false;
    }
    const auth = await store.models.getAuth("openai-codex");
    assert.equal(auth?.auth.apiKey, scenario === "fresh" ? original.access : access);
    if (scenario === "fresh") {
      assert.equal(requests, 0, "valid tokens must not refresh");
      assert.deepEqual(await credentials.read("openai-codex"), original);
    } else {
      const saved = await credentials.read("openai-codex");
      assert.ok(saved?.type === "oauth");
      assert.equal(saved?.access, access);
      assert.equal(saved?.refresh, "rotated-refresh");
      assert.equal(saved?.accountId, "binary-test-account");
      assert.ok(typeof saved?.expires === "number" && saved.expires > Date.now() + 3_500_000);
      assert.equal(requests, scenario === "failed-refresh" ? 2 : 1);
      // A second request uses the new token without another refresh.
      assert.deepEqual(await store.models.getAuth("openai-codex"), auth);
      assert.equal(requests, scenario === "failed-refresh" ? 2 : 1);
    }
  }
} finally {
  await store?.close();
  credentials.close();
  await rm(root, { recursive: true, force: true });
}
