import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonTokens } from '../apps/fleet-web-fe/src/client/jsonPresentation';
test('JSON keys and scalar types have distinct tokens without changing text', () => {
 const text = '{"key":"value","n":2,"b":false,"z":null}';
 const tokens = jsonTokens(text);
 assert.equal(tokens.map(t=>t.text).join(''), text);
 for (const type of ['key','string','number','boolean','null']) assert.ok(tokens.some(t=>t.type===type));
});
