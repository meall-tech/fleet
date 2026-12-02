// Issue #81: durable job card parameter display. Non-browser unit tests (custom Vue host renderer,
// no browser, no rendered-geometry claims): tabled parameters, 120-char inline truncation, the
// zoom-to-details modal, and regression coverage that everything else on the card is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
import { inlineParamText, prettyParamText, JOB_PARAM_INLINE_LIMIT } from '../apps/fleet-web-fe/src/client/jobParams.ts';
const require = createRequire(import.meta.url);
let focusedHost: any = null;
// Dialog nodes simulate the real <dialog> state machine: showModal() throws InvalidStateError when
// the element is already open, exactly like a browser. patchProp mirrors an `open` attribute onto
// that state so an open-attribute/showModal conflict is caught by the tests.
let showModalCalls = 0;
let showModalErrors: unknown[] = [];
function node(type = '', text = ''): any {
 const n: any = Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null, focus() { focusedHost = this; } });
 if (type === 'dialog') {
  n.open = false;
  n.showModal = () => { showModalCalls++; if (n.open) { const err = new Error('InvalidStateError'); showModalErrors.push(err); throw err; } n.open = true; };
 }
 return n;
}
const renderer = Vue.createRenderer<any, any>({
 createElement: node, createText: text => node('#text', text), createComment: text => node('#comment', text),
 setText: (n,t) => { n.text=t; }, setElementText: (n,t) => { n.text=t; n.children=[]; },
 parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n)+1],
 patchProp: (n,k,_p,v) => { n.props[k]=v; if (n.type === 'dialog' && k === 'open') n.open = Boolean(v); },
 insert(n,p,a) { const old=n.parent; if(old){ const i=old.children.indexOf(n); if(i>=0) old.children.splice(i,1); } n.parent=p; const i=a&&a!==n&&p.children.includes(a)?p.children.indexOf(a):p.children.length; p.children.splice(i,0,n); },
 remove(n) { const old=n.parent; if(old){ const i=old.children.indexOf(n); if(i>=0) old.children.splice(i,1); } n.parent=null; },
});
function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
 const source = readFileSync(new URL(`../apps/fleet-web-fe/${relPath}`, import.meta.url),'utf8');
 const { descriptor } = parse(source);
 const compiled = compileScript(descriptor,{ id:'test', inlineTemplate:true, templateOptions:{compilerOptions:{hoistStatic:false}} });
 const code = ts.transpileModule(compiled.content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports: any = {};
const srcDir = new URL('../apps/fleet-web-fe/src/', import.meta.url);
const resolveId = (id: string) => {
  if (!id.startsWith('.')) return id;
  if (id.startsWith('./')) return new URL(id.replace('./', 'components/'), srcDir).href;
  if (id.startsWith('../design/') || id.startsWith('./design/')) return new URL(id.replace(/^\.\.\//, ''), srcDir).href;
  if (id === '../design') return new URL('design/index.ts', srcDir).href;
  if (id.startsWith('../')) return new URL(id.replace(/^\.\.\//, ''), srcDir).href;
  return id;
};
 const req = (id:string) => {
  if (id in mocks) return mocks[id];
  const resolved = resolveId(id);
  if (resolved.endsWith('.vue')) return compileVue(resolved.replace(/^.*apps\/fleet-web-fe\//, ''), mocks);
  return require(resolved);
 };
 new Function('require','exports',code)(req,exports);
 return exports.default;
}
function mount(component:any, props:any={}) { const root=node('root'); const app=renderer.createApp(component,props); app.mount(root); return {root,app}; }
function all(n:any):any[] { return [n,...n.children.flatMap(all)]; }
function find(root:any, predicate:(n:any)=>boolean) { const result=all(root).find(predicate); assert.ok(result); return result; }
function maybeFind(root:any, predicate:(n:any)=>boolean) { return all(root).find(predicate); }
const text=(n:any):string => (n.type==='#comment'?'':n.text)+n.children.map(text).join('');
const isButton=(n:any)=> n.type==='button';
const paramRows=(table:any)=>table.children.flatMap((c:any)=>c.children).filter((n:any)=>n.props['data-job-param']!==undefined);
const hasClass=(n:any,c:string)=>typeof n.props.class==='string' && n.props.class.split(/\s+/).includes(c);
const flush = () => new Promise(r => setTimeout(r, 0));
const clickEvent = () => ({ preventDefault(){}, stopPropagation(){}, bubbles: true, target:{}, currentTarget:{} } as any);
// A click on the dialog outside its inner section targets the dialog itself: target === currentTarget.
const outsideEvent = () => { const t = {} as any; return { preventDefault(){}, stopPropagation(){}, bubbles: true, target: t, currentTarget: t } as any; };

// The real sdk types stay untouched; the host renderer only needs the value helpers.
const sdkJobs = { jobRunDone: (r:any) => ['completed','failed','aborted','declined'].includes(r.status), JOB_RUNS_DOC: 'demo.job-runs' };
const clientJobs = {
 jobDef: (id:string) => ({ id, version: 1, title: 'Demo job', summary: 'Does demo things.', phases: [{ id:'p1', label:'Investigate', summary:'Look around.' },{ id:'p2', label:'Ship', summary:'Land it.' }], inputs: [], approval: false, resultPath: '/demo', seconds: 1 }),
 decide: () => undefined,
 stopRun: () => undefined,
 openAgent: () => undefined,
 pending: Vue.ref<string | undefined>(undefined),
 now: Vue.ref(1_000_000),
 seconds: (ms:number) => `${Math.round(ms/1000)}s`,
};

const baseRun = (over: Record<string, unknown> = {}) => ({
 id: 41, job: 'demo', run: 3, title: 'Demo job', startedBy: 'operator', status: 'running',
 startedAt: 0, input: {}, phases: [
  { id:'p1', label:'Investigate', status:'done', steps:[{ id:'s1', kind:'command', label:'git status', status:'done', iteration:1, at:1, ms:4 }] },
  { id:'p2', label:'Ship', status:'running', steps:[] },
 ], approval: undefined, error: undefined, background: true, phase: 'p2', ...over,
});
const load = () => compileVue('src/components/JobCard.vue', { '../client/jobs': clientJobs, '@sdk/jobs': sdkJobs });
const detailsDialog = (root:any) => maybeFind(root, n => n.type === 'dialog' && n.props['data-job-details-dialog'] !== undefined);
const openDetails = async (root:any) => {
 const zoom = find(root, n => isButton(n) && n.props['data-job-zoom'] !== undefined);
 zoom.props.onClick(clickEvent());
 await flush();
 const dialog = detailsDialog(root);
 assert.ok(dialog);
 // Same state machine as a real browser: freshly mounted element is closed, then showModal makes
 // it a real modal. An open-attribute/showModal conflict would have thrown InvalidStateError.
 assert.equal(dialog.open, true, 'dialog opened via showModal as a true modal (backdrop, Esc-cancel)');
 return { zoom, dialog };
};
// Reveal the hidden details view (it exists only while the modal is open).
const withDetailsOpen = async (root:any) => {
 assert.equal(detailsDialog(root), undefined, 'no duplicate card when closed');
 const { dialog } = await openDetails(root);
 return dialog;
};

test('inline card truncates every parameter value at the limit with an ellipsis indicator', () => {
 const long = 'x'.repeat(5000);
 const C = load();
 const { root } = mount(C, { run: baseRun({ input: { prompt: long, small: 'hi' } }) });
 const table = find(root, n => n.props['data-job-params'] !== undefined);
 const rows = paramRows(table);
 assert.equal(rows.length, 2);
 const value = (r:any) => text(r);
 const promptRow = rows.find((r:any) => value(r).includes(long.slice(0, JOB_PARAM_INLINE_LIMIT)));
 assert.ok(promptRow);
 const promptCell = find(promptRow, n => n.type === 'td');
 assert.equal(hasClass(promptCell, 'is-truncated'), true);
 assert.ok(text(promptCell).endsWith('…'));
 assert.ok(text(promptCell).length <= JOB_PARAM_INLINE_LIMIT + 1);
 const smallCell = find(rows.find((r:any) => value(r).includes('hi')), n => n.type === 'td');
 assert.equal(hasClass(smallCell, 'is-truncated'), false);
});

test('parameters render as a table with one name/value row per parameter', () => {
 const C = load();
 const { root } = mount(C, { run: baseRun({ input: { alpha: 'one', beta: 'two' } }) });
 const table = find(root, n => n.props['data-job-params'] !== undefined);
 assert.equal(table.type, 'table');
 const rows = paramRows(table);
 assert.equal(rows.length, 2);
 for (const row of rows) {
  const name = find(row, n => n.type === 'th');
  const value = find(row, n => n.type === 'td');
  assert.ok(text(name).length > 0);
  assert.ok(text(value).length > 0);
 }
});

test('zoom opens a real modal with all parameters untruncated; cancel, close button and outside click dismiss it', async () => {
 const long = 'y'.repeat(1000);
 const C = load();
 const { root } = mount(C, { run: baseRun({ input: { prompt: long, count: 7 } }) });
 assert.equal(detailsDialog(root), undefined, 'starts closed');
 const { dialog } = await openDetails(root);
 assert.equal(dialog.props['aria-label'], 'Job run details');
 assert.equal(dialog.open, true);
 assert.equal(showModalErrors.length, 0, 'showModal never called on an already-open element');
 const details = find(dialog, n => n.props['data-job-details'] !== undefined);
 assert.ok(text(details).includes(long), 'full untruncated value present in the modal');
 assert.ok(text(details).includes('count'), 'every parameter present, not only truncated ones');
 // The modal reuses the same run body: stepper and phases render there too.
 assert.ok(find(details, n => n.props.class === 'job-stepper'));
 // Close via the close button.
 find(dialog, n => isButton(n) && n.props['data-job-details-close'] !== undefined).props.onClick(clickEvent());
 await flush();
 assert.equal(detailsDialog(root), undefined);
 // Close via cancel/Esc (a modal dialog fires cancel on Esc).
 await openDetails(root);
 detailsDialog(root)!.props.onCancel(clickEvent());
 await flush();
 assert.equal(detailsDialog(root), undefined);
 // Close via click outside (the dialog itself is the click target outside the inner section).
 await openDetails(root);
 detailsDialog(root)!.props.onClick(outsideEvent());
 await flush();
 assert.equal(detailsDialog(root), undefined);
 assert.equal(showModalErrors.length, 0);
});

test('the details view mounts as a real modal: no open-attribute/showModal conflict, no swallowed InvalidStateError', async () => {
 // Source review against the established precedent: no :open binding on the <dialog>, and
 // showModal is guarded so it is only called on a closed element.
 const source = readFileSync(new URL('../apps/fleet-web-fe/src/components/JobCard.vue', import.meta.url), 'utf8');
 const dialogTag = source.slice(source.lastIndexOf('<dialog'), source.lastIndexOf('</dialog>'));
 assert.ok(!dialogTag.includes(':open'), 'no :open attribute binding on the details <dialog>');
 assert.ok(dialogTag.includes('v-if="zoomed"'), 'dialog mounts fresh so showModal runs on a closed element');
 assert.ok(source.includes('!el.open'), 'showModal guarded against an already-open dialog');
 assert.ok(!/\.catch\(\s*\(\s*\)\s*=>\s*undefined\s*\)/.test(source), 'no silent swallowing of showModal errors');
 // Behavioural: opening twice in a row is safe (the guard, not a swallowed throw, keeps it closed).
 const long = 'y'.repeat(200);
 const C = load();
 const { root } = mount(C, { run: baseRun({ input: { prompt: long } }) });
 await openDetails(root);
 const before = showModalCalls;
 await openDetails(root); // zoom button while already open: the guard means no second showModal on an open dialog
 assert.equal(showModalCalls, before, 'no showModal on an already-open dialog');
 assert.equal(showModalErrors.length, 0);
});

test('with long inputs, stepper, phases, steps, approval, error and Stop are exactly as before', async () => {
 const decisions: unknown[] = []; const stops: any[] = [];
 const jobs = { ...clientJobs, decide: (r:any, ok:boolean) => decisions.push(ok), stopRun: (r:any) => stops.push(r) };
 const C = compileVue('src/components/JobCard.vue', { '../client/jobs': jobs, '@sdk/jobs': sdkJobs });
 const run = baseRun({
  status: 'waiting', approval: 'pending',
  input: { prompt: 'z'.repeat(4000) },
  error: 'something went wrong',
  phases: [
   { id:'p1', label:'Investigate', status:'done', steps:[{ id:'s1', kind:'command', label:'git status', status:'done', iteration:1, at:1, ms:4 }] },
   { id:'p2', label:'Approve', status:'waiting', steps:[] },
  ],
 });
 const { root } = mount(C, { run });
 // Stepper, phases, steps.
 const stepper = find(root, n => n.props.class === 'job-stepper');
 assert.equal(stepper.children.filter(n => n.type === 'li').length, 2);
 assert.ok(find(root, n => n.props.class === 'job-phases'));
 assert.ok(text(find(root, n => n.props.class === 'job-phases')).includes('git status'));
 // Approval block with both decisions wired.
 const approval = find(root, n => n.props['aria-label'] === 'Approval');
 const buttons = all(approval).filter(isButton);
 assert.equal(buttons.length, 2);
 assert.match(text(buttons[0]), /Approve & continue/);
 assert.match(text(buttons[1]), /Decline/);
 buttons[0].props.onClick(clickEvent()); buttons[1].props.onClick(clickEvent());
 assert.deepEqual(decisions, [true, false]);
 // Error message and Stop button.
 assert.ok(text(root).includes('something went wrong'));
 const stop = all(root).filter(isButton).find(n => text(n).includes('Stop'));
 assert.ok(stop); stop.props.onClick(clickEvent());
 assert.equal(stops[0].id, 41);
 // Untruncated values stay out of the inline card (the hidden details view holds them).
 const inlineTable = find(root, n => n.props['data-job-params'] !== undefined);
 assert.ok(!text(inlineTable).includes('z'.repeat(4000)));
 // Open the details view to confirm the full value lives there and nothing else changed.
 const dialog = await withDetailsOpen(root);
 assert.ok(text(dialog).includes('z'.repeat(4000)));
});

test('non-string primitives, JSON pretty-printing and absent inputs render sensibly', async () => {
 const C = load();
 // Numbers and booleans; JSON strings pretty-print in both views.
 const { root } = mount(C, { run: baseRun({ input: { count: 7, verbose: true, config: '{"a":1}' } }) });
 const table = find(root, n => n.props['data-job-params'] !== undefined);
 const body = text(table);
 assert.ok(body.includes('7') && body.includes('true') && body.includes('"a"'), body);
 assert.ok(text(root).includes('"a": 1'), 'JSON string value pretty-printed inline');
 const rows = paramRows(table);
 const first = text(find(rows[0], n => n.type === 'td'));
 assert.ok(!first.endsWith('…'));
 // Absent input: no empty table.
 const { root: empty } = mount(C, { run: baseRun({ input: {} }) });
 assert.equal(maybeFind(empty, n => n.props['data-job-params'] !== undefined), undefined);
 // Modal shows the pretty-printed JSON in full.
 const dialog = (await openDetails(root)).dialog;
 const fullTable = find(dialog, n => n.props['data-job-params'] !== undefined);
 assert.ok(text(fullTable).includes('"a": 1'));
 assert.ok(all(fullTable).every(n => !hasClass(n, 'is-truncated')), 'no truncation in the modal');
});

test('the parameter table and modal styling use design tokens only', () => {
 const jobsCss = readFileSync(new URL('../apps/fleet-web-fe/src/jobs.css', import.meta.url), 'utf8');
 const tokens = readFileSync(new URL('../apps/fleet-web-fe/src/design/tokens.css', import.meta.url), 'utf8');
 const names = new Set([...tokens.matchAll(/--[a-z0-9-]+/gi)].map(m => m[0]));
 const block = jobsCss.slice(jobsCss.indexOf('/* Parameters:'), jobsCss.indexOf('.job-run-zoom-row {'));
 assert.ok(block.includes('.job-params'));
 for (const match of block.matchAll(/#[0-9a-f]{3,8}\b/gi)) assert.ok(false, `raw color outside tokens: ${match[0]}`);
 for (const ref of block.matchAll(/var\((--[a-z0-9-]+)/g)) assert.ok(names.has(ref[1]), `unknown token ${ref[1]}`);
 const mobile = readFileSync(new URL('../apps/fleet-web-fe/src/mobile.css', import.meta.url), 'utf8');
 assert.ok(mobile.includes('.job-params'));
});

test('parameter helpers: limits, ellipsis, JSON pretty-printing, primitive passthrough', () => {
 assert.equal(JOB_PARAM_INLINE_LIMIT, 120);
 const long = 'a'.repeat(300);
 assert.deepEqual(inlineParamText(long), { text: 'a'.repeat(120) + '…', truncated: true });
 assert.deepEqual(inlineParamText('short'), { text: 'short', truncated: false });
 assert.equal(inlineParamText(42).text, '42');
 assert.equal(inlineParamText(true).text, 'true');
 // JSON strings are pretty-printed (#41 presentation), whitespace-collapsed inline and multi-line untruncated.
 assert.equal(prettyParamText('{"a":1,"b":[true,null]}'), '{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}');
 assert.deepEqual(inlineParamText('{"a":1}'), { text: '{ "a": 1 }', truncated: false });
 assert.equal(prettyParamText('plain prompt'), 'plain prompt');
 assert.equal(prettyParamText('null'), 'null');
 // Long JSON strings collapse and truncate too.
 assert.equal(inlineParamText(JSON.stringify({ k: 'x'.repeat(200) })).truncated, true);
});
