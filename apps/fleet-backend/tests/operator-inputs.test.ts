import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { OperatorInputs } from "../src/operator-inputs.js";

const spec = { requestKey: "prompt-1", sessionId: "session-1", agentId: "7", title: "Password", prompt: "Enter password", secret: true };

test("operator input delivers one reply without persisting its value and rejects wrong session", async () => {
  const dir = await mkdtemp(join(tmpdir(), "operator-input-"));
  const path = join(dir, "inputs.sqlite");
  const inputs = new OperatorInputs(path);
  try {
    const waiting = inputs.ask(spec, BACKGROUND_CONTEXT);
    assert.equal(inputs.ask(spec, BACKGROUND_CONTEXT), waiting);
    const [request] = inputs.list(spec.sessionId);
    assert.equal(request.state, "pending");
    assert.equal("value" in request, false);
    assert.throws(() => inputs.reply("other-session", request.id, "secret-value"));
    inputs.reply(spec.sessionId, request.id, "secret-value");
    assert.equal(await waiting, "secret-value");
    assert.equal(inputs.list(spec.sessionId)[0]?.state, "answered");
    assert.deepEqual(inputs.list(spec.sessionId, true), []);
    assert.throws(() => inputs.reply(spec.sessionId, request.id, "twice"));
    for (const file of await readdir(dir))
      assert.ok(!(await readFile(join(dir, file))).includes(Buffer.from("secret-value")), "Reply must not be stored in database or sidecars");
  } finally {
    inputs.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("operator input restart interrupts requests and context cancellation settles waiters", async () => {
  const dir = await mkdtemp(join(tmpdir(), "operator-input-"));
  const path = join(dir, "inputs.sqlite");
  let inputs = new OperatorInputs(path);
  const waiting = inputs.ask(spec, BACKGROUND_CONTEXT);
  const id = inputs.list(spec.sessionId)[0]!.id;
  inputs.close();
  await assert.rejects(waiting);
  inputs = new OperatorInputs(path);
  try {
    assert.equal(inputs.list(spec.sessionId)[0]?.state, "interrupted");
    assert.throws(() => inputs.ask(spec, BACKGROUND_CONTEXT));
    const controller = new AbortController();
    const cancellable = inputs.ask({ ...spec, requestKey: "cancel-me" }, { ...BACKGROUND_CONTEXT, abortSignal: controller.signal });
    controller.abort();
    await assert.rejects(cancellable);
    assert.equal(inputs.list(spec.sessionId).find((item) => item.requestKey === "cancel-me")?.state, "cancelled");
  } finally {
    inputs.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("operator choices reject an unoffered reply without consuming the request", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fleet-inputs-"));
  const inputs = new OperatorInputs(join(dir, "inputs.sqlite"));
  try {
    const waiting = inputs.ask({ ...spec, secret: false, choices: ["Continue", "Stop"] }, BACKGROUND_CONTEXT);
    const request = inputs.list(spec.sessionId, true)[0]!;
    assert.throws(() => inputs.reply(spec.sessionId, request.id, "Different"));
    assert.equal(inputs.list(spec.sessionId, true)[0]?.id, request.id);
    inputs.reply(spec.sessionId, request.id, "Continue");
    assert.equal(await waiting, "Continue");
  } finally {
    inputs.close();
    await rm(dir, { recursive: true, force: true });
  }
});
