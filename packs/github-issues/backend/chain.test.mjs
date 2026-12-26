import { test } from "node:test";
import assert from "node:assert/strict";
import { issueNumberFromReceipt, chainImplementInput, chainShouldImplement } from "./chain.mjs";

test("issueNumberFromReceipt accepts only GitHub issue URLs", () => {
  assert.equal(issueNumberFromReceipt("https://github.com/o/r/issues/42"), 42);
  assert.equal(issueNumberFromReceipt("https://github.com/meall-tech/fleet/issues/200"), 200);
  assert.equal(issueNumberFromReceipt("https://github.com/o/r/pull/42"), null);
  assert.equal(issueNumberFromReceipt("https://evil.example/o/r/issues/42"), null);
  assert.equal(issueNumberFromReceipt("https://github.com/o/r/issues/"), null);
  assert.equal(issueNumberFromReceipt(null), null);
});

test("chainImplementInput maps a confirmed number to the implement job input", () => {
  assert.deepEqual(chainImplementInput({ repository: "o/r" }, 42), { issue: 42, repository: "o/r", instructions: "Follow the issue requirements; ask about unresolved decisions." });
  assert.deepEqual(chainImplementInput({ repository: "o/r", instructions: "be fast" }, 42), { issue: 42, repository: "o/r", instructions: "be fast" });
  assert.throws(() => chainImplementInput({ repository: "o/r" }, 0), /confirmed issue number/);
  assert.throws(() => chainImplementInput({ repository: "o/r" }, null), /confirmed issue number/);
});

test("chainShouldImplement only for published outcomes with a receipt", () => {
  assert.equal(chainShouldImplement({ published: true, receipt: "https://github.com/o/r/issues/1" }), true);
  assert.equal(chainShouldImplement({ published: true, receipt: null }), false);
  assert.equal(chainShouldImplement({ published: false, receipt: null }), false);
  assert.equal(chainShouldImplement(null), false);
});
