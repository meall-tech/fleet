// Dock mode job details: the "Details" button on a durable job card opens the
// run's details as its own dock panel (a client/dock call) instead of mounting
// the in-place overlay over the conversation. Classic mode keeps the overlay.
// Non-browser unit tests (custom Vue host renderer, same harness as issue81).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
const require = createRequire(import.meta.url);
let focusedHost: any = null;
function node(type = '', text = ''): any {
 return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null, focus() { focusedHost = this; } });
}
const renderer = Vue.createRenderer<any, any>({
 createElement: node, createText: text => node('#text', text), createComment: text => node('#comment', text),
 setText: (n,t) => { n.text=t; }, setElementText: (n,t) => { n.text=t; n.children=[]; },
 parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n)+1],
 patchProp: (n,k,_p,v) => { n.props[k]=v; },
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
function find(root:any, predicate:(n:any)=>boolean): any { const r = all(root).find(predicate); assert.ok(r); return r; }
function maybeFind(root:any, predicate:(n:any)=>boolean) { return all(root).find(predicate); }
const text=(n:any):string => (n.type==='#comment'?'':n.text)+n.children.map(text).join('');
const isButton=(n:any)=> n.type==='button';
const flush = () => new Promise(r => setTimeout(r, 0));
const clickEvent = () => ({ preventDefault(){}, stopPropagation(){}, bubbles: true, target:{}, currentTarget:{} } as any);
const sdkJobs = { jobRunDone: (r:any) => ['completed','failed','aborted','declined'].includes(r.status), JOB_RUNS_DOC: 'demo.job-runs' };
const clientJobs = {
 jobDef: (id:string) => ({ id, version: 1, title: 'Demo job', summary: 'Does demo things.', phases: [{ id:'p1', label:'Investigate', summary:'Look around.' }], inputs: [], approval: false, resultPath: '/demo', seconds: 1 }),
 decide: () => undefined,
 stopRun: () => undefined,
 openAgent: () => undefined,
 pending: Vue.ref<string | undefined>(undefined),
 now: Vue.ref(1_000_000),
 seconds: (ms:number) => `${Math.round(ms/1000)}s`,
 scopedJobs: () => ({ ...clientJobs, jobDef: (id:string) => clientJobs.jobDef(id), now: clientJobs.now, seconds: clientJobs.seconds, pending: clientJobs.pending }),
};
const baseRun = (over: Record<string, unknown> = {}) => ({
 id: 41, job: 'demo', run: 3, title: 'Demo job', startedBy: 'operator', status: 'running',
 startedAt: 0, input: {}, phases: [], approval: undefined, error: undefined, background: true, phase: 'p1', ...over,
});
const detailsOverlay = (root:any) => maybeFind(root, n => n.props['data-job-details-overlay'] !== undefined);
const clickDetails = async (root:any) => {
 const zoom = find(root, n => isButton(n) && n.props['data-job-zoom'] !== undefined);
 zoom.props.onClick(clickEvent());
 await flush();
};

// Controllable dock mock: records openDockPanelWhenActive calls.
const dockCalls: Array<{ id: string; title?: string }> = [];
function dockMock(active: boolean) {
 dockCalls.length = 0;
 return {
  openDockPanelWhenActive: (id: string, title?: string) => {
    if (!active) return false;
    dockCalls.push({ id, title });
    return true;
  },
  isDockActive: () => active,
 };
}
const chatStub = { useChat: () => ({ device: { value: undefined }, agentState: { value: { docs: {} } }, agentHandle: { value: undefined }, sessionHandle: { value: undefined } }), CHAT_KEY: Symbol('chat') };
const load = (active: boolean) => compileVue('src/components/JobCard.vue', {
 '../client/jobs': clientJobs, '@sdk/jobs': sdkJobs, '../client/dock': dockMock(active),
'../client/chat': chatStub,
});

test('classic layout: Details still opens the in-place overlay over the conversation', async () => {
 const C = load(false);
 const { root } = mount(C, { run: baseRun() });
 await clickDetails(root);
 assert.ok(detailsOverlay(root), 'the overlay mounts over the conversation');
 assert.equal(dockCalls.length, 0, 'no dock panel opened');
});

test('dock layout: Details opens its own panel and never covers the conversation', async () => {
 const C = load(true);
 const { root } = mount(C, { run: baseRun() });
 await clickDetails(root);
 assert.equal(detailsOverlay(root), undefined, 'the conversation stays visible');
 assert.equal(dockCalls.length, 1);
 assert.equal(dockCalls[0].id, 'job:41', 'one panel per run, identified by task id');
 assert.match(dockCalls[0].title ?? '', /Demo job — task #41/);
});
