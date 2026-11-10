import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rm } from "node:fs/promises";
import { test } from "node:test";
import { SqliteCredentialStore } from "../src/credential-store.js";

test("Codex OAuth credentials persist privately and can be revoked", async () => {
  const root = mkdtempSync(join(tmpdir(), "fleet-auth-"));
  const path = join(root, "auth", "credentials.sqlite");
  let store = new SqliteCredentialStore(path);
  try {
    const credential = { type: "oauth" as const, access: "access-token", refresh: "refresh-token", expires: Date.now() + 60_000 };
    await store.modify("openai-codex", async (current) => {
      assert.equal(current, undefined);
      return credential;
    });
    assert.deepEqual(await store.list(), [{ providerId: "openai-codex", type: "oauth" }]);
    assert.deepEqual(await store.read("openai-codex"), credential);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    store.close();

    store = new SqliteCredentialStore(path);
    assert.deepEqual(await store.read("openai-codex"), credential);
    await store.delete("openai-codex");
    assert.equal(await store.read("openai-codex"), undefined);
    assert.deepEqual(await store.list(), []);
  } finally {
    store.close();
    chmodSync(root, 0o700);
    await rm(root, { recursive: true, force: true });
  }
});
