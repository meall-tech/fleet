import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DpiClient } from "../../fleet-sdk/src/client.js";
import { bootServer, faux, newToken, tempStore } from "./helpers.js";

test("pending pack review is delivered once across request retry, core restart and intentional agent reset", async () => {
  const temp = await tempStore();
  const token = newToken();
  const server = await bootServer({ home: join(temp.root, "home"), startDirs: temp.work, token });
  try {
    const client = new DpiClient(server.base, token);
    const session = await client.createSession({ name: "Review delivery", cwd: temp.work, model: faux });
    const agent = client.agent(session.id, "main");
    const source = join(temp.work, "pack-source");
    await mkdir(source);
    await writeFile(join(source, "fleet-pack.json"), JSON.stringify({
      schemaVersion: 1, id: "review-delivery", version: "1.0.0", title: "Review delivery",
      description: "Manifest-only proposal used to exercise durable review delivery.", activation: "core", installed: true,
      compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "1.0.3" }, access: [],
      components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] },
    }));
    execFileSync("zip", ["-q", join(temp.work, "pack.zip"), "fleet-pack.json"], { cwd: source });
    const input = { path: "pack.zip", activate: false, runtimeValidation: false };
    const options = { idempotencyKey: "review-delivery-retry" };
    const first = await agent.proposePack(input, options);
    assert.equal(first.status, "pending");
    assert.equal((await agent.proposePack(input, options)).id, first.id);
    const reviews = async (scope: "all" | "active" = "all") =>
      (await agent.entries({ scope })).items.filter((entry) => entry.kind === "fleet.pack-review");
    assert.equal((await reviews()).length, 1);
    assert.equal((await reviews())[0]?.data && ((await reviews())[0].data as { proposalId: string }).proposalId, first.id);

    await server.stop();
    await server.start();
    assert.equal((await client.packProposal(first.id)).status, "pending");
    assert.equal((await reviews()).length, 1, "restart repairs missing receipts, not duplicate events");

    await agent.reset("Intentional clean conversation");
    assert.equal((await reviews("active")).length, 0);
    await server.stop();
    await server.start();
    assert.equal((await reviews("active")).length, 0, "receipt survives reset; old review cards are not resurrected");
    assert.equal((await client.packProposal(first.id)).status, "pending", "operator inbox retains the original request");
    const declined = await client.decidePackProposal(first.id, { approved: false, note: "Starting a fresh conversation" });
    assert.equal(declined.status, "declined");
    assert.equal((await client.packs()).some((pack) => pack.id === "review-delivery"), false);
  } finally {
    await server.stop();
    await temp.cleanup();
  }
});
