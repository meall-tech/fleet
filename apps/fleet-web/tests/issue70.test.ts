// #70 regression tests: per-theme app icons, shared Button primitive, chatcn
// base components, composer visibility/model dropdown, mobile density rework
// and pack UI token sharing. Non-browser: mounted custom-renderer harnesses
// (no DOM) plus source-level assertions, per the job's browser-free policy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
import { fitComposer } from '../apps/fleet-web-fe/src/components/composerFit';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const fe = new URL('../apps/fleet-web-fe/', import.meta.url);
const fePath = fileURLToPath(fe);
const read = (f: string) => readFileSync(fePath + f, 'utf8');

/* ---------------------------------------------------------------- helpers */
let focusedHost: any = null;
function node(type = '', text = ''): any { return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null, focus() { focusedHost = this; } }); }
const renderer = Vue.createRenderer<any, any>({
 createElement: node, createText: (t: string) => node('#text', t), createComment: (t: string) => node('#comment', t),
 setText: (n: any, t: string) => { n.text = t; }, setElementText: (n: any, t: string) => { n.text = t; n.children = []; },
 parentNode: (n: any) => n.parent, nextSibling: (n: any) => n.parent?.children[n.parent.children.indexOf(n) + 1],
 patchProp: (n: any, k: string, _p: any, v: any) => { n.props[k] = v; },
 insert(n: any, p: any, a: any) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = p; const i = a ? p.children.indexOf(a) : -1; p.children.splice(i < 0 ? p.children.length : i, 0, n); },
 remove(n: any) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = null; },
});
const all = (n: any): any[] => [n, ...n.children.flatMap(all)];
const text = (n: any): string => (n.type === '#comment' ? '' : n.text) + n.children.map(text).join('');
const find = (n: any, p: (n: any) => boolean): any => { const r = all(n).find(p); assert.ok(r); return r; };

function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
 const source = readFileSync(new URL(`../apps/fleet-web-fe/${relPath}`, import.meta.url), 'utf8');
 const { descriptor } = parse(source);
 const compiled = compileScript(descriptor, { id: 'test', inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
 const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const exports: any = {};
 const srcDir = new URL('../apps/fleet-web-fe/src/', import.meta.url);
 const resolveId = (id: string) => (!id.startsWith('.') ? id : new URL(id.replace(/^\.\.\//, ''), srcDir).href);
 const req = (id: string) => {
  if (id in mocks) return mocks[id];
  const resolved = resolveId(id);
  if (resolved.endsWith('.vue')) return compileVue(resolved.replace(/^.*apps\/fleet-web-fe\//, ''));
  return requireLocal(resolved);
 };
 new Function('require', 'exports', code)(req, exports);
 return exports.default;
}
function mount(component: any, props: any = {}) { const root = node('root'); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }
const require_ = createRequire(import.meta.url);
const requireLocal = createRequire(fileURLToPath(new URL(".", import.meta.url)));

/* -------------------------------------------------- 1. per-theme app icons */
test('#70.1: one icon variant per color theme with matching gradients', () => {
 for (const [theme, stops] of [['green', ['#00b56b', '#00e591']], ['amber', ['#d97706', '#fbbf24']], ['violet', ['#7c3aed', '#a78bfa']]] as const) {
  const svg = read(`public/icons/fleet-network-${theme}.svg`);
  for (const stop of stops) assert.ok(svg.includes(`stop-color="${stop}"`), `${theme} gradient stop ${stop}`);
  assert.ok(svg.includes('fleet-node'), 'theme-local gradient id');
 }
 // Static green default preserved for no-JS/first paint.
 assert.ok(readFileSync(new URL('index.html', fe), 'utf8').includes('/icons/fleet-network.svg'));
});

test('#70.1: icon resolution module maps themes and swaps favicon/theme-color reactively', async () => {
 const src = read('src/design/appIcon.ts');
 assert.match(src, /APP_ICON_FILES/, 'per-theme file map');
 assert.match(src, /applyAppIcon/, 'runtime swap helper');
 assert.match(src, /initAppIcon/, 'boot-time installation');
 // Pure helpers behave for every theme.
 const mod = await import(new URL('src/design/appIcon.ts', fe).href);
 for (const theme of ['green', 'amber', 'violet'] as const) {
  assert.equal(mod.appIconPathFor(theme), `/icons/fleet-network-${theme}.svg`);
  assert.ok(mod.themeColorFor(theme, 'light').startsWith('#'));
  assert.ok(mod.themeColorFor(theme, 'dark').startsWith('#'));
 }
 // Runtime swap against a stub document (no browser).
 const savedDoc = globalThis.document;
 const links: Record<string, any> = {};
 globalThis.document = {
  querySelector: (sel: string) => (links[sel] ??= { href: '', content: '', media: '' }),
  querySelectorAll: (sel: string) => [links[sel] ??= { href: '', content: '', media: '' }],
 } as any;
 mod.applyAppIcon();
 assert.equal(links['link[rel="icon"]'].href, '/icons/fleet-network-green.svg');
 assert.ok(links['meta[name="theme-color"]'].content.startsWith('#'));
 globalThis.document = savedDoc;
 // Brandmark, welcome symbol and agent orb resolve reactively.
 assert.match(read('src/App.vue'), /appIconUrl/, 'brandmark/welcome resolution');
 assert.match(read('src/components/AgentView.vue'), /appIconUrl/, 'agent-orb resolution');
 assert.match(read('src/main.ts'), /initAppIcon/, 'installed at boot');
});

/* ------------------------------------------ 2. shared Button primitive */
test('#70.2: FleetButton is the only <button> element in app templates', () => {
 const dir = fePath + 'src/components/';
 const files = [...['src/App.vue'], ...require_('node:fs').readdirSync(dir).filter((f: string) => f.endsWith('.vue')).map((f: string) => `src/components/${f}`)];
 for (const f of files) {
  const src = read(f);
  const matches = src.match(/<button\b/g) ?? [];
  if (f.endsWith('TranscriptItem.vue')) {
   /* #80 item 4: the fork affordance is a bare icon-only control; FleetButton's
      boxed presentation was deliberately dropped for this one action. */
   for (const m of src.match(/<button\b[^>]*/g) ?? [])
    assert.match(m, /class="fork-button"/, `raw button in TranscriptItem is the fork icon: ${m}`);
   continue;
  }
  assert.equal(matches.length, 0, `${f} renders no raw <button> (FleetButton primitive owns the element)`);
 }
 assert.match(read('src/design/Button.vue'), /<button/, 'the primitive itself owns the single button element');
 // Variants, sizes, icon-only, loading and disabled are documented props.
 const btn = read('src/design/Button.vue');
 for (const variant of ['primary', 'secondary', 'ghost', 'icon', 'danger']) assert.ok(btn.includes(`"${variant}"`), `variant ${variant}`);
 for (const size of ['"sm"', '"md"']) assert.ok(btn.includes(size), `size ${size}`);
 assert.match(btn, /iconOnly/);
 assert.match(btn, /loading/);
 assert.match(btn, /disabled/);
});

test('#70.2: FleetButton renders variants, sizes and loading state (mounted, non-browser)', () => {
 const Button = compileVue('src/design/Button.vue');
 const html = (props: any, slot = 'Go') => { const { root } = mount(Button, props); return text(root); };
 const classes = (props: any) => { const { root } = mount(Button, props); return find(root, n => n.type === 'button').props.class; };
 assert.equal(String(classes({ variant: 'primary' })).split(' ').join(' '), 'fleet-btn fleet-btn--primary fleet-btn--md');
 assert.ok(String(classes({ variant: 'danger', size: 'sm' })).includes('fleet-btn--danger'));
 assert.ok(classes({ iconOnly: true }).includes('fleet-btn--icon-only'));
 const loading = find((() => { const { root } = mount(Button, { loading: true }); return root; })(), n => n.type === 'button');
 assert.equal(loading.props.disabled, true, 'loading disables the control');
 assert.ok(loading.children.some((c: any) => c.type === 'span' && String(c.props.class).includes('fleet-btn__spinner')), 'spinner rendered');
 const SlotHost = Vue.defineComponent({ setup: () => () => Vue.h(Button, { variant: 'secondary' }, { default: () => ['Go'] }) });
 const { root: slotRoot } = mount(SlotHost);
 assert.equal(text(slotRoot).includes('Go'), true, 'slot content renders');
});

test('#70.2: no leftover component-local button overrides in global stylesheets', () => {
 const style = read('src/style.css');
 const network = read('src/network.css');
 const jobs = read('src/jobs.css');
 const mobile = read('src/mobile.css');
 assert.doesNotMatch(network, /\.primary\.danger\s*\{/, 'network.css variant override removed');
 assert.doesNotMatch(jobs, /\.job-def-last \.text-button\s*\{/, 'jobs.css text-button override removed');
 assert.doesNotMatch(jobs, /\.task-row \.text-button\s*\{/, 'jobs.css task-row override removed');
 assert.doesNotMatch(style, /^\.primary\s*\{/m, 'generic .primary block removed (now the fleet-btn--primary variant)');
 assert.doesNotMatch(style, /^\.icon-button\s*\{/m, 'generic .icon-button block removed (now the fleet-btn--icon variant)');
 assert.doesNotMatch(style, /^\.text-button\s*\{/m, 'generic .text-button block removed (now the fleet-btn--ghost variant)');
 assert.doesNotMatch(mobile, /\.primary\.small\s*\{/, 'mobile primary.small override removed');
});

/* --------------------------------- 3. chatcn-pattern base components */
const primitives = ['Input', 'Select', 'DropdownMenu', 'Tabs', 'Card', 'Badge', 'Switch'] as const;

test('#70.3: base-component layer exists in src/design with an export barrel', () => {
 for (const name of primitives) assert.equal(existsSync(new URL(`src/design/${name}.vue`, fe).pathname), true, `${name}.vue exists`);
 const barrel = read('src/design/index.ts');
 for (const name of primitives) assert.ok(barrel.includes(name), `barrel exports ${name}`);
});

test('#70.3: primitives render their props/slots/aria contracts (mounted, non-browser)', () => {
 // Badge tones
 const Badge = compileVue('src/design/Badge.vue');
 for (const tone of ['accent', 'success', 'warn', 'danger']) {
  const { root } = mount(Badge, { tone });
  const el = find(root, n => n.type === 'span');
  assert.ok(String(el.props.class).includes(`fleet-badge--${tone}`));
 }
 // Switch toggles aria-checked and emits update:modelValue
 const Switch = compileVue('src/design/Switch.vue');
 let flipped = false;
 const { root } = mount(Switch, { modelValue: false, label: 'Autosave', 'onUpdate:modelValue': (v: boolean) => { flipped = v; } });
 const sw = find(root, n => n.type === 'button');
 assert.equal(sw.props['aria-checked'], false);
 sw.props.onClick();
 assert.equal(flipped, true, 'switch emits update:modelValue');
 // Tabs render the tablist with active selection and badge counts
 const Tabs = compileVue('src/design/Tabs.vue');
 const { root: tabsRoot } = mount(Tabs, {
  active: 'state',
  tabs: [{ id: 'session', label: 'Session' }, { id: 'state', label: 'State', badge: 2 }],
 });
 const tabEls = all(tabsRoot).filter(n => n.props?.role === 'tab');
 assert.equal(tabEls.length, 2);
 assert.equal(tabEls[0].props['aria-selected'], false);
 assert.equal(tabEls[1].props['aria-selected'], true);
 assert.ok(text(tabsRoot).includes('2'), 'badge count rendered');
 // Select renders native options via slot
 const Select = compileVue('src/design/Select.vue');
 const { root: selRoot } = mount(Select, { modelValue: 'b', label: 'Pick' });
 assert.equal(find(selRoot, n => n.type === 'select').props['aria-label'], 'Pick');
 // Input forwards value
 const Input = compileVue('src/design/Input.vue');
 const { root: inRoot } = mount(Input, { modelValue: 'hello', placeholder: 'Say it' });
 const inputEl = find(inRoot, n => n.type === 'input');
 assert.equal(inputEl.props.value, 'hello');
 assert.equal(inputEl.props.placeholder, 'Say it');
 // Card renders tone class
 const Card = compileVue('src/design/Card.vue');
 const { root: cardRoot } = mount(Card, { tone: 'accent' });
 assert.ok(String(find(cardRoot, n => n.type === 'div').props.class).includes('fleet-card--accent'));
});

/* -------------------------------------- 5. composer visibility + model dropdown */
test('#70.5: composer controls remain available with progressive width fallback', () => {
 const view = read('src/components/AgentView.vue');
 const composer = read('src/components/Composer.vue');
 assert.match(composer, /import \{ fitComposer \} from "\.\/composerFit"/, 'production content-aware fitter wired into composer');
 assert.match(composer, /new ResizeObserver\(fit\)/, 'available-width changes trigger fitting');
 assert.match(composer, /new MutationObserver/, 'slot and label changes trigger fitting');
 assert.match(composer, /fitObserver\.disconnect\(\)/, 'replaced slot roots release old observations');
 assert.match(composer, /ref="toolbar" class="composer-toolbar"/, 'fitter measures the actual toolbar');
 assert.match(view, /class="mini-usage"/, 'mini-usage block present');
 assert.doesNotMatch(view, /v-if="!\(inspectorExpanded && ui\.tab === 'session'\)"/, 'the hiding gate is gone');
 assert.match(view, /<ComposerContext \/>/, 'scoped context shortcut rendered');
 assert.match(read('src/components/ComposerContext.vue'), /composer-context-shortcut/, 'context shortcut retains its fitting selector');
 assert.match(view, /<ModelDropdown \/>/, 'inline model dropdown rendered');
 assert.doesNotMatch(view, /composer-model-shortcut/, 'old dialog-opening shortcut replaced');
});

test('#70.5: actual fitting preserves controls that fit and restores them on growth', () => {
 const selectors = ['.context-info', '#composer-context-shortcut', '.model-select'];
 const controls = [60, 40, 100].map(width => ({ width, style: {
  display: '', removeProperty() { this.display = ''; },
 } }));
 const toolbar = {
  clientWidth: 250,
  get scrollWidth() { return Math.max(this.clientWidth, 100 + controls.reduce((sum, c) => sum + (c.style.display === 'none' ? 0 : c.width), 0)); },
  querySelector(selector: string) { return controls[selectors.indexOf(selector)]; },
 };
 const hidden = () => controls.map(c => c.style.display === 'none');
 fitComposer(toolbar as unknown as HTMLElement);
 assert.deepEqual(hidden(), [true, false, false]);
 toolbar.clientWidth = 199;
 fitComposer(toolbar as unknown as HTMLElement);
 assert.deepEqual(hidden(), [true, true, true]);
 toolbar.clientWidth = 300;
 fitComposer(toolbar as unknown as HTMLElement);
 assert.deepEqual(hidden(), [false, false, false]);
});

test('#70.5: model dropdown mirrors the queue-mode select and lists the model picker data', async () => {
 const dropdownSource = read('src/components/ModelDropdown.vue');
 assert.match(dropdownSource, /queue-mode/, 'styled like the Follow-up/Steer select');
 assert.match(dropdownSource, /data-testid="composer-model-select"/);
 assert.match(dropdownSource, /agentHandle[\s\S]*configure/, 'applies through the same configure flow as the models dialog');
 assert.match(dropdownSource, /models\.value/, 'lists the model picker data');
 const shared = read('src/style.css');
 assert.match(shared, /\/\* Shared by the queue-mode select and the composer model select[^\n]*\*\/\n\.queue-mode select \{/, 'one shared select treatment');
});

test('#70.5: ModelDropdown renders current model + full list (mounted, non-browser)', async () => {
 const models = Vue.ref([
  { id: 'm-a', provider: 'p1', name: 'Model A' },
  { id: 'm-b', provider: 'p1', name: 'Model B' },
 ]);
 const currentModel = Vue.ref(models.value[0]);
 let configured: unknown = null;
 const store = {
  models, currentModel, icon: () => 'x.png',
  agentHandle: Vue.ref({ configure: async (patch: unknown) => { configured = patch; return true; } }),
  attempt: async (fn: () => Promise<unknown>) => { await fn(); return true; },
  notify: (_m: string) => {}, refreshDetail: async () => {},
 };
 const Dropdown = compileVue('src/components/ModelDropdown.vue', {
 '../client/store': store,
 '../client/chat': { useChat: () => store, CHAT_KEY: Symbol('chat') },
});
 const { root } = mount(Dropdown);
 const select = find(root, n => n.type === 'select');
 const options = all(select).filter(n => n.type === 'option');
 assert.equal(options.length, 2, 'one option per model');
 assert.equal(select.props.value, 'p1/m-a', 'current model selected');
 assert.ok(all(root).some(n => n.props?.['data-testid'] === 'composer-model-select'));
 select.props.onChange({ target: { value: 'p1/m-b' } });
 await new Promise(r => setImmediate(r));
 await Vue.nextTick();
 assert.deepEqual((configured as any)?.model, { provider: 'p1', modelId: 'm-b' }, 'selection applies via configure');
});

/* ------------------------------------------------ 6. mobile density rework */
test('#70.6: mobile.css has no wholesale font downscaling and targets ~75% sizes', () => {
 const mobile = read('src/mobile.css');
 const sizes = [...mobile.matchAll(/font-size:\s*([0-9.]+)px/g)].map(m => Number(m[1]));
 assert.ok(sizes.length > 0, 'explicit mobile sizes remain');
 assert.equal(sizes.filter(s => s <= 6).length, 0, 'no sub-7px (≈50%) sizes remain');
 for (const s of sizes) assert.ok(s >= 9, `mobile font sizes stay ≥ 9px (found ${s}px)`);
 // Structural rules from #30/#50/#52 are kept.
 assert.match(mobile, /scrollbar-width:\s*none|::-webkit-scrollbar\s*\{[^}]*display:\s*none/, 'hidden scrollbars kept');
 assert.match(mobile, /\.inspector-tabs \{[^}]*overflow-x:\s*auto/, 'scrollable tab rail kept');
 assert.match(mobile, /chat-header \{ flex-wrap: nowrap/, 'compact header structure kept');
});

/* --------------------------------------------------- 7. pack UI tokens */
test('#70.7: pack UIs bundle the shared fleet tokens (shadow-DOM strategy)', () => {
 const canonical = readFileSync(new URL('../../../packs/fleet-tokens.css', import.meta.url), 'utf8');
 for (const pack of ['browser', 'watcher']) {
  const tokens = readFileSync(new URL(`../../../packs/${pack}/ui/fleet-tokens.js`, import.meta.url), 'utf8');
  const ui = readFileSync(new URL(`../../../packs/${pack}/ui/index.js`, import.meta.url), 'utf8');
  assert.match(tokens, /fleet-tokens\.css/, `canonical source noted in ${pack}`);
  assert.match(ui, /fleet-tokens\.js/, `${pack} ui entry bundles the tokens`);
  assert.match(ui, /\$\{fleetTokens\}/, `${pack} injects tokens into every shadow root`);
  assert.match(ui, /fleet-pack/, `${pack} roots adopt the shared control language`);
  // Same semantic vocabulary as the app: accent themes + light mode present.
  for (const token of ['--accent-rgb', '--line', '--elevated', 'data-theme="amber"', 'data-theme-mode="light"']) {
   assert.ok(canonical.includes(token), `canonical tokens define ${token}`);
  }
 }
});

/* --------------------------------------------- 4. sidebar panel primitives */
test('#70.4: sidebar tab panels adopt the new primitives (source review)', () => {
 assert.match(read('src/components/TasksPanel.vue'), /import Badge from "\.\.\/design\/Badge\.vue"/, 'TasksPanel uses the Badge primitive');
 assert.match(read('src/components/ExtensionsPanel.vue'), /import Badge from "\.\.\/design\/Badge\.vue"/, 'ExtensionsPanel uses the Badge primitive');
 assert.match(read('src/components/PackReviewCard.vue'), /import Badge from "\.\.\/design\/Badge\.vue"/, 'PackReviewCard uses the Badge primitive');
 const style = read('src/style.css');
 assert.match(style, /Inspector tab rail restyled onto the Tabs primitive language/, 'tab rail sources the primitive language');
});
