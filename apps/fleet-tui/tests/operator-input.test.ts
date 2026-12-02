// Unit coverage for TUI operator-input attention: pure helpers plus the poller lifecycle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripVTControlCharacters } from "node:util";
import type { OperatorInputRequest } from "../../fleet-sdk/src/operator-input.ts";
import { OperatorInputPoller, inputNature, operatorInputStatusLines, pendingOperatorInputs } from "../src/operator-input-attention.ts";

const request = (extra: Partial<OperatorInputRequest> = {}): OperatorInputRequest => ({
  id: "req-1",
  requestKey: "key-1",
  sessionId: "session",
  agentId: "3",
  title: "Approve deploy",
  prompt: "Run the deploy script?",
  secret: false,
  choices: ["Approve", "Decline"],
  state: "pending",
  createdAt: 1,
  ...extra,
});

test("pendingOperatorInputs keeps only pending requests", () => {
  const requests = [
    request(),
    request({ id: "a", state: "answered" }),
    request({ id: "b", state: "cancelled" }),
    request({ id: "c", state: "interrupted" }),
    request({ id: "d", title: "Second" }),
  ];
  assert.deepEqual(pendingOperatorInputs(requests).map((r) => r.id), ["req-1", "d"]);
  assert.deepEqual(pendingOperatorInputs([]), []);
});

test("inputNature distinguishes secret, choices and free reply without leaking values", () => {
  assert.equal(inputNature(request()), "choices: Approve/Decline");
  assert.equal(inputNature(request({ secret: true, choices: ["Approve"] })), "secret prompt");
  assert.equal(inputNature(request({ choices: undefined })), "reply");
});

test("banner lines show title, agent and nature, and point at /inputs", () => {
  const lines = operatorInputStatusLines([request(), request({ id: "b", agentId: "7", secret: true, choices: undefined, title: "Sudo token" })]);
  assert.equal(lines.length, 2);
  const plain = lines.map(stripVTControlCharacters);
  assert.match(plain[0]!, /✋ Input needed: Approve deploy/);
  assert.match(plain[0]!, /Agent #3 · choices: Approve\/Decline · \/inputs to respond/);
  assert.match(plain[1]!, /Input needed: Sudo token · Agent #7 · secret prompt · \/inputs to respond/);
  // No secret value is ever rendered (the backend does not return values).
  assert.doesNotMatch(plain.join("\n"), /secret value/);
  assert.deepEqual(operatorInputStatusLines([request({ state: "answered" })]), []);
});

test("poller stores pending requests from a successful fetch", async () => {
  const poller = new OperatorInputPoller(
    (signal) => {
      assert.ok(signal instanceof AbortSignal);
      return Promise.resolve([request(), request({ id: "done", state: "answered" }), request({ id: "b" })]);
    },
    () => {},
  );
  await poller.refresh();
  assert.deepEqual(poller.pending.map((r) => r.id), ["req-1", "b"]);
  assert.equal(poller.failed, false);
});

test("a failed poll clears attention and marks stale instead of throwing", async () => {
  let calls = 0;
  const poller = new OperatorInputPoller(
    () => (calls++ === 0 ? Promise.resolve([request()]) : Promise.reject(new Error("fetch failed"))),
    () => {},
  );
  await poller.refresh();
  assert.equal(poller.pending.length, 1);
  await poller.refresh();
  assert.equal(poller.failed, true);
  assert.deepEqual(poller.pending, []);
  poller.stop();
});

test("poller stops: no timer, in-flight fetch aborted, pending cleared", async () => {
  let release!: (value: OperatorInputRequest[]) => void;
  const pendingFetch = new Promise<OperatorInputRequest[]>((resolve) => { release = resolve; });
  const seen: AbortSignal[] = [];
  const poller = new OperatorInputPoller((signal) => {
    seen.push(signal);
    return pendingFetch;
  });
  poller.start();
  poller.stop();
  assert.ok(seen[0]!.aborted, "in-flight request aborts on stop");
  release([request()]);
  await pendingFetch.catch(() => []);
  assert.deepEqual(poller.pending, []);
});
test("refresh aborts the previous in-flight fetch", async () => {
  const signals: AbortSignal[] = [];
  const poller = new OperatorInputPoller((signal) => {
    signals.push(signal);
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      setTimeout(() => resolve([request({ id: `late-${signals.length}` })]), 10);
    });
  });
  await poller.refresh();
  await poller.refresh();
  poller.stop();
  assert.ok(signals.length >= 2);
  assert.ok(signals[0]!.aborted, "the first in-flight fetch is aborted by the second refresh");
  assert.ok(signals[1]!.aborted, "the last fetch is aborted by stop");
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(poller.pending, []);
});
