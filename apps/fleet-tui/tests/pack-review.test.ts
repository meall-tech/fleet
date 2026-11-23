import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Component } from "@earendil-works/pi-tui";
import { visibleWidth } from "@earendil-works/pi-tui";
import { DpiClient } from "../../fleet-sdk/src/client.ts";
import type { PackProposal } from "../../fleet-sdk/src/pack-workflow.ts";
import { proposalLines, ReviewPanel, reviewCommand } from "../src/pack-review.ts";
import { itemComponent } from "../src/render.ts";

const proposal: PackProposal = {
  version: 1, id: "review-1", sessionId: "original-session", agentId: "agent-original",
  sha256: "a".repeat(64), size: 1536, activate: true, extensions: ["browser-tools"], status: "pending", createdAt: "2026-11-20T00:00:00Z",
  manifest: { id: "browser", version: "2.3.4", title: "Browser", description: "Browser tools", activation: "agent", installed: true, schemaVersion: 1,
    compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: "^1" },
    access: [{ kind: "browser", description: "Managed browser", targets: ["explicit bridge"] }],
    components: { extensions: [], tools: [], jobs: [], ui: [], triggers: [] } },
  validation: { version: 1, sha256: "a".repeat(64), size: 1536, checkedAt: "2026-11-20T00:00:00Z", static: { status: "passed", errors: [], warnings: ["Inspect permissions"] }, runtime: { status: "not-run", reason: "Docker unavailable", output: "untrusted\x1b[2Jcandidate output" } },
};

test("review details show exact immutable scope, access and honest validation", () => {
  const text = proposalLines(proposal).join("\n");
  for (const expected of [proposal.sha256, "v2.3.4", "original-session", "agent-original", "browser-tools", "agent-scoped", "Managed browser", "explicit bridge", "Static validation: passed", "Runtime validation: not-run", "Docker unavailable", "untrusted"]) assert.ok(text.includes(expected), expected);
  assert.ok(!text.includes("\x1b"));
  assert.ok(text.includes("\\u001b"));
});

test("update review distinguishes the installed baseline from the proposed archive", () => {
  const previousHash = "b".repeat(64);
  const text = proposalLines({ ...proposal, replaces: { version: "2.3.3", archiveSha256: previousHash } }).join("\n");
  assert.ok(text.includes("v2.3.3 → v2.3.4"));
  assert.ok(text.includes(`Previous SHA-256: ${previousHash}`));
  assert.ok(text.includes(`SHA-256: ${proposal.sha256}`));
});

test("review panels wrap and scroll instead of truncating the hash or validation report", () => {
  let redraws = 0;
  let closed = false;
  const panel = new ReviewPanel(proposalLines(proposal), () => { closed = true; }, () => redraws++);
  const all: string[] = [];
  for (let n = 0; n < 100; n++) {
    const rows = panel.render(24);
    assert.ok(rows.every((line) => visibleWidth(line) <= 24));
    all.push(...rows.slice(0, -1));
    panel.handleInput("\x1b[B");
  }
  assert.ok(all.join("").includes(proposal.sha256), "all hash digits can be inspected across wrapped lines");
  assert.ok(all.some((row) => row.includes("Docker unavailable")));
  assert.ok(redraws > 0);
  panel.handleInput("\x1b");
  assert.equal(closed, true);
});

test("pack review transcript references direct the operator to the original target", () => {
  const text = itemComponent({ kind: "event", id: 10, entryKind: "fleet.pack-review", text: "Pack review", data: { version: 1, proposalId: proposal.id } }, false).render(120).join("\n");
  assert.match(text, /\/pack-review info review-1/);
  assert.match(text, /original exact target/);
});

test("global review routes consume arrays/direct proposals and bind approval to the exact hash", async (t) => {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer operator-token");
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    calls.push({ method: req.method!, url: req.url!, ...(body ? { body } : {}) });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url === "/v1/packs/proposals" ? [proposal] : req.method === "POST" ? { ...proposal, status: body.approved ? "applied" : "declined" } : proposal));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  let panel: Component | undefined;
  const app: Parameters<typeof reviewCommand>[0] = {
    client: new DpiClient(`http://127.0.0.1:${address.port}`, "operator-token"),
    overlay: (component) => { panel = component; }, closeOverlay: () => {}, flash: () => {}, tui: { requestRender: () => {} },
  };
  await reviewCommand(app, "list");
  assert.equal(calls[0].url, "/v1/packs/proposals");
  assert.ok(panel?.render(120).join("\n").includes("agent-original"));
  await reviewCommand(app, `info ${proposal.id}`);
  await assert.rejects(reviewCommand(app, `approve ${proposal.id}`), /exact SHA-256/);
  await assert.rejects(reviewCommand(app, `approve ${proposal.id} ${"b".repeat(64)}`), /exact SHA-256/);
  assert.equal(calls.filter((call) => call.method === "POST").length, 0);
  await reviewCommand(app, `approve ${proposal.id} ${proposal.sha256} reviewed permissions`);
  assert.deepEqual(calls.at(-1), { method: "POST", url: "/v1/packs/proposals/review-1/decision", body: { approved: true, sha256: proposal.sha256, note: "reviewed permissions" } });
  await reviewCommand(app, `decline ${proposal.id} unsafe access`);
  assert.deepEqual(calls.at(-1)?.body, { approved: false, note: "unsafe access" });
  assert.ok(calls.every((call) => !call.url.includes("/sessions/") && !call.url.includes("operator-token")));
});
