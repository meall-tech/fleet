import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../apps/fleet-web-fe/src/components/AgentView.vue', import.meta.url), 'utf8');
const css = readFileSync(new URL('../apps/fleet-web-fe/src/style.css', import.meta.url), 'utf8');
test('owned subagents alone get a separate ownership row after the header', () => {
  assert.match(source, /<\/header>\s*<div v-if="current\?\.kind === 'subagent' && current.ownerAgentId != null" class="ownership-bar">/);
  assert.match(source, /Subagent Spawned and Owned by/);
  assert.match(source, /<CornerDownRight :size="16" aria-hidden="true"/);
});
test('owner activation uses existing conversation selection', () => {
  assert.match(source, /class="ownership-link" @click="choose\(current.ownerAgentId\)"/);
  assert.match(source, /select\(\{ \.\.\.selected.value, agentId: id \}\)/);
});
test('ownership row wraps within its own full width and cannot flex-shrink into header', () => {
  assert.match(css, /\.ownership-bar \{[^}]*flex: 0 0 auto;[^}]*flex-wrap: wrap;[^}]*box-sizing: border-box;[^}]*width: 100%;[^}]*min-width: 0;/s);
});
