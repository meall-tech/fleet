import { test } from "node:test";
import assert from "node:assert/strict";
import { completedReplyId } from "../src/completed-reply.js";
const reply = (stopReason = "stop", text = "done") => ({ id: "reply", model: [{ role: "assistant", stopReason, content: [{ type: "text", text }] }] });
test("successful reply identity survives nonconversational trailing entries", () => {
  assert.equal(completedReplyId([reply(), { id: "metadata" }], false), "reply");
});
test("foreground work and new user turns suppress past completion", () => {
  assert.equal(completedReplyId([reply()], true), undefined);
  assert.equal(completedReplyId([reply(), { id: "user", model: [{ role: "user" }] }], false), undefined);
});
test("failed, cancelled, tool-only and blank replies never complete", () => {
  for (const reason of ["error", "aborted", "toolUse", "length"]) assert.equal(completedReplyId([reply(reason)], false), undefined);
  assert.equal(completedReplyId([reply("stop", "  ")], false), undefined);
  assert.equal(completedReplyId([], false), undefined);
});
