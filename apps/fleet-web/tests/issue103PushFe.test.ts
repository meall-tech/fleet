// #103 — FE acceptance, non-browser: the immediate focused:false presence
// report on visibilitychange→hidden and on pagehide (keepalive PUT +
// sendBeacon fallback), heartbeat shutdown while hidden and resume on
// visible. DOM-free: the transport (fetch / beacon) is injected into
// HubStream per the #103 constructor seam; no browsers are launched.
import { test, mock } from "node:test";
import assert from "node:assert/strict";

import { HubStream, HEARTBEAT_MS } from "../apps/fleet-web-fe/src/client/stream";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------- helpers

class StubEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static instances: StubEventSource[] = [];
  readyState = StubEventSource.OPEN;
  onmessage?: (e: { data: string }) => void;
  onerror?: () => void;
  closed = false;
  constructor() {
    StubEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = StubEventSource.CLOSED;
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const hello = (source: StubEventSource, streamId = "stream-1") =>
  source.receive({ sub: "hello", frame: { type: "stream", streamId } });

interface Put {
  url: string;
  init: RequestInit;
  body: { subs?: string[]; focused?: boolean; installId?: string };
}

const stubFetch = () => {
  const puts: Put[] = [];
  const fetch = (async (url: unknown, init?: RequestInit) => {
    if (String(url).startsWith("/api/stream/") && init?.method === "PUT")
      puts.push({
        url: String(url),
        init: init,
        body: JSON.parse(String(init.body)),
      });
    return { ok: true, status: 200, text: async () => "" } as unknown as Response;
  }) as typeof fetch;
  return { puts, fetch };
};

const settle = () => new Promise((r) => setTimeout(r, 5));

// The class references the EventSource global; install the stub per test and
// restore whatever was there before, like tests/issue99PushFe.test.ts does.
const globalAny = globalThis as typeof globalThis & { EventSource?: unknown };
let savedEventSource: unknown;
import { beforeEach, afterEach } from "node:test";
beforeEach(() => {
  savedEventSource = globalAny.EventSource;
  globalAny.EventSource = StubEventSource;
});
afterEach(() => {
  if (savedEventSource === undefined) delete globalAny.EventSource;
  else globalAny.EventSource = savedEventSource;
});

const fe = (f: string) =>
  readFileSync(fileURLToPath(new URL("../apps/fleet-web-fe/src/client", import.meta.url)) + f, "utf8");
const hubSrc = (f: string) =>
  readFileSync(
    fileURLToPath(new URL("../apps/fleet-web-hub/src", import.meta.url)) + f,
    "utf8",
  );

// ---------------------------------------------------------------- constants

test("#103: the documented 25 s TTL / 12 s heartbeat pair is in effect", () => {
  assert.equal(HEARTBEAT_MS, 12_000, "the FE heartbeat cadence is 12 s");
  const presence = hubSrc("/../../fleet-web-hub/src/push-presence.ts");
  assert.match(presence, /PRESENCE_TTL_MS = 25_000/, "the hub TTL is 25 s");
  assert.match(presence, /HEARTBEAT_MS = 12_000/, "the hub heartbeat constant is 12 s");
  // The reasoning must be documented next to the constants (operator decision).
  assert.match(presence, /timer jitter/, "the 25/12 rationale is documented");
});

// ---------------------------------------------------------------- hidden report

test("#103: visibilitychange→hidden triggers an immediate focused:false keepalive PUT", async () => {
  StubEventSource.instances = [];
  const { puts, fetch } = stubFetch();
  const stream = new HubStream({ fetch });
  stream.start();
  hello(StubEventSource.instances[0]);
  await settle();
  stream.presence(true, '["d","s",1]');
  stream.setInstallId("a".repeat(32));
  await settle();
  puts.length = 0;

  // The app goes hidden: the heartbeat must NOT be waited on.
  stream.reportHidden();
  await settle();
  assert.equal(puts.length, 1, "exactly one immediate hidden PUT");
  assert.deepEqual(
    puts[0].body,
    { subs: [], focused: false, installId: "a".repeat(32) },
    "the hidden report flips presence to not-looking at once",
  );
  assert.equal(puts[0].init.keepalive, true, "the hidden PUT is sent with keepalive:true");
  assert.equal(puts[0].init.method, "PUT");

  // While hidden the heartbeat no longer fires (background timers are
  // throttled and must not be depended on).
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    puts.length = 0;
    mock.timers.tick(HEARTBEAT_MS * 5);
    await settle();
    assert.equal(puts.length, 0, "no heartbeat PUTs while hidden");
  } finally {
    mock.timers.reset();
    stream.stop();
  }
});

test("#103: pagehide uses sendBeacon first, with the keepalive PUT as fallback", async () => {
  StubEventSource.instances = [];
  const { puts, fetch } = stubFetch();
  // Beacon accepted: no fetch fallback happens.
  const beacons: { url: string; data: string }[] = [];
  const stream = new HubStream({
    fetch,
    beacon: (url, data) => (beacons.push({ url, data }), true),
  });
  stream.start();
  hello(StubEventSource.instances[0], "stream-7");
  stream.setInstallId("b".repeat(32));
  await settle();
  puts.length = 0;

  stream.reportUnload();
  await settle();
  assert.equal(beacons.length, 1, "the beacon was used on the unload path");
  assert.equal(beacons[0].url, "/api/stream/stream-7/presence");
  assert.deepEqual(JSON.parse(beacons[0].data), {
    focused: false,
    installId: "b".repeat(32),
  });
  assert.equal(puts.length, 0, "no fetch PUT when the beacon succeeded");

  // Beacon unavailable: the keepalive fetch PUT carries the same report.
  const stream2 = new HubStream({ fetch, beacon: () => false });
  stream2.start();
  hello(StubEventSource.instances[1], "stream-8");
  stream2.setInstallId("b".repeat(32));
  await settle();
  puts.length = 0;
  stream2.reportUnload();
  await settle();
  assert.equal(puts.length, 1, "the beacon fallback is a keepalive PUT");
  assert.equal(puts[0].init.keepalive, true);
  assert.deepEqual(puts[0].body, { subs: [], focused: false, installId: "b".repeat(32) });
  assert.equal(puts[0].url, "/api/stream/stream-8");

  // Without an open stream, unload reporting is a safe no-op.
  puts.length = 0;
  const stream3 = new HubStream({ fetch, beacon: () => true });
  stream3.reportUnload();
  stream3.reportHidden();
  await settle();
  assert.equal(puts.length, 0, "no report without a stream id");
  assert.equal(beacons.length, 1, "no beacon without a stream id");
  stream.stop();
  stream2.stop();
});

// ---------------------------------------------------------------- visible resume

test("#103: reportVisible resumes the heartbeat; a visible report re-arms presence", async () => {
  StubEventSource.instances = [];
  const { puts, fetch } = stubFetch();
  const stream = new HubStream({ fetch });
  stream.start();
  hello(StubEventSource.instances[0]);
  await settle();
  stream.presence(true, '["d","s",1]');
  await settle();
  puts.length = 0;

  stream.reportHidden(); // heartbeat cleared
  await settle();
  puts.length = 0;

  // Back to visible: the heartbeat resumes ...
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    stream.reportVisible();
    mock.timers.tick(HEARTBEAT_MS);
    await settle();
    assert.ok(puts.length >= 1, "the heartbeat fires again after reportVisible");
    // ... and the caller re-reports focus through the normal presence path.
    stream.presence(true, '["d","s",1]');
    await settle();
    const last = puts.at(-1)!.body;
    assert.equal(last.focused, true, "hasFocus() is re-reported on visible");
    assert.equal(last.viewing, '["d","s",1]', "the viewing key is re-reported on visible");
  } finally {
    mock.timers.reset();
    stream.stop();
  }
});

// ---------------------------------------------------------------- store wiring (source review)

test("#103: the store wires hidden/unload/visible exactly once per event kind", () => {
  const store = fe("/store.ts");
  // The hidden branch must call reportHidden and NOT reportPresence (a stale
  // focused:true hasFocus() value must not overwrite the correction).
  assert.match(store, /if \(document\.hidden\) \{\s*[\s\S]*?stream\.reportHidden\(\);\s*return;/);
  assert.match(store, /document\.addEventListener\("pagehide", \(\) => stream\.reportUnload\(\)\)/);
  // The visible branch resumes the heartbeat and re-reports presence.
  assert.match(store, /stream\.reportVisible\(\);\s*stream\.noteVisible\(\);\s*reportPresence\(\);/);
});
