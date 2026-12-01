import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
const require = createRequire(import.meta.url);
// A Vue host renderer, not a browser or a copied implementation of the components.
function node(type = '', text = ''): any { return { type, text, children: [], props: {}, style: {}, parent: null }; }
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
 const compiled = compileScript(descriptor,{ id:'test', inlineTemplate:true });
 const code = ts.transpileModule(compiled.content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports: any = {};
 new Function('require','exports',code)((id:string) => id in mocks ? mocks[id] : id==='../client/section-choice' ? require('../apps/fleet-web-fe/src/client/section-choice.ts') : require(id),exports);
 return exports.default;
}
function mount(component:any, props:any={}) { const root=node('root'); const app=renderer.createApp(component,props); app.mount(root); return {root,app}; }
function all(n:any):any[] { return [n,...n.children.flatMap(all)]; }
function find(n:any, predicate:(n:any)=>boolean) { const result=all(n).find(predicate); assert.ok(result); return result; }
const text=(n:any):string => n.text+n.children.map(text).join('');
test('collapsible defaults, accessible toggle, visibility and explicit remount persistence', async () => {
 const C=load('CollapsibleSection');
 for(const defaultOpen of [true,false]) {
  const props={id:`component-${defaultOpen}`,title:'Packs',defaultOpen};
  const {root,app}=mount(C,props);
  const button=find(root,n=>n.type==='button'); const content=find(root,n=>n.props.id===`${props.id}-content`);
  assert.equal(button.props['aria-expanded'],defaultOpen);
  assert.equal(button.props['aria-controls'],content.props.id);
  assert.equal(content.style.display==='none',!defaultOpen);
  button.props.onClick(); await Vue.nextTick();
  assert.equal(button.props['aria-expanded'],!defaultOpen);
  assert.equal(content.style.display==='none',defaultOpen);
  app.unmount();
  const reopened=mount(C,props); assert.equal(find(reopened.root,n=>n.type==='button').props['aria-expanded'],!defaultOpen); reopened.app.unmount();
 }
});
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
