import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mobileTabs, rememberMobileConversation, closeMobileConversation, loadMobileConversations } from "../apps/fleet-web-fe/src/client/mobile-tabs";

test("mobile tabs merge saved and newly selected conversations without losing ownership or accepting invalid targets", async () => {
  const original = globalThis.fetch;
  const a = { deviceId: "north", sessionId: "one", agentId: 7 };
  const b = { deviceId: "south", sessionId: "one", agentId: 7 };
  const c = { deviceId: "north", sessionId: "two", agentId: 7 };
  const writes: unknown[] = [];
  mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.fetch = async (_url, init) => {
    if (init?.method === "PUT") {
      writes.push(JSON.parse(String(init.body)).value);
      return new Response('{"ok":true}');
    }
    return new Response(JSON.stringify({ value: [a, a, b, null, {}, { ...a, agentId: -1 }, { ...a, agentId: "7" }] }));
  };
  try {
    rememberMobileConversation(c);
    await loadMobileConversations();
    assert.deepEqual(mobileTabs.value, [a, b, c]);
    rememberMobileConversation({ ...a });
    assert.equal(mobileTabs.value.length, 3);
    closeMobileConversation(b);
    assert.deepEqual(mobileTabs.value, [a, c]);
    mock.timers.tick(300);
    assert.deepEqual(writes.at(-1), [a, c]);
    assert.equal(writes.length, 1, "tab changes debounce to a single persistence write");
  } finally { globalThis.fetch = original; mock.timers.reset(); }
});
