// #124 regression tests: the mobile PWA app shell must stay pinned to the
// viewport (100dvh shell, document never scrolls, only .chat-scroll and
// internally-scrolling panels scroll) instead of growing a page-level
// scrollbar that pushes the composer out of view. Non-browser source
// assertions, following the tests/design-primitives.test.ts pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fePath = fileURLToPath(new URL('../apps/fleet-web-fe/', import.meta.url));
const read = (f: string) => readFileSync(join(fePath, f), 'utf8');

const style = read('src/style.css');
const network = read('src/network.css');
const mobile = read('src/mobile.css');
const mainTs = read('src/main.ts');
const indexHtml = read('index.html');

/** Extract the balanced-brace body of every `@media (<condition>) { ... }` block. */
function mediaBlocks(src: string): Array<{ condition: string; body: string }> {
  const blocks: Array<{ condition: string; body: string }> = [];
  const re = /@media\s*\(([^)]*)\)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < src.length && depth > 0) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      i++;
    }
    blocks.push({ condition: m[1], body: src.slice(m.index + m[0].length, i - 1) });
  }
  return blocks;
}

const mobileBlocks = mediaBlocks(style).filter(
  (b) => /max-width:\s*(740|760)px/.test(b.condition) && !/min-width/.test(b.condition),
);

test('#124: no mobile rule re-enables the scrolling-document shell', () => {
  assert.ok(mobileBlocks.length > 0, 'mobile breakpoint blocks exist in style.css');
  const offenders: string[] = [];
  for (const block of mobileBlocks) {
    for (const m of block.body.matchAll(/\.shell\s*\{([^}]*)\}/g)) {
      const rule = m[1];
      if (/height:\s*auto/.test(rule)) offenders.push(`height: auto (${block.condition})`);
      if (/min-height:\s*100d?vh/.test(rule)) offenders.push(`min-height: 100dvh (${block.condition})`);
      if (/overflow:\s*visible/.test(rule)) offenders.push(`overflow: visible (${block.condition})`);
    }
  }
  assert.deepEqual(offenders, [], `mobile .shell rules must keep the pinned shell: ${offenders.join(' | ')}`);
  // Every mobile .shell rule must pin the shell to the viewport with a
  // fallback: --app-vh (visualViewport) over 100vh over 100dvh.
  const mobileShellRules = mobileBlocks
    .flatMap((block) => [...block.body.matchAll(/\.shell\s*\{([^}]*)\}/g)].map((m) => m[1]));
  assert.ok(mobileShellRules.length > 0, 'a mobile block styles the shell');
  for (const rule of mobileShellRules) {
    assert.match(rule, /height:\s*var\(--app-vh,\s*100d?vh\)/, 'shell height is visualViewport-driven with a static fallback');
    assert.match(rule, /overflow:\s*hidden/, 'the shell clips instead of growing the document');
  }
});

test('#124: mobile .chat-panel rules must not set fixed heights that overflow the viewport', () => {
  for (const block of mobileBlocks) {
    for (const m of block.body.matchAll(/\.chat-panel\s*\{([^}]*)\}/g)) {
      const rule = m[1];
      assert.doesNotMatch(rule, /min-height:\s*\d+px/, `no pixel min-height on mobile .chat-panel (${block.condition})`);
      assert.doesNotMatch(rule, /height:\s*\d+d?vh/, `no fractional-viewport fixed height on mobile .chat-panel (${block.condition})`);
      // Whatever remains must keep the panel inside the flex column.
      if (/min-height/.test(rule)) assert.match(rule, /min-height:\s*0/, 'mobile .chat-panel may only zero its min-height');
    }
  }
  assert.doesNotMatch(style, /min-height:\s*760px/, 'the 760px chat-panel min-height regression is gone');
  assert.doesNotMatch(style, /85dvh/, 'the 85dvh chat-panel height regression is gone');
});

test('#124: html/body cannot scroll the document; the shell is pinned at every width', () => {
  assert.match(style, /html,\s*\nbody\s*\{[^}]*height:\s*100%/s, 'document height is fixed to 100%');
  assert.match(style, /body\s*\{[^}]*overflow:\s*hidden/s, 'body never scrolls');
  assert.match(style, /body\s*\{[^}]*overscroll-behavior:\s*none/s, 'overscroll chaining is disabled');
  // Desktop .shell rule unchanged (pinned shell with fallbacks).
  const desktopShell = /(?:^|\n)\.shell\s*\{([^}]*)\}/.exec(style)?.[1] ?? '';
  assert.match(desktopShell, /height:\s*100vh/, 'desktop shell pins with a 100vh fallback');
  assert.match(desktopShell, /height:\s*100dvh/, 'desktop shell pins with 100dvh');
  assert.match(desktopShell, /overflow:\s*hidden/, 'desktop shell clips');
  // Mobile: the shell height comes from --app-vh (see main.ts).
  assert.match(style, /--app-vh,\s*100d?vh/, 'mobile shell consumes the visualViewport custom property');
  assert.match(mainTs, /visualViewport/, 'main.ts installs the visualViewport handler');
  assert.match(mainTs, /--app-vh/, 'main.ts publishes the visualViewport height as --app-vh');
  assert.match(mainTs, /addEventListener\(\s*"resize"/, 'the handler reacts to keyboard viewport changes');
});

test('#124: the mobile breakpoints agree across stylesheets at 760px', () => {
  assert.doesNotMatch(style, /max-width:\s*740px/, 'style.css no longer uses its 740px breakpoint');
  assert.doesNotMatch(style, /min-width:\s*741px/, 'style.css desktop complements moved to 761px');
  assert.match(style, /max-width:\s*760px/, 'style.css uses the shared 760px breakpoint');
  assert.match(style, /min-width:\s*761px/, 'style.css desktop complements use 761px');
  assert.doesNotMatch(network, /max-width:\s*740px/, 'network.css stays on 760px');
  assert.match(network, /max-width:\s*760px/, 'network.css uses the shared 760px breakpoint');
  assert.match(mobile, /max-width:\s*760px/, 'mobile.css uses the shared 760px breakpoint');
  assert.doesNotMatch(network + mobile, /max-width:\s*740px/, 'no stylesheet keeps the old 740px breakpoint');
});

test('#124: the viewport meta and composer safe-area handling are in place', () => {
  const meta = /<meta\s+name="viewport"\s+content="([^"]+)"/.exec(indexHtml)?.[1] ?? '';
  assert.match(meta, /interactive-widget=resizes-content/, 'the soft keyboard resizes the layout viewport on Android');
  assert.match(meta, /viewport-fit=cover/, 'the layout extends under notches for safe-area insets');
  assert.match(
    style,
    /env\(safe-area-inset-bottom/,
    'the composer region pads for the iOS home-indicator safe area',
  );
});

test('#124: the stacked mobile column is constraint-correct (inspector + chat + composer)', () => {
  for (const block of mobileBlocks) {
    for (const m of block.body.matchAll(/\.inspector\s*\{([^}]*)\}/g)) {
      const rule = m[1];
      assert.doesNotMatch(rule, /min-height:\s*\d+px/, `mobile .inspector has no pixel min-height (${block.condition})`);
      if (/max-height/.test(rule)) {
        assert.doesNotMatch(rule, /min-height:\s*\d+px/, `a capped inspector cannot also demand pixels (${block.condition})`);
        const cap = Number(/max-height:\s*(\d+)vh/.exec(rule)?.[1] ?? '0');
        assert.ok(cap <= 40, `inspector cap (${cap}vh) leaves room for topbar + chat + composer`);
      }
    }
  }
  // The scroll area and composer stay inside the flex column.
  const chatScroll = /(?:^|\n)\.chat-scroll\s*\{([^}]*)\}/.exec(style)?.[1] ?? '';
  assert.match(chatScroll, /min-height:\s*0/, 'the chat scroll area can shrink inside the flex column');
  assert.match(chatScroll, /overflow:\s*auto/, 'only the chat scroll area scrolls');
  assert.match(mobileBlocks.map((b) => b.body).join('\n'), /env\(safe-area-inset-bottom/, 'composer padding includes the safe-area inset');
});
