import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "../src/node/ops.js";

test("early stdin closure preserves successful and failed command status", async () => {
  const stdin = "x".repeat(1024 * 1024);
  const success = await run(process.execPath, ["-e", "process.exit(0)"], { stdin });
  assert.equal(success.code, 0);
  await assert.rejects(
    run(process.execPath, ["-e", "process.exit(7)"], { stdin }),
    (error: unknown) => (error as { result?: { code: number } }).result?.code === 7,
  );
});
