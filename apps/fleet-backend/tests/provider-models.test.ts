import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { SqliteCredentialStore } from "../src/credential-store.js";
import { Store } from "../src/store.js";
import { tempStore } from "./helpers.js";

test("configured provider models appear alongside the faux default and remain selectable", async () => {
  const t = await tempStore();
  try {
    const unauthenticated = await t.open();
    try {
      assert.deepEqual(unauthenticated.modelList.map(({ provider, id }) => ({ provider, id })), [
        { provider: "faux", id: "echo" },
      ]);
    } finally {
      await unauthenticated.close();
    }

    const credentials = new SqliteCredentialStore(join(t.options.dataDir, "auth", "credentials.sqlite"));
    await credentials.modify("openrouter", async () => ({
      type: "oauth",
      access: "test-openrouter-api-key",
      refresh: "test-refresh-token",
      expires: Date.now() + 60_000,
    }));
    credentials.close();

    const authenticated = await Store.open(t.options);
    try {
      assert.ok(authenticated.modelList.some((model) => model.provider === "faux" && model.id === "echo"));
      const openRouterModel = authenticated.modelList.find((model) => model.provider === "openrouter");
      assert.ok(openRouterModel, "credentialed OpenRouter models should be advertised");
      assert.deepEqual(authenticated.routedModel(), { provider: "faux", modelId: "echo" });
      assert.deepEqual(
        authenticated.routedModel({ provider: openRouterModel.provider, modelId: openRouterModel.id }),
        { provider: openRouterModel.provider, modelId: openRouterModel.id },
      );
      assert.deepEqual(
        authenticated.validateModel({ provider: openRouterModel.provider, modelId: openRouterModel.id }),
        { provider: openRouterModel.provider, modelId: openRouterModel.id },
      );
    } finally {
      await authenticated.close();
    }
  } finally {
    await t.cleanup();
  }
});
