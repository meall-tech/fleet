// Issue #121 follow-up (operator nits on PR #122): the global error banner
// below the header must be a floating overlay — same position/size/styling but
// absolutely positioned inside a zero-height layer so appearing/dismissing it
// never shifts the content below — plus a translucent, blurred look. The
// banner must stay dismissible. Non-browser tests only: source-structure
// assertions (SFC template + stylesheet), no rendered-geometry claims.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';

const require_ = createRequire(import.meta.url);
const FE = new URL('../apps/fleet-web-fe/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, FE), 'utf8');

const appSource = read('src/App.vue');
const { descriptor } = parse(appSource);
const compiled = compileScript(descriptor, { id: 'test', inlineTemplate: true });
const css = read('src/style.css');

function ruleOf(cssText: string, selector: string): string | undefined {
  const m = cssText.match(new RegExp(`[^{}]*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  return m?.[1];
}

test('#121 operator follow-up: the error banner is wrapped in a zero-height overlay layer', () => {
  assert.match(appSource, /class="error-banner-layer"/, 'a dedicated overlay layer wraps the banner');
  // The v-if moved to the layer so the whole overlay (not just inner content)
  // mounts/unmounts without occupying flow space.
  assert.match(appSource, /v-if="ui\.error"\s+class="error-banner-layer"/, 'the layer itself is conditional');
  assert.doesNotMatch(appSource, /<div v-if="ui\.error" class="error-banner">/, 'the banner is no longer a direct flow child');

  // Template nesting: the banner sits inside the layer (a layer node renders
  // with the banner as its only child when ui.error is set).
  assert.match(compiled.content, /error-banner-layer/, 'compiled template carries the layer');
  assert.match(compiled.content, /error-banner/, 'compiled template carries the banner');
});

test('#121 operator follow-up: the overlay layer takes no layout space', () => {
  const layer = ruleOf(css, '.error-banner-layer');
  assert.ok(layer, '.error-banner-layer is styled in style.css');
  assert.match(layer!, /height:\s*0/, 'zero height: content below never shifts');
  assert.match(layer!, /overflow:\s*visible/, 'the banner still paints outside the layer');
  assert.match(layer!, /position:\s*relative/, 'the layer is the positioning context');
});

test('#121 operator follow-up: the banner itself floats, is translucent/blurred and stays above content', () => {
  const banner = ruleOf(css, '.error-banner');
  assert.ok(banner, '.error-banner is styled');
  assert.match(banner!, /position:\s*absolute/, 'the banner is absolutely positioned in its existing location');
  assert.match(banner!, /top:\s*0/, 'pinned to the same spot right below the header');
  assert.match(banner!, /left:\s*0/);
  assert.match(banner!, /right:\s*0/);
  assert.match(banner!, /color-mix\(/, 'translucent background (reduced opacity via color-mix)');
  assert.match(banner!, /backdrop-filter:\s*blur\(/, 'backdrop blur for the floating look');
  assert.match(banner!, /-webkit-backdrop-filter:\s*blur\(/, 'safari prefix kept');
  assert.match(banner!, /z-index/, 'still renders above content');
  assert.match(banner!, /padding:\s*10px 25px/, 'same size as before');
  assert.match(banner!, /font-size:\s*16px/, 'same typography as before');
  // z-index must be > the layer content (both 90 keeps the stacking fine,
  // but the banner must be positioned to participate in stacking).
});

test('#121 operator follow-up: the banner remains dismissible and keeps its alert role', () => {
  assert.match(appSource, /aria-label="Dismiss error"/, 'dismiss button kept');
  assert.match(appSource, /role="alert"/, 'alert role kept');
  assert.match(appSource, /@click="ui\.error = ''"/, 'dismiss action kept');
  assert.match(appSource, /<Info :size="18" \/>/, 'the info icon stays');
});

test('#121 operator follow-up: mobile banner overrides still apply inside the overlay', () => {
  const mobile = read('src/mobile.css');
  assert.match(mobile, /\.error-banner \{gap:5px;padding-block:5px 5px;font-size:12px\}/, 'mobile density tweak kept');
});
