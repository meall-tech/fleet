// Issue #162 (hub half): one oversized outgoing frame must not kill the whole browser SSE. The frame-sink send path is
// extracted from StreamMux.open; a frame beyond the cap is skipped and the tab receives an explicit `resync` marker,
// while the stream stays open and later small frames still deliver. Non-browser unit tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { MuxFrame } from "../../fleet-sdk/src/api.js";
import { HUB_WRITE_CAP, createFrameSink } from "../apps/fleet-web-hub/src/mux.js";

const frame = (sub: string, type: string): MuxFrame =>
  ({ sub, frame: { type } as MuxFrame["frame"] }) as MuxFrame;

function sinkHarness() {
  const writes: string[] = [];
  let ended = false;
  let writableLength = 0;
  const res = {
    get writableLength() {
      return writableLength;
    },
    write: (chunk: string) => {
      writes.push(chunk);
      writableLength += chunk.length;
      return true;
    },
    end: () => {
      ended = true;
    },
  };
  return { res, writes, ended: () => ended, setLength: (n: number) => (writableLength = n) };
}

test("#162: an oversized frame is skipped with one resync marker; the stream never ends", () => {
  const h = sinkHarness();
  const sink = createFrameSink(h.res);
  const small = frame("dev1/agent/s1/1", "batch");
  sink.send(small);
  assert.deepEqual(h.writes, [`data: ${JSON.stringify(small)}\n\n`], "ordinary frames pass through unchanged");

  // Buffer crosses the cap: the oversized frame is dropped, the response is not ended.
  h.setLength(HUB_WRITE_CAP + 1);
  sink.send(frame("dev1/agent/s1/1", "snapshot"));
  assert.equal(h.ended(), false, "res.end() must never happen for one oversized frame");
  assert.ok(!JSON.stringify(h.writes).includes("\"snapshot\""), "the oversized frame body is not forwarded");
  const markers = h.writes.filter((w) => w.includes("\"resync\""));
  assert.equal(markers.length, 1, "exactly one resync marker for the skip episode");
  const marker = JSON.parse(markers[0].slice(6));
  assert.equal(marker.sub, "dev1/agent/s1/1", "the marker names the affected subscription");
  assert.equal(marker.frame.type, "resync");
  assert.ok(marker.frame.reason.length > 0);

  // More oversized frames in the same episode: skipped silently, no marker flood.
  sink.send(frame("dev1/agent/s1/1", "snapshot"));
  sink.send(frame("dev1/agent/s1/1", "batch"));
  assert.equal(h.writes.filter((w) => w.includes("\"resync\"")).length, 1);
  assert.equal(h.ended(), false);
});

test("#162: once the buffer drains, small frames deliver again and the resync state resets", () => {
  const h = sinkHarness();
  const sink = createFrameSink(h.res);
  h.setLength(HUB_WRITE_CAP + 1);
  sink.send(frame("dev1/device", "tree"));
  assert.equal(h.writes.filter((w) => w.includes("\"resync\"")).length, 1);

  h.setLength(0);
  const next = frame("dev1/device", "tree");
  sink.send(next);
  assert.deepEqual(h.writes.slice(-1), [`data: ${JSON.stringify(next)}\n\n`], "small frames still deliver after the skip");
  // A later oversized frame gets a fresh marker (the skip state reset).
  h.setLength(HUB_WRITE_CAP + 1);
  sink.send(frame("dev1/device", "tree"));
  assert.equal(h.writes.filter((w) => w.includes("\"resync\"")).length, 2);
  assert.equal(h.ended(), false);
});

test("#162: the mux wires the frame sink and the FE hub client resubscribes on resync (source wiring)", async () => {
  const mux = await readFile(new URL("../apps/fleet-web-hub/src/mux.ts", import.meta.url), "utf8");
  assert.match(mux, /const sink = createFrameSink\(res\)/, "StreamMux.open routes sends through the frame sink");
  assert.doesNotMatch(mux, /writableLength >[\s\S]{0,80}res\.end\(\)/, "the cap no longer ends the browser stream");
  const fe = await readFile(new URL("../apps/fleet-web-fe/src/client/stream.ts", import.meta.url), "utf8");
  assert.match(fe, /frame\.type === "resync"/, "the tab resubscribes the affected slot on a resync marker");
});

test("backpressure reports every dropped conversation, not just the first subscription", () => {
  const h = sinkHarness();
  const sink = createFrameSink(h.res);
  h.setLength(HUB_WRITE_CAP + 1);
  const keys = ["dev1/agent/s1/1", "dev1/agent/s1/2", "dev1/session/s1"];
  for (const key of keys) {
    sink.send(frame(key, "snapshot"));
    sink.send(frame(key, "batch"));
  }
  const markers = h.writes.map(w => JSON.parse(w.slice(6)));
  assert.deepEqual(markers.map(m => m.sub), keys);
  assert.ok(markers.every(m => m.frame.type === "resync"));
  assert.equal(h.ended(), false);
});
