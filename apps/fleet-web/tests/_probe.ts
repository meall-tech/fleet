import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
const require = createRequire(import.meta.url);
let focusedHost: any = null;
function node(type = '', text = ''): any { return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null, focus() { focusedHost = this; } }); }
const renderer = Vue.createRenderer<any, any>({
 createElement: node, createText: (t:string)=>node('#text', t), createComment: (t:string)=>node('#comment', t),
 setText: (n:any,t:string)=>{ n.text=t; }, setElementText: (n:any,t:string)=>{ n.text=t; n.children=[]; },
 parentNode: (n:any)=>n.parent, nextSibling: (n:any)=>n.parent?.children[n.parent.children.indexOf(n)+1],
 patchProp: (n:any,k:string,_p:any,v:any)=>{ n.props[k]=v; },
 insert(n:any,p:any,a:any){ if(n.parent) n.parent.children.splice(n.parent.children.indexOf(n),1); n.parent=p; const i=a?p.children.indexOf(a):-1; p.children.splice(i<0?p.children.length:i,0,n); },
 remove(n:any){ if(n.parent) n.parent.children.splice(n.parent.children.indexOf(n),1); n.parent=null; },
});
function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
 const source = readFileSync(new URL(`../apps/fleet-web-fe/${relPath}`, import.meta.url),'utf8');
 const { descriptor } = parse(source);
 const compiled = compileScript(descriptor,{ id:'test', inlineTemplate:true, templateOptions:{compilerOptions:{hoistStatic:false}} });
 const code = ts.transpileModule(compiled.content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports: any = {};
 const req=(id:string)=>{ if (id in mocks) return mocks[id]; if (id.endsWith('.vue')) return compileVue('src/'+id.replace(/^\.\.\//,'').replace(/^\.\//,'')); return require(id); };
 new Function('require','exports',code)(req,exports);
 return exports.default;
}
const all=(n:any):any[]=>[n,...n.children.flatMap(all)];
const text=(n:any):string => (n.type==='#comment'?'':n.text)+n.children.map(text).join('');
const isButton=(n:any)=> (typeof n.type==='object' && (n.type as any).__name==='Button.vue') || n.type==='button';
const find=(n:any,p:(n:any)=>boolean):any=>{const r=all(n).find(p); if(!r) throw new Error('not found'); return r;};
const device=Vue.ref<any>(null); const online=Vue.ref(false);
const requests: {resolve:(rows:any[])=>void; reject:(error:Error)=>void}[]=[];
const Reviews=compileVue('src/components/PackReviewsPanel.vue', {
 '../client/packReviews': {listPackProposals:()=>new Promise<any[]>((resolve,reject)=>requests.push({resolve,reject}))},
 './PackReviewCard.vue': Vue.defineComponent({render:()=>null}),
});
console.log('1 reviews compiled');
const C=compileVue('src/components/ExtensionsPanel.vue', {
 '../client/packRuntime': {devicePackError:()=>'',devicePacks:()=>[],devicePacksLoaded:()=>true,loadDevicePacks:()=>{},packActivationBlocked:()=>false},
 '../client/store': {agentHandle:Vue.ref(null),agentState:Vue.ref({agent:{}}),device,online,refreshDetail:()=>{}},
 '../client/hub': {message:String},
 './ExtensionRow.vue': Vue.defineComponent({render:()=>null}),
 './PackReviewsPanel.vue': Reviews,
});
const root=node('root'); const app=renderer.createApp(C); app.mount(root);
console.log('2 mounted; buttons:', all(root).filter(isButton).map(text).slice(0,5));
let reviewsButton = find(root,n=>isButton(n)&&text(n)==='Pack Reviews');
console.log('3 found Pack Reviews');
const previousReviewsButton = reviewsButton;
reviewsButton.props.onClick();
console.log('4 clicked');
await Vue.nextTick();
console.log('5 ticked; has Back to packs:', all(root).some(n=>isButton(n)&&text(n)==='Back to packs'));
console.log('6 focusedHost set:', !!focusedHost);
device.value={id:'test'}; await Vue.nextTick();
console.log('7 device set; requests:', requests.length);
online.value=true; await Vue.nextTick();
console.log('8 online; requests:', requests.length);
requests.at(-1)!.resolve([]); await new Promise(r=>setImmediate(r));
console.log('9 resolved');
const refresh=find(root,n=>isButton(n)&&text(n)==='Refresh reviews');
console.log('10 refresh disabled:', refresh.props.disabled);
const before=requests.length;
refresh.props.onClick(); await Vue.nextTick();
console.log('11 clicked; requests:', requests.length);
requests.at(-1)!.reject(new Error('proposal service unavailable'));
await new Promise(r=>setImmediate(r));
console.log('12 rejected; error shown:', text(root).includes('proposal service unavailable'));
refresh.props.onClick(); requests.at(-1)!.resolve([]);
await new Promise(r=>setImmediate(r));
console.log('13 second cycle ok');
online.value=false; await Vue.nextTick();
console.log('14 offline; disabled:', refresh.props.disabled);
const back=find(root,n=>isButton(n)&&text(n)==='Back to packs');
back.props.onClick(); await Vue.nextTick();
console.log('15 back clicked; Pack Reviews again:', all(root).some(n=>isButton(n)&&text(n)==='Pack Reviews'));
const rb=find(root,n=>isButton(n)&&text(n)==='Pack Reviews');
console.log('16 focus check:', focusedHost===find(rb,n=>n.type==='button'));
app.unmount();
console.log('17 unmounted, requests:', requests.length);
setTimeout(()=>{ console.log('18 event loop alive after 3s, requests:', requests.length); process.exit(0); }, 3000);
