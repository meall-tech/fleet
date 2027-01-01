import { test } from "node:test";
import assert from "node:assert/strict";
import { effectScope, nextTick, ref } from "vue";
import { HubStream } from "../apps/fleet-web-fe/src/client/stream";
import { useAgent, useSession, agentSub, sessionSub } from "../apps/fleet-web-fe/src/client/composables";
import { chatPanelId, jobPanelId, panelParams } from "../apps/fleet-web-fe/src/client/dock";

// Exercise the real stream router and real Vue disposal, not component mocks.
test("same-session feeds route independently; disposing one preserves the other and removes its listeners", async () => {
  const stream = new HubStream();
  const a = ref({ deviceId: "box", sessionId: "s", agentId: 1 });
  const b = ref({ deviceId: "box", sessionId: "s", agentId: 2 });
  const first = effectScope();
  const second = effectScope();
  const feedA = first.run(() => ({ agent: useAgent(stream, a, "agent:A"), session: useSession(stream, a, "session:A") }))!;
  const feedB = second.run(() => ({ agent: useAgent(stream, b, "agent:B"), session: useSession(stream, b, "session:B") }))!;
  // Private wire entry is used only to simulate actual hub frames in this DOM-free test.
  const wire = stream as unknown as { receive(frame: unknown): void; slots: Map<string, string>; routes: Map<string, unknown> };
  try {
    wire.receive({ sub: agentSub(a.value), frame: { type: "hello" } });
    assert.equal(feedA.agent.status.value, "live");
    assert.equal(feedB.agent.status.value, "connecting");
    wire.receive({ sub: agentSub(b.value), frame: { type: "hello" } });
    wire.receive({ sub: sessionSub(a.value), frame: { type: "hello" } });
    assert.equal(feedB.agent.status.value, "live");
    assert.equal(feedA.session.status.value, "live");
    assert.equal(feedB.session.status.value, "live");
    first.stop();
    assert.equal(wire.slots.has("agent:A"), false);
    assert.equal(wire.routes.has("agent:A"), false);
    assert.equal(wire.routes.has("session:A"), false);
    assert.equal(wire.slots.get("session:B"), sessionSub(b.value));
    wire.receive({ sub: agentSub(b.value), frame: { type: "disconnected" } });
    assert.equal(feedB.agent.status.value, "reconnecting");
    wire.receive({ sub: agentSub(b.value), frame: { type: "hello" } });
    assert.equal(feedB.agent.status.value, "live");
    // Closed scopes cannot resubscribe when their old target changes.
    a.value = { ...a.value, agentId: 3 };
    await nextTick();
    assert.equal(wire.slots.has("agent:A"), false);
    second.stop();
    assert.equal(wire.slots.size, 0);
    assert.equal(wire.routes.size, 0);
  } finally {
    first.stop(); second.stop(); stream.stop();
  }
});

test("repeated close/reopen does not accumulate routes", () => {
  const stream = new HubStream();
  const target = ref({ deviceId: "box", sessionId: "s", agentId: 1 });
  const wire = stream as unknown as { slots: Map<string, string>; routes: Map<string, unknown> };
  try {
    for (let i = 0; i < 30; i++) {
      const scope = effectScope();
      scope.run(() => { useAgent(stream, target, "agent:panel"); useSession(stream, target, "session:panel"); });
      assert.equal(wire.routes.size, 2);
      scope.stop();
      assert.equal(wire.routes.size, 0);
      assert.equal(wire.slots.size, 0);
    }
  } finally { stream.stop(); }
});

test("conversation and job panel identities preserve device/session/agent ownership", () => {
  const target = { deviceId: "box", sessionId: "s", agentId: 2 };
  assert.deepEqual(panelParams(chatPanelId(target)), { ...target, agentId: "2" });
  assert.deepEqual(panelParams(jobPanelId(target, 41)), { ...target, agentId: "2", runId: "41" });
  assert.notEqual(jobPanelId(target, 41), jobPanelId({ ...target, deviceId: "other" }, 41));
  assert.notEqual(jobPanelId(target, 41), jobPanelId({ ...target, agentId: 3 }, 41));
});

test("inspector ids pin built-in and custom panels to device/session/agent", async () => {
  const { contextPanelId } = await import("../apps/fleet-web-fe/src/client/dock");
  const target = { deviceId: "north", sessionId: "s", agentId: 2 };
  assert.notEqual(contextPanelId("session", target), contextPanelId("session", { ...target, agentId: 3 }));
  const id = contextPanelId("pack:my-pack:overview", target);
  assert.deepEqual(panelParams(id), { panelId: "pack:my-pack:overview", deviceId: "north", sessionId: "s", agentId: "2", packId: "my-pack", componentId: "overview" });
});

test("legacy singleton panels migrate once, retaining grid references and component names", async () => {
  const { migrateDockLayout } = await import("../apps/fleet-web-fe/src/client/dock-layout");
  const { contextPanelId } = await import("../apps/fleet-web-fe/src/client/dock");
  const target = { deviceId: "north", sessionId: "s", agentId: 2 };
  const layout = {
    panels: {
      [chatPanelId(target)]: { id: chatPanelId(target), contentComponent: "chat", params: target },
      session: { id: "session", contentComponent: "session", title: "Session" },
      "pack:my-pack:overview": { id: "pack:my-pack:overview", contentComponent: "pack", title: "Overview" },
    },
    grid: { root: { type: "leaf", data: { views: ["session", "pack:my-pack:overview"], activeView: "session" } }, width: 1200, height: 800, orientation: "HORIZONTAL" },
  };
  const migrated = migrateDockLayout(layout as any, target);
  const id = contextPanelId("session", target);
  assert.equal(migrated.panels[id].contentComponent, "session");
  assert.deepEqual(migrated.panels[id].params, { ...target, agentId: "2", panelId: "session", label: "Session" });
  assert.equal((migrated.grid.root as any).data.activeView, id);
  assert.deepEqual((migrated.grid.root as any).data.views, [id, contextPanelId("pack:my-pack:overview", target)]);
  assert.deepEqual(migrateDockLayout(migrated, { ...target, deviceId: "south" }), migrated, "later selections never retarget existing panels");
  assert.ok(layout.panels.session, "migration does not mutate the input");
});

test("failed shared-key reopen retains its replay request and control requests are bounded", async () => {
  const requests: RequestInit[] = [];
  let rejectNext = false;
  const stream = new HubStream({ fetch: (async (_url, init) => {
    requests.push(init!);
    if (rejectNext) { rejectNext = false; throw Error("temporary transport failure"); }
    return new Response("{}");
  }) as typeof fetch });
  const wire = stream as unknown as { streamId: string; fresh: Set<string>; flush(): Promise<void> };
  wire.streamId = "one";
  try {
    stream.set("first", "box/session/s");
    await wire.flush();
    stream.set("second", "box/session/s");
    rejectNext = true;
    await wire.flush();
    assert.equal(wire.fresh.has("box/session/s"), true);
    await wire.flush();
    assert.deepEqual(requests.slice(-2).map(r => JSON.parse(String(r.body)).subs), [[], ["box/session/s"]]);
    assert.ok(requests.every(r => r.signal instanceof AbortSignal));
  } finally { stream.stop(); }
});

test("a late PUT response cannot replace the applied subscriptions of a new connection", async () => {
  let finish!: (response: Response) => void;
  const stream = new HubStream({ fetch: (() => new Promise<Response>(resolve => { finish = resolve; })) as typeof fetch });
  const wire = stream as unknown as { streamId: string; applied: string[]; put(id: string, keys: string[]): Promise<boolean> };
  wire.streamId = "old";
  const pending = wire.put("old", ["box/session/old"]);
  wire.streamId = "new";
  wire.applied = ["box/session/new"];
  finish(new Response("{}"));
  assert.equal(await pending, false);
  assert.deepEqual(wire.applied, ["box/session/new"]);
  stream.stop();
});

test("a never-ready push worker cannot block the heartbeat or later conversation subscriptions", async () => {
  const requests: string[][] = [];
  const stream = new HubStream({ fetch: (async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)).subs);
    return new Response("{}");
  }) as typeof fetch });
  const wire = stream as unknown as { streamId: string; flushing: Promise<void>; sendPresence(): void; flush(): Promise<void> };
  wire.streamId = "no-worker";
  stream.setInstallIdResolver(() => new Promise(() => {}));
  try {
    stream.set("first", "box/agent/s/1");
    await wire.flush();
    wire.sendPresence();
    await Promise.race([wire.flushing, new Promise((_, reject) => setTimeout(() => reject(Error("push discovery wedged control queue")), 200))]);
    stream.set("second", "box/agent/s/2");
    await wire.flush();
    assert.deepEqual(requests.at(-1), ["box/agent/s/1", "box/agent/s/2"]);
  } finally { stream.stop(); }
});

test("device panels have device-only ownership, not a fabricated conversation", async () => {
  const { panelComponent, panelTitle } = await import("../apps/fleet-web-fe/src/client/dock");
  assert.equal(panelComponent("device:north"), "device");
  assert.equal(panelTitle("device:north"), "Device");
  assert.deepEqual(panelParams("device:north"), { deviceId: "north" });
  assert.deepEqual(panelParams("device:south"), { deviceId: "south" });
});
