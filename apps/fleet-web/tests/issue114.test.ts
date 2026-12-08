// Issue #114: no stray text node between the starter buttons on the new-agent screen (leftover from the #70
// FleetButton migration). Source assertion on the actual component source, per the issue's acceptance section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (relPath: string) => readFileSync(new URL(`../apps/fleet-web-fe/${relPath}`, import.meta.url), 'utf8');

test('#114: the starter grid carries no stray ">" text node between the starter buttons', () => {
  const view = read('src/components/AgentView.vue');
  const grid = view.slice(view.indexOf('class="starter-grid"'), view.indexOf('</div>', view.indexOf('class="starter-grid"')));
  assert.ok(grid.includes('Explore this directory'), 'first starter button present');
  assert.ok(grid.includes('Make a state change'), 'second starter button present');
  // The regression was "</FleetButton>\n>" then the next button: a literal ">" rendered as text between them.
  assert.doesNotMatch(grid, /<\/FleetButton>\s*><FleetButton/, 'stray ">" text node between the two starter buttons');
  // The two buttons remain adjacent siblings with no text node in between.
  assert.match(grid, /<\/FleetButton>\s*\n\s*<FleetButton/, 'the two starter buttons are adjacent siblings');
});
