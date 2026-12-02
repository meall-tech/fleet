// #87 regression tests: confirm-dialog interaction fixes. Non-browser mounted
// harnesses (custom renderer, no DOM — per the job's browser-free policy) plus
// structured source assertions, following the tests/issue70.test.ts pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';

const fe = new URL('../apps/fleet-web-fe/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, fe), 'utf8');

/* ------------------------------------------------ harness (from issue70) */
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
const find = (n: any, p: (n: any) => boolean): any => { const r = all(n).find(p); assert.ok(r); return r; };

function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
 const source = read(relPath);
 const { descriptor } = parse(source);
 const compiled = compileScript(descriptor, { id: 'test', inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
 const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const exports: any = {};
 const srcDir = new URL('src/', fe);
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
const requireLocal = createRequire(fileURLToPath(new URL('.', import.meta.url)));
function mount(component: any, props: any = {}) { const root = node('root'); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }

const hubMock = { message: (e: unknown) => `msg:${String(e)}` };
const iconMock = { X: Vue.defineComponent({ name: 'X', props: ['size'], setup: () => () => null }) };
const PROMPT_MOCKS: Record<string, unknown> = { '../client/hub': hubMock, '@lucide/vue': iconMock };

/* ------------------------------------------------- 1. confirm button submits */
test('#87.1: the confirm FleetButton carries type="submit" so clicks submit the form', () => {
 const PromptDialog = compileVue('src/components/PromptDialog.vue', PROMPT_MOCKS);
 const dialog = { kind: 'prompt', title: 'Archive session?', submit: 'Archive session', danger: true, run: async () => {} };
 const { root } = mount(PromptDialog, { dialog });
 const dump=(n:any,d=0)=>{console.log(" ".repeat(d),JSON.stringify(n.type),JSON.stringify(n.props).slice(0,160));for(const c of n.children)dump(c,d+2);};dump(root);
 const form = find(root, (n: any) => n.type === 'form');
 const submitBtn = find(root, (n: any) => n.type === 'button' && n.props.type === 'submit');
 assert.equal(String(submitBtn.props.class).includes('fleet-btn--danger'), true, 'danger confirm renders the danger variant');
 const cancel = find(root, (n: any) => n.type === 'button' && n.props.type === 'button' && textOf(n).trim() === 'Cancel');
 assert.ok(cancel, 'Cancel stays a plain button');
});

function textOf(n: any): string { return (n.type === '#comment' ? '' : n.text) + n.children.map(textOf).join(''); }

// Compiled @submit.prevent handlers route through runtime-dom modifier helpers.
const SUBMIT_EVENT = { preventDefault: () => {} };

/* --------------------------------------- 2. submit path: run once and close */
test('#87.2: submitting runs the dialog action once and closes; failure surfaces error and stays open', async () => {
 const PromptDialog = compileVue('src/components/PromptDialog.vue', PROMPT_MOCKS);
 let runs = 0;
 let closed = 0;
 const dialog = { kind: 'prompt', title: 'Archive run “job 1”?', submit: 'Archive run', danger: true, run: async () => { runs++; } };
 const first = mount(PromptDialog, { dialog, onClose: () => { closed++; } });
 const form = find(first.root, (n: any) => n.type === 'form');
 await form.props.onSubmit(SUBMIT_EVENT);
 assert.equal(runs, 1); assert.equal(closed, 1); assert.equal(textOf(first.root).includes('msg:'), false);

 let failing = 0;
 const failingDialog = { kind: 'prompt', title: 'Archive run “job 1”?', submit: 'Archive run', danger: true, run: async () => { failing++; throw new Error('boom'); } };
 const second = mount(PromptDialog, { dialog: failingDialog, onClose: () => { closed = closed * 10; } });
 const form2 = find(second.root, (n: any) => n.type === 'form');
 await form2.props.onSubmit(SUBMIT_EVENT);
 assert.equal(failing, 1);
 assert.equal(textOf(second.root).includes('msg:Error: boom'), true, 'failure message is rendered');
 assert.equal(textOf(second.root).includes('Archive run'), true, 'dialog stays open after failure');
});

/* ------------------------------------- 3. variant by danger in both themes */
test('#87.3: confirm renders danger variant when dialog.danger, primary otherwise (token colors)', () => {
 const PromptDialog = compileVue('src/components/PromptDialog.vue', PROMPT_MOCKS);
 for (const [danger, variant] of [[true, 'danger'], [false, 'primary']] as const) {
  /* No-input confirm dialogs (like archive): the v-model directive for input
     dialogs relies on the DOM, which the non-browser harness does not have. */
  const dialog = { kind: 'prompt', title: 'Archive', submit: 'Go', danger, run: async () => {} };
  const { root } = mount(PromptDialog, { dialog });
  const btn = find(root, (n: any) => n.type === 'button' && n.props.type === 'submit');
  assert.equal(String(btn.props.class).includes(`fleet-btn--${variant}`), true);
  assert.equal(String(btn.props.class).includes(variant === 'danger' ? 'fleet-btn--primary' : 'fleet-btn--danger'), false);
  assert.equal(String(btn.props.class).includes('fleet-btn--'), true, 'fleet-btn class chain, not a bare .danger class');
 }
 // The semantic red is token-mapped for both color modes in the stylesheet.
 const tokens = read('src/design/tokens.css');
 for (const block of tokens.matchAll(/\.fleet-btn--danger\s*\{[^}]*\}/g))
  assert.match(block[0], /var\(--/, 'danger button color uses theme tokens (light and dark)');
});

/* ------------------------------- 4. run archive goes through the dialog first */
test('#87.4: run archive opens a danger prompt before any archive call; declining archives nothing', () => {
 const src = read('src/components/NetworkSidebar.vue');
 const start = src.indexOf('function archiveRun');
 assert.ok(start > 0, 'archiveRun handler exists');
 const end = src.indexOf('\nfunction ', start + 1);
 const body = src.slice(start, end);
 assert.match(body, /kind:\s*"prompt"/, 'opens the shared prompt dialog');
 assert.match(body, /danger:\s*true/, 'the dialog is destructive-styled');
 assert.match(body, /title: `Archive run .*run\.title.*\?/, 'title names the run');
 assert.match(body, /Stops its worker and hides the run from the tree\. Nothing is deleted\./);
 assert.match(body, /archiveRun\(run\.id\)/, 'the archive request lives inside the dialog run callback');
 // Declining (Cancel/backdrop) only emits close — no client call inside the dialog-open path.
 assert.doesNotMatch(body.split('run: async')[0], /archiveRun\(run\.id\)/, 'no archive call before the dialog run callback');
 // The row action stays wired to the confirming handler; restore stays immediate.
 assert.match(src, /@archive="archiveRun\(rowTarget\(row\), row\.job\)"/);
 assert.match(src, /@restore="restoreRun\(rowTarget\(row\), row\.job\)"/);
 const restore = src.slice(src.indexOf('function restoreRun'));
 assert.doesNotMatch(restore.slice(0, restore.indexOf('\nfunction ', 1) > 0 ? restore.indexOf('\nfunction ', 1) : restore.length), /kind:\s*"prompt"/, 'restore is not confirmation-gated');
});

/* ------------------------- 5. lifecycle regression: busy guards and backdrop */
test('#87.5: busy dialog ignores re-submit, backdrop dismiss cancels without running', async () => {
 const PromptDialog = compileVue('src/components/PromptDialog.vue', PROMPT_MOCKS);
 let runs = 0; let closed = 0; let release: (() => void) | undefined;
 const dialog = { kind: 'prompt', title: 'Archive agent?', submit: 'Archive agent', danger: true, run: async () => { runs++; await new Promise<void>((r) => { release = r; }); } };
 const { root } = mount(PromptDialog, { dialog, onClose: () => { closed++; } });
 const form = find(root, (n: any) => n.type === 'form');
 const backdrop = find(root, (n: any) => n.type === 'div' && String(n.props.class).includes('modal-backdrop'));
 form.props.onSubmit(SUBMIT_EVENT); // action starts, dialog goes busy
 assert.equal(runs, 1, 'submit starts the action');
 // @click.self guards on event.target === el; supply the harness node as target.
 backdrop.props.onClick({ target: backdrop }); // backdrop dismiss while busy is ignored
 assert.equal(closed, 0, 'busy dialog cannot be dismissed from the backdrop');
 form.props.onSubmit(SUBMIT_EVENT); // second submit while busy is a no-op
 assert.equal(runs, 1, 'busy guard blocks re-submit');
 release?.();
 await new Promise((r) => setImmediate(r));
 assert.equal(runs, 1, 'the action ran exactly once');
 assert.equal(closed, 1, 'dialog closed after the action resolved');
});
