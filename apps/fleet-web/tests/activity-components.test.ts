import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
const require = createRequire(import.meta.url);
// A Vue host renderer, not a browser or a copied implementation of the components.
let focusedHost: any = null;
// DOM nodes are not reactive Vue targets. Keep custom host nodes raw too: a
// template ref must retain the renderer's node identity, including `this` in focus.
function node(type = '', text = ''): any { return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null, focus() { focusedHost = this; } }); }
const renderer = Vue.createRenderer<any, any>({
 createElement: node, createText: text => node('#text', text), createComment: text => node('#comment', text),
 setText: (n,t) => { n.text=t; }, setElementText: (n,t) => { n.text=t; n.children=[]; },
 parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n)+1],
 patchProp: (n,k,_p,v) => { n.props[k]=v; },
 insert(n,p,a) { if(n.parent) n.parent.children.splice(n.parent.children.indexOf(n),1); n.parent=p; const i=a?p.children.indexOf(a):-1; p.children.splice(i<0?p.children.length:i,0,n); },
 remove(n) { if(n.parent) n.parent.children.splice(n.parent.children.indexOf(n),1); n.parent=null; },
});
function load(name: string, mocks: Record<string, unknown> = {}) {
 const source = readFileSync(new URL(`../apps/fleet-web-fe/src/components/${name}.vue`, import.meta.url),'utf8');
 const { descriptor } = parse(source);
 const compiled = compileScript(descriptor,{ id:'test', inlineTemplate:true, templateOptions:{compilerOptions:{hoistStatic:false}} });
 const code = ts.transpileModule(compiled.content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports: any = {};
 new Function('require','exports',code)((id:string) => id in mocks ? mocks[id] : require(id),exports);
 return exports.default;
}
function mount(component:any, props:any={}) { const root=node('root'); const app=renderer.createApp(component,props); app.mount(root); return {root,app}; }
function all(n:any):any[] { return [n,...n.children.flatMap(all)]; }
function find(n:any, predicate:(n:any)=>boolean) { const result=all(n).find(predicate); assert.ok(result); return result; }
const text=(n:any):string => n.text+n.children.map(text).join('');
test('activity reactive lifecycle, navigation, stable viewport and stop recovery', async () => {
 const tasks=Vue.ref<any[]>([]); const agentHandle=Vue.ref<any>(null); const opened:number[]=[];
 const C=load('AgentActivity',{'../client/store':{tasks,agentHandle},'../client/jobs':{jobDef:()=>undefined,openAgent:(id:number)=>opened.push(id)},'../client/hub':{message:(e:Error)=>e.message}});
 const {root,app}=mount(C); const viewport=find(root,n=>n.props.class==='activity-viewport'); const stop=find(root,n=>n.type==='button');
 assert.match(text(viewport),/Nothing running/); assert.equal(stop.props.disabled,true);
 let calls:any[]=[]; let resolve!:()=>void; let reject!:(e:Error)=>void;
 agentHandle.value={abort:(value:boolean)=>{calls.push(value);return new Promise<void>((yes,no)=>{resolve=yes;reject=no;});}};
 const task=(id:number,owner?:number)=>({id,owner,kind:'pi.tool',state:{status:'running'},conversationId:1,conversations:[42],effectiveBackground:false});
 tasks.value=[task(2,1),task(1)]; await Vue.nextTick();
 assert.equal(find(root,n=>n.props.class==='activity-viewport'),viewport); assert.equal(all(root).filter(n=>n.props.class==='task-row').length,2);
 find(root,n=>n.type==='button'&&text(n).includes('Open agent')).props.onClick(); assert.deepEqual(opened,[42]);
 assert.equal(stop.props.disabled,false); const pending=stop.props.onClick(); stop.props.onClick(); await Vue.nextTick(); assert.deepEqual(calls,[true]); assert.equal(stop.props.disabled,true);
 resolve(); await pending; await Vue.nextTick(); assert.equal(stop.props.disabled,false);
 const failed=stop.props.onClick(); reject(new Error('abort failed')); await failed; await Vue.nextTick(); assert.equal(stop.props.disabled,false); assert.match(text(find(viewport,n=>n.props.role==='alert')),/abort failed/);
 const retry=stop.props.onClick(); await Vue.nextTick(); assert.equal(all(viewport).some(n=>n.props.role==='alert'),false); resolve(); await retry;
 tasks.value=[]; await Vue.nextTick(); assert.equal(find(root,n=>n.props.class==='activity-viewport'),viewport); assert.match(text(viewport),/Nothing running/); assert.equal(stop.props.disabled,true); app.unmount();
});

test('activity viewport retains fixed internal scrolling layout contract', () => {
 const source=readFileSync(new URL('../apps/fleet-web-fe/src/components/AgentActivity.vue',import.meta.url),'utf8');
 assert.match(source,/height: 18rem/); assert.match(source,/min-height: 18rem/);
 assert.match(source,/flex: 0 0 18rem/); assert.match(source,/overflow: auto/);
 assert.match(source,/overflow-anchor: none/);
});

test('Extend replaces collapsibles with focused same-view navigation', async () => {
 const device=Vue.ref<any>(null);
 const online=Vue.ref(false);
 const requests: {resolve:(rows:any[])=>void; reject:(error:Error)=>void}[]=[];
 const Reviews=load('PackReviewsPanel', {
 '../client/packReviews': {listPackProposals:()=>new Promise<any[]>((resolve,reject)=>requests.push({resolve,reject}))},
 './PackReviewCard.vue': Vue.defineComponent({render:()=>null}),
 });
 const C=load('ExtensionsPanel', {
 '../client/packRuntime': {devicePackError:()=>'',devicePacks:()=>[],devicePacksLoaded:()=>true,loadDevicePacks:()=>{},packActivationBlocked:()=>false},
 '../client/store': {agentHandle:Vue.ref(null),agentState:Vue.ref({agent:{}}),device,online,refreshDetail:()=>{}},
 '../client/hub': {message:String},
 './ExtensionRow.vue': Vue.defineComponent({render:()=>null}),
 './PackReviewsPanel.vue': Reviews,
 });
 const {root,app}=mount(C);
 assert.match(text(root),/Core Packs/); assert.match(text(root),/Optional packs/);
 focusedHost = null;
 let reviewsButton = find(root,n=>n.type==='button'&&text(n)==='Pack Reviews');
 for (let transition = 0; transition < 3; transition++) {
  const previousReviewsButton = reviewsButton;
  previousReviewsButton.props.onClick(); await Vue.nextTick();
  const backButton = find(root,n=>n.type==='button'&&text(n)==='Back to packs');
  assert.equal(focusedHost,backButton, 'entering reviews focuses the mounted Back control');
  assert.ok(all(root).includes(focusedHost), 'focus target must be attached');
  assert.ok(!all(root).includes(previousReviewsButton));
  assert.doesNotMatch(text(root),/Optional packs/);
  if (transition === 0) {
   assert.match(text(root),/Select a device/);
   device.value={id:'test'}; await Vue.nextTick();
  }
  const refresh=find(root,n=>n.type==='button'&&text(n)==='Refresh reviews');
  assert.equal(all(root).filter(n=>n.type==='button'&&text(n)==='Back to packs').length,1);
  assert.equal(all(root).filter(n=>n.type==='button'&&text(n)==='Refresh reviews').length,1);
  const controls=find(root,n=>n.props.class==='review-controls');
  assert.deepEqual(controls.children.filter(n=>n.type==='button'),[backButton,refresh]);
  const section=controls.parent;
  assert.ok(section.children.indexOf(find(section,n=>n.type==='h3'))<section.children.indexOf(controls));
  assert.ok(section.children.indexOf(find(section,n=>n.type==='p'&&text(n).startsWith('Device-wide operator inbox')))<section.children.indexOf(controls));
  assert.equal(refresh.props.disabled,true);
  online.value=true; await Vue.nextTick();
  assert.equal(refresh.props.disabled,true);
  requests.at(-1)!.resolve([]); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(refresh.props.disabled,false);
  const before=requests.length;
  refresh.props.onClick(); await Vue.nextTick();
  assert.equal(requests.length,before+1); assert.equal(refresh.props.disabled,true);
  requests.at(-1)!.reject(new Error('proposal service unavailable'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(text(root),/proposal service unavailable/); assert.equal(refresh.props.disabled,false);
  refresh.props.onClick(); requests.at(-1)!.resolve([]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.doesNotMatch(text(root),/proposal service unavailable/);
  assert.match(text(root),/No pack proposals/);
  online.value=false; await Vue.nextTick();
  assert.equal(refresh.props.disabled,true);
  backButton.props.onClick(); await Vue.nextTick();
  reviewsButton = find(root,n=>n.type==='button'&&text(n)==='Pack Reviews');
  assert.notEqual(reviewsButton,previousReviewsButton, 'return mounts a new navigation control');
  assert.equal(focusedHost,reviewsButton, 'return focuses the replacement Pack Reviews control');
  assert.ok(all(root).includes(focusedHost), 'restored focus must not target a detached control');
  assert.ok(!all(root).includes(backButton));
  assert.match(text(root),/Core Packs/); assert.doesNotMatch(text(root),/Reviews inbox/);
 }
 app.unmount();
 focusedHost = null;
});

test('review controls follow title and subtitle with equal bounded columns', () => {
 const source=readFileSync(new URL('../apps/fleet-web-fe/src/components/PackReviewsPanel.vue',import.meta.url),'utf8');
 assert.ok(source.indexOf('<h3>Pack reviews') < source.indexOf('Device-wide operator inbox'));
 assert.ok(source.indexOf('Device-wide operator inbox') < source.indexOf('<slot name="navigation"'));
 assert.match(source,/grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
 assert.match(source,/min-width: 0/);
 assert.match(source,/:disabled="!online \|\| loading"/);
});
