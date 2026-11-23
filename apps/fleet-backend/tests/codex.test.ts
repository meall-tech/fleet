import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { SqliteCredentialStore } from "../src/credential-store.js";
import { Store } from "../src/store.js";
import { tempStore } from "./helpers.js";

test("Codex provider lists subscription models only after OAuth credentials exist", async () => {
  const t = await tempStore();
  const options = { ...t.options, provider: "openai-codex" as const };
  try {
    const unauthenticated = await Store.open(options);
    try {
      assert.deepEqual(unauthenticated.modelList, []);
    } finally {
      await unauthenticated.close();
    }

    const credentials = new SqliteCredentialStore(join(options.dataDir, "auth", "credentials.sqlite"));
    await credentials.modify("openai-codex", async () => ({
      type: "oauth",
      access: "test-access-token",
      refresh: "test-refresh-token",
      expires: Date.now() + 60_000,
    }));
    credentials.close();

    const authenticated = await Store.open(options);
    try {
      const model = authenticated.modelList.find(model => model.provider === "openai-codex");
      assert.ok(model, "OAuth credentials make the current subscription catalog available");
      assert.deepEqual(authenticated.validateModel({ provider: model.provider, modelId: model.id }), {
        provider: model.provider,
        modelId: model.id,
      });
      const routed = authenticated.routedModel({ provider: "faux", modelId: "echo" });
      assert.equal(routed.provider, "openai-codex");
      assert.ok(authenticated.modelList.some(model => model.provider === routed.provider && model.id === routed.modelId),
        "the default route must select an advertised model, not a retired catalog ID");
    } finally {
      await authenticated.close();
    }
  } finally {
    await t.cleanup();
  }
});
