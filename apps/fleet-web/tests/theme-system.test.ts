import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const fe = new URL('../apps/fleet-web-fe/', import.meta.url);
const tokens = readFileSync(new URL('src/design/tokens.css', fe), 'utf8');
const app = readFileSync(new URL('src/App.vue', fe), 'utf8');
const themeTs = readFileSync(new URL('src/design/theme.ts', fe), 'utf8');
const style = readFileSync(new URL('src/style.css', fe), 'utf8');

// Source files covered by the "no hardcoded colors outside the token file" gate.
const stylesheetFiles = [
  'src/style.css', 'src/network.css', 'src/jobs.css', 'src/mobile.css', 'src/extensions.css',
  'src/App.vue', 'src/components/DeviceOverview.vue', 'src/components/JsonView.vue',
  'src/components/NetworkSidebar.vue', 'src/components/HubOperations.vue', 'src/components/OperatorInputPanel.vue',
  'src/components/SidebarJobs.vue', 'src/components/TreeRow.vue',
];

test('theme token file defines dark default, light mode and extra color themes', () => {
  assert.match(tokens, /:root \{/, 'dark is the default token set');
  assert.match(tokens, /:root\[data-theme-mode="light"\] \{/, 'light mode override exists');
  assert.match(tokens, /:root\[data-theme="amber"\] \{/, 'amber color theme exists');
  assert.match(tokens, /:root\[data-theme="violet"\] \{/, 'violet color theme exists');
  assert.match(tokens, /:root\[data-theme="amber"\]\[data-theme-mode="light"\] \{/, 'amber themes light mode too');
  assert.match(tokens, /:root\[data-theme="violet"\]\[data-theme-mode="light"\] \{/, 'violet themes light mode too');
  assert.match(tokens, /--accent-rgb: 0 216 127/, "Fleet green #00d87f preserved as dark default accent");
  for (const token of ['--background', '--foreground', '--card', '--border', '--accent', '--muted-foreground', '--primary', '--font-sans', '--radius']) {
    assert.match(tokens, new RegExp(token.replace(/[-]/g, '\\-') + ':'), `${token} defined`);
  }
});

test('every color in component stylesheets resolves to a theme token', () => {
  const offenders: string[] = [];
  for (const f of stylesheetFiles) {
    const src = readFileSync(new URL(f, fe), 'utf8');
    for (const match of src.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) offenders.push(`${f}: ${match[0]}`);
  }
  assert.deepEqual(offenders, [], `hardcoded hex colors outside tokens.css: ${offenders.join(', ')}`);
});

test('dark-only color-scheme hardcode is gone; mode is token-driven', () => {
  assert.doesNotMatch(style, /color-scheme:\s*dark/);
  assert.match(tokens, /color-scheme: dark/, 'dark default declared in tokens');
  assert.match(tokens, /color-scheme: light/, 'light color-scheme declared in tokens');
});

test('theme engine persists mode and color theme in local storage', () => {
  assert.match(themeTs, /localStorage\.setItem\(MODE_KEY/);
  assert.match(themeTs, /localStorage\.setItem\(COLOR_KEY/);
  assert.match(themeTs, /"fleet:theme-mode"/);
  assert.match(themeTs, /"fleet:theme-color"/);
  assert.match(themeTs, /prefers-color-scheme: dark/, 'system default follows OS preference');
  assert.match(themeTs, /addEventListener\("change", apply\)/, 'system mode tracks OS changes live');
});

test('header theme picker selects mode and color theme without reload', () => {
  assert.match(app, /aria-label="Theme settings"/);
  assert.match(app, /role="radiogroup" aria-label="Appearance"/);
  assert.match(app, /role="radiogroup" aria-label="Color theme"/);
  for (const mode of ['system', 'light', 'dark']) {
    assert.match(app, new RegExp(`pickThemeMode\\('${mode}'\\)`));
  }
  for (const color of ['green', 'amber', 'violet']) {
    assert.match(app, new RegExp(`pickThemeColor\\('${color}'\\)`));
  }
  assert.match(app, /dismissThemeMenu/, 'picker closes on outside pointerdown like the creation menu');
});

test('theme engine applies resolved mode and color to <html> attributes', async () => {
  const store = new Map<string, string>();
  const attrs = new Map<string, string>();
  const element = {
    dataset: {} as Record<string, string>,
    style: { colorScheme: '' },
    setAttribute: (n: string, v: string) => attrs.set(n, v),
  };
  const savedDocument = globalThis.document;
  const savedLS = globalThis.localStorage;
  const savedMM = globalThis.matchMedia;
  // @ts-expect-error test stubs
  globalThis.document = { documentElement: element };
  // @ts-expect-error test stubs
  globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  // @ts-expect-error test stubs
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  try {
    const { initTheme, setThemeMode, setColorTheme, getThemeMode, getColorTheme } = await import(
      '../apps/fleet-web-fe/src/design/theme.ts'
    );
    const state = initTheme();
    assert.equal(state.mode, 'system');
    assert.equal(state.color, 'green');
    assert.equal(element.dataset.themeMode, 'light', 'system mode resolves to light when OS is light');
    assert.equal(element.dataset.theme, 'green');

    store.set('fleet:theme-mode', 'dark');
    store.set('fleet:theme-color', 'amber');
    const restored = initTheme();
    assert.equal(restored.mode, 'dark');
    assert.equal(restored.color, 'amber');

    setThemeMode('light');
    setColorTheme('violet');
    assert.equal(getThemeMode(), 'light');
    assert.equal(getColorTheme(), 'violet');
    assert.equal(store.get('fleet:theme-mode'), 'light');
    assert.equal(store.get('fleet:theme-color'), 'violet');
    assert.equal(element.dataset.themeMode, 'light');
    assert.equal(element.dataset.theme, 'violet');
  } finally {
    globalThis.document = savedDocument;
    globalThis.localStorage = savedLS;
    globalThis.matchMedia = savedMM;
  }
});

test('the MeAll two-triangle mark is fully replaced by the network-of-agents icon', () => {
  assert.equal(existsSync(new URL('public/icons/meall-mark.svg', fe).pathname), false, 'old mark removed');
  assert.equal(existsSync(new URL('public/icons/fleet-network.svg', fe).pathname), true, 'new icon exists');
  const icon = readFileSync(new URL('public/icons/fleet-network.svg', fe), 'utf8');
  assert.match(icon, /<circle/, 'nodes motif');
  assert.match(icon, /stroke/, 'edges motif');
  for (const f of ['src/App.vue', 'src/components/AgentView.vue', 'index.html']) {
    const src = readFileSync(new URL(f, fe), 'utf8');
    assert.ok(
      /fleet-network(-[a-z]+)?\.svg|appIconUrl/.test(src),
      `${f} references the new icon (static default or reactive resolution)`,
    );
    assert.doesNotMatch(src, /meall-mark\.svg/, `${f} no longer references the old mark`);
  }
});

test('dark-mode --on-accent is light for every theme; light mode keeps dark ink on the base accent', () => {
  const luminance = (hex: string): number => {
    let h = hex.replace('#', '');
    if (h.length === 3) h = [...h].map(c => c + c).join('');
    const c = (i: number) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * c(0) + 0.7152 * c(2) + 0.0722 * c(4);
  };
  const normalizeHex = (hex: string): string => {
    let h = hex.replace('#', '').toLowerCase();
    if (h.length === 3) h = [...h].map(c => c + c).join('');
    return h;
  };
  const resolve = (sel: string, token: string): string | undefined => {
    const block = tokens.split(sel)[1]?.split('}')[0];
    if (!block) return undefined;
    const decl = block.match(new RegExp(token + ':\\s*([^;]+);'));
    return decl?.[1].trim();
  };
  const themes = ['green', 'amber', 'violet', 'blue', 'cyan', 'teal', 'rose', 'pink', 'orange', 'indigo', 'slate', 'red'];
  for (const theme of themes) {
    const darkSel = theme === 'green' ? ':root {' : `:root[data-theme="${theme}"] {`;
    const dark = resolve(darkSel, '--on-accent');
    assert.ok(dark, `${theme}: dark-mode --on-accent defined`);
    assert.match(dark, /^#/, `${theme}: dark-mode --on-accent is a concrete hex, not a var`);
    assert.ok(luminance(dark!) > 0.5, `${theme}: dark-mode --on-accent (${dark}) is light`);
    const lightSel = theme === 'green'
      ? ':root[data-theme-mode="light"] {'
      : `:root[data-theme="${theme}"][data-theme-mode="light"] {`;
    const expected = theme === 'green' ? '#06251a' : '#ffffff';
    const light = resolve(lightSel, '--on-accent');
    if (theme === 'green' || ['amber', 'violet'].includes(theme)) {
      assert.ok(light, `${theme}: light-mode --on-accent defined`);
      assert.equal(normalizeHex(light!), normalizeHex(expected), `${theme}: light-mode --on-accent unchanged (${expected})`);
    } else {
      // Monochrome themes keep a single declaration for both modes; it must already be light.
      assert.equal(light, undefined, `${theme}: no separate light override`);
      assert.equal(normalizeHex(dark!), normalizeHex(expected), `${theme}: single-mode --on-accent is light (${expected})`);
    }
  }
  // amber/violet no longer carry dark ink in dark mode (regression guard for the old values).
  assert.match(tokens, /:root\[data-theme="amber"\] \{[\s\S]*?--on-accent: #f5f7f5;/);
  assert.match(tokens, /:root\[data-theme="violet"\] \{[\s\S]*?--on-accent: #f5f7f5;/);
  assert.doesNotMatch(tokens, /--on-accent: #07130d/);
  assert.doesNotMatch(tokens, /--on-accent: #201604/);
  assert.doesNotMatch(tokens, /--on-accent: #1b1033/);
});

test('accent-filled controls keep consuming var(--on-accent) with no hardcoded label colors', () => {
  const button = readFileSync(new URL('src/design/Button.vue', fe), 'utf8');
  const overview = readFileSync(new URL('src/components/DeviceOverview.vue', fe), 'utf8');
  const primaryRule = button.match(/\.fleet-btn--primary\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(primaryRule, /color:\s*var\(--on-accent\)/, 'primary button label uses the token');
  const dangerRule = button.match(/\.fleet-btn--danger\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(dangerRule, /color:\s*var\(--on-accent\)/, 'danger button label uses the token');
  const banner = style.match(/\.[\w-]*banner[\w-]*\s*\{[^}]*--on-accent[^}]*\}/g) ?? [];
  assert.ok(banner.length > 0, 'accent-filled floating banner uses the token');
  for (const rule of banner) assert.match(rule, /var\(--on-accent\)/);
  const actionLink = [...overview.matchAll(/\.action-link[^\n]*/g)].map(m => m[0]).find(s => s.includes('--on-accent')) ?? '';
  assert.match(actionLink, /var\(--on-accent\)/, 'accent-filled action link uses the token');
  for (const src of [button, overview]) {
    assert.doesNotMatch(src, /\.fleet-btn--primary[^}]*color:\s*#[0-9a-fA-F]{3,8}/, 'no hardcoded primary label color');
    assert.doesNotMatch(src, /\.action-link[^}]*color:\s*#[0-9a-fA-F]{3,8}/, 'no hardcoded action-link label color');
  }
});

test('composer variant backgrounds resolve through each palette without send overrides', () => {
 const button=readFileSync(new URL('src/design/Button.vue',fe),'utf8');
 for(const file of ['src/style.css','src/network.css','src/mobile.css','src/components/Composer.vue']) {
  const css=readFileSync(new URL(file,fe),'utf8');
  assert.doesNotMatch(css,/[^{}]*\.send(?![-\w])[^{}]*\{[^{}]*\bbackground(?:-color)?\s*:/);
 }
 const rules=[...tokens.matchAll(/(:root(?:\[[^\]]+\])*)\s*\{([^}]+)\}/g)];
 const themes=new Set(['green',...Array.from(tokens.matchAll(/data-theme="([^"]+)"/g),m=>m[1])]);
 for(const theme of themes) for(const mode of ['light','dark']) {
  const vars=new Map<string,string>();
  for(const [,sel,body] of rules) if([...sel.matchAll(/data-(theme(?:-mode)?)="([^"]+)"/g)].every(([,key,v])=>v===(key==='theme'?theme:mode)))
   for(const [,k,v] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars.set(k,v.trim());
  for(const hover of [false,true]) for(const variant of ['primary','danger']) {
   const selector=`.fleet-btn--${variant}${hover?':hover:not(:disabled)':''} {`;
   const token=button.split(selector)[1]?.split('}')[0].match(/background:\s*var\((--[\w-]+)\)/)?.[1];
   assert.equal(token,variant==='primary'?(hover?'--accent-hover':'--accent'):(hover?'--danger':'--danger-deep'));
   const value=vars.get(token!); assert.ok(value); assert.match(value.startsWith('var(')?vars.get(value.slice(4,-1))! : value,/^#/);
  }
 }
 assert.match(style,/\.send\.fleet-btn--danger:focus-visible\s*\{\s*outline-color:\s*var\(--danger\)/);
});
