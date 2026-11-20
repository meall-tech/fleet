import { test } from "node:test";
import assert from "node:assert/strict";
import type { PackProposal } from "../../fleet-sdk/src/pack-workflow.js";
import { decidePackProposal, getPackProposal, listPackProposals, proposalUrl } from "../apps/fleet-web-fe/src/client/packReviews.js";

const proposal = {
  version: 1, id: "review/id", agentId: "17", sessionId: "original-session", sha256: "a".repeat(64),
  createdAt: "2026-11-20T10:00:00.000Z", status: "pending", size: 99, activate: true, extensions: [],
  manifest: { id: "test-pack", title: "Test", version: "1.0.0", activation: "core" },
  validation: { static: { status: "passed", errors: [], warnings: [] }, runtime: { status: "not-run", reason: "Docker unavailable" } },
} as PackProposal;

test("operator review API consumes global arrays/direct proposals and binds decisions to the reviewed hash", async () => {
  const original = globalThis.fetch;
  const requests: { url: string; options?: RequestInit }[] = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    return Response.json(String(url).endsWith("/proposals") ? [proposal] : { ...proposal, ...(options?.method === "POST" ? { status: "approved" } : {}) });
  };
  try {
    assert.deepEqual(await listPackProposals("remote/device"), [proposal]);
    const reviewed = await getPackProposal("remote/device", proposal.id);
    assert.equal(reviewed.agentId, "17");
    assert.equal(reviewed.validation.static.status, "passed");
    assert.equal(reviewed.validation.runtime.status, "not-run");
    assert.equal((await decidePackProposal("remote/device", reviewed, true, "  approved exact hash  ")).status, "approved");
    assert.equal(requests[0].url, "/api/devices/remote%2Fdevice/v1/packs/proposals");
    assert.equal(requests[1].url, `${proposalUrl("remote/device")}/review%2Fid`);
    assert.equal(requests[2].url, `${requests[1].url}/decision`);
    assert.deepEqual(JSON.parse(String(requests[2].options?.body)), { approved: true, sha256: proposal.sha256, note: "approved exact hash" });
    assert.ok(!requests[2].url.includes("original-session"), "inherited cards inspect the proposal's original target through operator scope");
  } finally { globalThis.fetch = original; }
});

test("review failures retain authoritative errors and do not accept wrapped legacy list shapes", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ proposals: [proposal] });
    await assert.rejects(listPackProposals("device"), /Invalid pack proposal list/);
    globalThis.fetch = async () => Response.json({ error: { message: "Archive hash changed" } }, { status: 409 });
    await assert.rejects(decidePackProposal("device", proposal, true, ""), /Archive hash changed/);
  } finally { globalThis.fetch = original; }
});
