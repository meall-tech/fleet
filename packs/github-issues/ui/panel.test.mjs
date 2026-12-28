// Source-level regression checks for the revamped GitHub panel component
// (issue #204). The web component itself needs a DOM, so browser-free
// coverage here asserts the structural contract the helper unit tests cannot:
// the component must delegate formatting to the tested pure helpers, wire the
// keyboard navigation, default to the active-only filter, keep the exposed
// document/jobs architecture and style with Fleet design tokens.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const component = await readFile(new URL("./index.js", import.meta.url), "utf8");

test("the component delegates formatting to the tested pure helper module", () => {
  assert.match(component, /from "\.\/format\.js"/);
  assert.match(component, /\brelativeTime\(/);
  assert.match(component, /\bstateChip\(/);
  assert.match(component, /\bgroupRows\(/);
  assert.match(component, /\bfilterRows\(/);
  assert.match(component, /\bnextCursor\(/);
  assert.match(component, /\blabelColor\(/);
  // No duplicated inline definitions of the extracted helpers.
  assert.doesNotMatch(component, /const escapeHtml =/);
  assert.doesNotMatch(component, /function safeGitHubUrl/);
});

test("keyboard navigation wires j/k to move, Enter to open and Esc to leave detail", () => {
  assert.match(component, /addEventListener\("keydown"/);
  for (const key of ['"j"', '"k"', '"ArrowDown"', '"ArrowUp"', '"Enter"', '"Escape"']) {
    assert.ok(component.includes(key), `missing key handling for ${key}`);
  }
  // Typing in the comment composer must not move the row cursor.
  assert.match(component, /HTMLTextAreaElement|HTMLInputElement/);
});

test("the default view shows only active items with state filters", () => {
  assert.match(component, /#filters = \{ issues: "open", pulls: "open" \}/);
  assert.match(component, /data-action="filter"/);
  for (const option of ['"open"', '"closed"', '"draft"', '"all"']) {
    assert.ok(component.includes(`value: ${option}`), `missing filter option ${option}`);
  }
});

test("the exposed documents and job-start architecture are unchanged", () => {
  assert.match(component, /OVERVIEW_KIND, DETAIL_KIND, createDocsStore, readDoc/);
  assert.match(component, /Idempotency-Key/);
  assert.match(component, /data-action="comment"/);
  assert.match(component, /data-action="refresh"/);
  assert.match(component, /attachShadow\(\{ mode: "open" \}\)/);
});

test("stat cards, state chips and Fleet tokens drive the styling", () => {
  assert.match(component, /class="stats"/);
  assert.match(component, /fleetTokens/);
  assert.match(component, /dot-open/);
  assert.match(component, /dot-draft/);
  assert.match(component, /dot-closed/);
  // Responsive breakpoints for desktop-to-mobile rendering.
  assert.match(component, /@media\(max-width:900px\)/);
  assert.match(component, /@media\(max-width:768px\)/);
  assert.match(component, /@media\(max-width:480px\)/);
});

test("bodies and comments render as sanitized Markdown, rows keep numbers unbroken and the panel fills its height", () => {
  assert.match(component, /from "\.\/markdown\.js"/);
  assert.match(component, /renderMarkdown\(detail\.body\)/);
  assert.match(component, /renderMarkdown\(c\.body\)/);
  // The number never wraps mid-number; the title is the flexible wrapping line.
  assert.match(component, /\.rowhead \.num\{[^}]*white-space:nowrap/);
  assert.match(component, /\.rowbtn \.title\{[^}]*white-space:normal/);
  // The container stretches: no inner fixed-height scrolling list.
  assert.match(component, /:host\{display:block;height:100%/);
  assert.doesNotMatch(component, /max-height:\s*26rem/);
});
