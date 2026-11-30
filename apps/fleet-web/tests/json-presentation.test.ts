import { test } from "node:test";
import assert from "node:assert/strict";
import { parseJson, jsonTokens } from "../apps/fleet-web-fe/src/client/jsonPresentation.ts";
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
