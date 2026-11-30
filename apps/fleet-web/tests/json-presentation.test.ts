import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseJson,
  jsonTokens,
  exceedsJsonDepth,
} from "../apps/fleet-web-fe/src/client/jsonPresentation.ts";
test("strict whole-value parsing and hostile keys", () => {
  for (const text of ["null", "true", "12", '"hello"', "[]", "{}", '{"__proto__":{"x":1}}'])
    assert.ok(parseJson(text));
  for (const text of ["", "{", "log {}", "{} trailing", "```json\n{}\n```"])
    assert.equal(parseJson(text), undefined);
  assert.equal(({} as any).x, undefined);
});
test("tokens preserve original escaped hostile text", () => {
  for (const text of ['{"a":"<script> & \\""}', "x".repeat(200001), "[true,false,null,1e-3]"])
    assert.equal(
      jsonTokens(text)
        .map((t) => t.text)
        .join(""),
      text,
    );
});

test("depth guard handles extreme valid input without serialization", () => {
  assert.equal(exceedsJsonDepth("[".repeat(10000) + "0" + "]".repeat(10000)), true);
  assert.equal(exceedsJsonDepth(JSON.stringify({ text: "[".repeat(10000) })), false);
  assert.equal(exceedsJsonDepth("[".repeat(64) + "0" + "]".repeat(64)), false);
});
