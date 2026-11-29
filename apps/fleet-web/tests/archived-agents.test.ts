// Agent archive flows as the Web UI consumes them: SDK wire paths plus archived-tree rendering.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { DpiClient } from "../../fleet-sdk/src/client.js";
import { agentTree, type TreeNode } from "../../fleet-sdk/src/models.js";
import type { AgentSummary, SessionSummary } from "../../fleet-sdk/src/api.js";

test("agent handles archive and unarchive hit the archive routes with the archived response", async () => {
  const seen: { method?: string; url?: string; body?: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url?.includes("/agents?")) return void res.end("[]");
      res.end(JSON.stringify(req.url?.endsWith("/archive") ? { archived: 12 } : { unarchived: 12 }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const port = (server.address() as AddressInfo).port;
    const client = new DpiClient(`http://127.0.0.1:${port}`, "t");
    assert.deepEqual(await client.agent("s x", "Agent 12").archive(), { archived: 12 });
    assert.deepEqual(await client.agent("s x", 12).unarchive(), { unarchived: 12 });
    assert.deepEqual(
      seen.map((r) => [r.method, r.url]),
      [
        ["POST", "/v1/sessions/s%20x/agents/Agent%2012/archive"],
        ["POST", "/v1/sessions/s%20x/agents/12/unarchive"],
      ],
    );
    assert.deepEqual(await client.session("s x").agents("archived"), []);
    assert.equal(seen[2].url, "/v1/sessions/s%20x/agents?filter=archived");
  } finally {
    server.close();
  }
});

test("archived agents nest under their archived parents so the Web tree cascade-hides them", () => {
  const agents: AgentSummary[] = [
    { id: 1, name: "Lead", named: true, kind: "root", busy: false, background: 0, archived: true },
    { id: 2, name: "branch", named: false, kind: "fork", parentId: 1, busy: false, background: 0, hiddenByCascade: true },
    { id: 3, name: "Worker", named: true, kind: "subagent", ownerAgentId: 1, ownerTaskId: 9, busy: false, background: 0, hiddenByCascade: true },
  ];
  const session = {
    id: "s1", name: "Archive", cwd: "/work", model: "echo", createdAt: 1, dbPath: "/x", busy: false, agents,
  } as SessionSummary;
  const tree = agentTree("device", session, false);
  assert.equal(tree.length, 1);
  const root = tree[0] as Extract<TreeNode, { type: "agent" }>;
  assert.equal(root.agent.archived, true);
  assert.deepEqual(root.children.map((child) => (child as Extract<TreeNode, { type: "agent" }>).agent.id), [2, 3]);
  assert.ok(root.children.every((child) => (child as Extract<TreeNode, { type: "agent" }>).agent.hiddenByCascade));
});
