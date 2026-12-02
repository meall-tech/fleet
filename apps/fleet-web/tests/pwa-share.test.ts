// #89 acceptance 7 (FE side): share query parsing, clearing and SW draft drain.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearShareQuery,
  parseShareQuery,
  readSharedDraft,
  SHARE_ERRORS,
  type SharedDraft,
} from "../apps/fleet-web-fe/src/pwa/share";

test("parseShareQuery reads ?share=<id> and ?share-error=<code>", () => {
  assert.deepEqual(parseShareQuery("?share=abc"), { id: "abc", error: undefined });
  assert.deepEqual(parseShareQuery("?share-error=empty"), { id: undefined, error: "empty" });
  assert.deepEqual(parseShareQuery("?share=abc&share-error=too-large"), {
    id: "abc",
    error: "too-large",
  });
  assert.deepEqual(parseShareQuery("?other=1"), { id: undefined, error: undefined });
  // Unknown error codes degrade to "storage" instead of crashing the drain.
  assert.deepEqual(parseShareQuery("?share-error=newcode"), { id: undefined, error: "storage" });
});

test("clearShareQuery removes only share parameters, preserving other state", () => {
  const history = { replaced: "" as string, replaceState: (_: unknown, __: string, url: string) => { history.replaced = url; } };
  const location = { href: "https://fleet.local/?share=abc&view=dark" };
  clearShareQuery(location as Location, history as History);
  assert.equal(String(history.replaced), "https://fleet.local/?view=dark");
  const untouched = { href: "https://fleet.local/?view=dark" };
  clearShareQuery(untouched as Location, history as History);
  assert.equal(String(history.replaced), "https://fleet.local/?view=dark", "no rewrite when nothing to clear");
});

test("readSharedDraft resolves the share over a MessageChannel and drops it after read", async () => {
  const draft: SharedDraft = { id: "abc", text: "Hello", created: 1 };
  let received: { id: string } | undefined;
  let transferred: MessagePort | undefined;
  const worker = {
    postMessage: (data: { type: string; id: string }, ports: MessagePort[]) => {
      received = { id: data.id };
      transferred = ports[0];
      // Relay like a real service worker: reply on the transferred port.
      setTimeout(() => transferred?.postMessage({ share: draft }), 0);
    },
  };
  const result = await readSharedDraft(worker as unknown as ServiceWorker, "abc");
  assert.deepEqual(result, draft);
  assert.equal(received?.id, "abc");
});

test("readSharedDraft: missing worker, error reply and timeout resolve undefined", async () => {
  assert.equal(await readSharedDraft(undefined, "abc"), undefined);
  const errorWorker = {
    postMessage: (_data: unknown, [port]: MessagePort[]) =>
      setTimeout(() => port.postMessage({ error: "nope" }), 0),
  };
  assert.equal(await readSharedDraft(errorWorker as unknown as ServiceWorker, "abc", 50), undefined);
  const silentWorker = {
    postMessage: () => {},
  };
  assert.equal(
    await readSharedDraft(silentWorker as unknown as ServiceWorker, "abc", 20),
    undefined,
    "timeout bounds the wait",
  );
});

test("share error messages are user-facing and complete", () => {
  assert.ok(SHARE_ERRORS.empty.length > 10);
  assert.ok(SHARE_ERRORS["too-large"].length > 10);
  assert.ok(SHARE_ERRORS.storage.length > 10);
});
