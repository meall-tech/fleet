// #118 regression tests: stray '>' text nodes left behind by the #70 FleetButton
// migration codemod (visible rogue ">" rendered between buttons/labels), and the
// New Session dialog's dead create button (FleetButton defaults to type="button",
// so without an explicit type="submit" the form's @submit never fires).
//
// Policy: source-level, browser-free, like the other component regression suites.
// Quote-aware tag scanner over every .vue template block; any '>' encountered
// outside a tag is a stray text node and fails the suite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const fe = fileURLToPath(new URL('../apps/fleet-web-fe/', import.meta.url));

function collectVueFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = `${dir}/${name}`;
    if (statSync(p).isDirectory()) out.push(...collectVueFiles(p));
    else if (name.endsWith('.vue')) out.push(p);
  }
  return out;
}

function templateBlock(src: string): { code: string; offset: number } | null {
  const start = src.indexOf('<template');
  if (start === -1) return null;
  // Match the outermost closing </template> (style blocks follow it in SFCs).
  const bodyStart = src.indexOf('>', start) + 1;
  const end = src.lastIndexOf('</template>');
  if (end === -1 || end < bodyStart) return null;
  return { code: src.slice(bodyStart, end), offset: src.slice(0, bodyStart).length };
}

/** Collect top-level opening tag bodies for `tag` (e.g. `<FleetButton … >`),
    quote-aware so attribute expressions like `count > 3` do not end the tag. */
function tagBodies(src: string, tag: string): string[] {
  const out: string[] = [];
  for (let i = src.indexOf(`<${tag}`); i !== -1; i = src.indexOf(`<${tag}`, i + 1)) {
    // Only a real tag start, not `<FleetButtonX`.
    const after = src[i + tag.length + 1];
    if (after && /[A-Za-z0-9-]/.test(after)) continue;
    let quote: string | null = null;
    for (let j = i; j < src.length; j++) {
      const c = src[j];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') {
        out.push(src.slice(i, j + 1));
        break;
      }
    }
  }
  return out;
}

/** Attr value of `name` in a tag body, or null when the attribute is absent. */
function attr(body: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(^|\\s)${escaped}\\s*=\\s*(["'])((?:(?!\\2).)*)\\2`).exec(body);
  if (m) return m[3] ?? "";
  // Bare directive usage (e.g. `required`), valueless.
  return new RegExp(`(^|\\s)${escaped}([\\s>])`).test(body) ? "" : null;
}

/** Extract the body of each <form …>…</form> (top level, not nested forms). */
function formBodies(src: string): string[] {
  const bodies: string[] = [];
  for (const open of tagBodies(src, 'form')) {
    const start = src.indexOf(open);
    const close = src.indexOf('</form>', start + open.length);
    if (close !== -1) bodies.push(src.slice(start, close + '</form>'.length));
  }
  return bodies;
}

function findStrayGt(code: string): { line: number; column: number; context: string }[] {
  // Strip interpolation expressions (mustaches can contain '<' and '>') and comments.
  const clean = code.replace(/\{\{[\s\S]*?\}\}/g, '\u0000').replace(/<!--[\s\S]*?-->/g, ' ');
  const strays: { line: number; column: number; context: string }[] = [];
  let inTag = false;
  let quote: string | null = null;
  const lines = clean.split('\n');
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    for (let ci = 0; ci < line.length; ci++) {
      const c = line[ci];
      if (inTag) {
        if (quote) {
          if (c === quote) quote = null;
          continue;
        }
        if (c === '"' || c === "'") {
          quote = c;
          continue;
        }
        if (c === '>') inTag = false;
        continue;
      }
      if (c === '<') {
        inTag = true;
        quote = null;
        continue;
      }
      if (c === '>') {
        strays.push({ line: li + 1, column: ci + 1, context: code.split('\n')[li].trim() });
        break;
      }
    }
  }
  return strays;
}

test('no stray ">" text nodes in any Vue template (#118)', () => {
  const offenders: string[] = [];
  for (const file of collectVueFiles(`${fe}src`)) {
    const src = readFileSync(file, 'utf8');
    const tpl = templateBlock(src);
    if (!tpl) continue;
    const baseLine = src.slice(0, tpl.offset).split('\n').length - 1;
    for (const s of findStrayGt(tpl.code)) {
      offenders.push(`${file}:${baseLine + s.line} — "${s.context}"`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('NewSessionDialog create button submits the form (#118)', () => {
  const src = readFileSync(`${fe}src/components/NewSessionDialog.vue`, 'utf8');
  const form = /<form[^>]*@submit[^>]*=/.test(src);
  const submitBtn = src.includes('type="submit"');
  assert.ok(form, 'NewSessionDialog must keep @submit on its <form>');
  assert.ok(submitBtn, 'the create button must carry type="submit" — FleetButton defaults to type="button", which makes clicking it dead');
});

/* FleetButton (#70) migration regression sweep across the whole UI:
   FleetButton renders a real <button> whose type defaults to "button". That
   default silently broke two things during the migration — submit buttons
   inside forms (clicking did nothing) — so the sweep enforces both invariants
   everywhere, not just where the bug was seen. */
test('every FleetButton with @click inside a <form> declares an explicit type (#118)', () => {
  const offenders: string[] = [];
  for (const file of collectVueFiles(`${fe}src`)) {
    const src = readFileSync(file, 'utf8');
    for (const form of formBodies(src)) {
      for (const btn of tagBodies(form, 'FleetButton')) {
        if (attr(btn, 'type') !== null) continue;
        if (attr(btn, '@click') === null && attr(btn, 'v-on:click') === null) continue;
        offenders.push(`${file} — ${btn.slice(0, 120)}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('every <form> with an @submit handler contains an explicit type="submit" button (#118)', () => {
  const offenders: string[] = [];
  for (const file of collectVueFiles(`${fe}src`)) {
    const src = readFileSync(file, 'utf8');
    for (const form of formBodies(src)) {
      if (attr(form, '@submit') === null && attr(form, 'v-on:submit') === null) continue;
      const hasSubmit = tagBodies(form, 'FleetButton').some((b) => attr(b, 'type') === 'submit');
      if (!hasSubmit) offenders.push(`${file} — ${attr(form, '@submit') ?? ''}`);
    }
  }
  assert.deepEqual(offenders, []);
});
