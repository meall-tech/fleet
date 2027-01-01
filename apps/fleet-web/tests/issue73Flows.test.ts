import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
// Execute the actual component functions with injected reactive cells and transport.
function functions(file: string, names: string[], context: Record<string, unknown>) {
 const source = readFileSync(new URL(`../apps/fleet-web-fe/src/components/${file}.vue`, import.meta.url), 'utf8');
 const ast = ts.createSourceFile('component.ts', source.split('<script setup lang="ts">')[1].split('</script>')[0], ts.ScriptTarget.Latest, true);
 const code = ast.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text ?? '')).map(n => n.getText(ast)).join('\n');
 const scope = vm.createContext(context);
 vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, scope);
 return scope;
}
const cell = (value: any) => ({ value });
test('App State reset, optimistic save, validation, conflict and transport failure preserve drafts', async () => {
 let request: any;
 const c = functions('panels/StatePanel', ['resetStateDraft', 'saveStateJson'], {
  shared: cell({ value: { initial: true }, revision: 3 }), stateDraft: cell(''), stateBaseline: cell(''), stateDraftRevision: cell(0), stateError: cell('old'), stateSaving: cell(false),
  json: JSON.stringify, message: (e: Error) => e.message, notify: () => {},
  agentHandle: cell({ updateState: async (change: any) => { request = change; return { value: change.value, revision: 4 }; } }),
 });
 c.resetStateDraft(); assert.equal(c.stateDraftRevision.value, 3); assert.equal(c.stateError.value, '');
 c.stateDraft.value = '{"edited":1}'; await c.saveStateJson();
 assert.equal(request.expectedRevision, 3); assert.equal(request.path, ''); assert.equal(c.stateDraftRevision.value, 4); assert.equal(c.stateBaseline.value, c.stateDraft.value);
 for (const invalid of ['[]','null','1','broken']) { c.stateDraft.value = invalid; await c.saveStateJson(); assert.ok(c.stateError.value); assert.equal(c.stateDraft.value, invalid); assert.equal(c.stateSaving.value, false); }
 c.stateSaving.value = true; c.stateError.value = 'unchanged'; await c.saveStateJson(); assert.equal(c.stateError.value, 'unchanged'); c.stateSaving.value = false;
 c.stateDraft.value = '{}'; c.agentHandle.value.updateState = async () => { throw Error('revision conflict'); }; await c.saveStateJson();
 assert.equal(c.stateError.value, 'revision conflict'); assert.equal(c.stateDraftRevision.value, 4); assert.equal(c.stateDraft.value, '{}');
 c.shared.value = { value: { remote: true }, revision: 8 }; c.resetStateDraft(); assert.equal(c.stateDraftRevision.value, 8); assert.equal(c.stateError.value, '');
});
test('all Settings sections clear secrets and restore heading focus on navigation', async () => {
 let focused = 0;
 const c = functions('HubOperations', ['chooseManagementSection'], { managementSection: cell(''), desktopPassword: cell('secret'), nextTick: async () => {}, document: { getElementById: () => ({ focus: () => focused++ }) } });
 for (const section of ['attach','saved','docker','provision','desktop','']) {
  c.desktopPassword.value = 'secret'; await c.chooseManagementSection(section);
  assert.equal(c.managementSection.value, section); assert.equal(c.desktopPassword.value, '');
 }
 assert.equal(focused, 6);
});

test('inspector navigation selects and focuses the same tab, wrapping at both ends', () => {
 const c = functions('Inspector',['navigateTabs'],{});
 let selected = -1, focused = -1;
 const tabs = Array.from({length:4}, (_,i) => ({scrollIntoView:()=>{},click:()=>{ selected=i; },focus:()=>{ focused=i; }}));
 for (const [key,index,expected] of [['ArrowLeft',0,3],['ArrowRight',3,0],['Home',2,0],['End',1,3],['Escape',1,-1]] as const) {
  selected=focused=-1; let prevented=false;
  c.navigateTabs({key,target:tabs[index],currentTarget:{querySelectorAll:()=>tabs},preventDefault:()=>{prevented=true;}});
  assert.deepEqual([selected,focused,prevented],[expected,expected,expected!==-1]);
 }
});

// Compile the production templates into VNodes; no DOM, browser or copied event handlers.
import {compile} from '@vue/compiler-dom';
import {parse} from '@vue/compiler-sfc';
import * as Vue from 'vue';
function source(name:string){return readFileSync(new URL(`../apps/fleet-web-fe/src/components/${name}.vue`,import.meta.url),'utf8')}
function template(name:string){return parse(source(name)).descriptor.template!.content}
function renderer(markup:string){return new Function('Vue',compile(markup,{prefixIdentifiers:true,isCustomElement:t=>/^[A-Z]/.test(t)}).code)(Vue)}
function descendants(v:any):any[]{return [v,...(Array.isArray(v?.children)?v.children.flatMap(descendants):[])]}
test('row action clicks stop at the action group and retain their originating key',()=>{
 for(const [kind,id,action] of [['device','machine-A','check'],['session','session-B','rename'],['agent','agent-C','archive-agent'],['subagent','worker-D','archive-agent'],['job','run-E','archive']]){
  const rows=['other',id].map(key=>({key,depth:1,node:{key,type:kind==='job'||kind==='subagent'?'agent':kind,deviceId:'device-'+key,sessionId:'session-'+key,agent:{id:'agent-'+key}},job:kind==='job'?{id:key,title:key,phases:[]}:undefined}));
  const calls:any[][]=[];
  const record=(name:string)=>(...args:any[])=>calls.push([name,...args]);
  const loop=template('NetworkSidebar').match(/<template v-for="row in rows"[\s\S]*?<\/template>/)![0];
  const targetExpr=source('NetworkSidebar').split('const rowTarget = ')[1].split(';')[0];
  const rowTarget=new Function(ts.transpileModule(`const target = ${targetExpr};`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+'return target')();
  const parent=renderer(loop)({rows,showArchived:false,jobCounts:{},expanded:new Set(),isSelected:()=>false,isOnline:()=>true,runWorkers:()=>[],rowTarget,action:record('action'),archiveRun:record('archive'),toggle:record('toggle'),activate:record('activate')},[]);
  const siblings=descendants(parent).filter(v=>v?.type===(kind==='job'?'SidebarJobs':'TreeRow'));
  assert.equal(siblings.length,2);
  const props=siblings[1].props;
  const ctx:any={...props,label:id,hasChildren:true,showArchived:true,workers:true,rowKey:props['row-key'],running:()=>false,navigate:record('navigate'),emit:(event:string,...args:any[])=>props['on'+event[0].toUpperCase()+event.slice(1)](...args)};
  if(kind==='device')ctx.device={}; else if(kind==='session')ctx.session={cwd:'/tmp'}; else ctx.agent={kind};
  const row=renderer(template(kind==='job'?'SidebarJobs':'TreeRow'))(ctx,[]);
  assert.equal(row.props['data-key'],id);
  const group=descendants(row).find(v=>v?.props?.class==='acts');
  const button=descendants(group).find(v=>v?.props?.['aria-label']?.startsWith(({device:'Check ',session:'Rename session',agent:'Archive agent',subagent:'Archive agent',job:'Archive this run'})[kind]!));
  assert.ok(button); let stopped=false; const e={stopPropagation(){stopped=true}};
  button.props.onClick(e); group.props.onClick(e); if(!stopped) row.props.onClick(e);
  assert.equal(calls.length,1);
  if(kind==='job'){assert.deepEqual(calls[0],['archive',{deviceId:'device-'+id,sessionId:'session-'+id,agentId:'agent-'+id},rows[1].job]);assert.equal(calls[0][2],rows[1].job)}
  else {assert.deepEqual(calls[0],['action',rows[1].node,action]);assert.equal(calls[0][1],rows[1].node)}
 }
});
test('Inspector rendered rail roves across real tab definitions, excluding collapse',()=>{
 const markup=template('Inspector').match(/<div\s+class="inspector-tabs"[\s\S]*?<\/div>/)![0];
 const definition=source('Inspector').split('const tabs = computed(() => ')[1].split('\n]);')[0]+'\n]';
 const tabs=vm.runInNewContext(definition,{device:cell({info:{capabilities:['docs']}}),runtimePanels:cell([]),FolderOpen:1,Braces:2,Activity:3,Wrench:4,Puzzle:5});
 const ctx={tabs,ui:{tab:'session'},tasks:[{}],panelKeys:{},navigateTabs:functions('Inspector',['navigateTabs'],{}).navigateTabs};
 const render=renderer(markup); const ids=['session','state','tasks','tools','extensions'];
 for(const [key,next] of [['ArrowLeft','extensions'],['Home','session'],['ArrowRight','state'],['End','extensions']]){
  const rail=render(ctx,[]); const all=descendants(rail); const buttons=all.filter(v=>v?.props?.role==='tab');
  assert.deepEqual(buttons.map(b=>b.props.id),ids.map(id=>'inspector-tab-'+id));
  assert.ok(all.find(v=>v?.props?.['aria-label']==='Collapse inspector'&&!v.props.role));
  const check=(buttons:any[])=>buttons.forEach((b,i)=>{assert.equal(b.props.tabindex,ids[i]===ctx.ui.tab?0:-1);assert.equal(b.props['aria-selected'],ids[i]===ctx.ui.tab)}); check(buttons);
  const nodes=buttons.map(b=>({click:b.props.onClick,focus(){},scrollIntoView(){}}));
  rail.props.onKeydown({key,target:nodes[ids.indexOf(ctx.ui.tab)],currentTarget:{querySelectorAll:(s:string)=>{assert.equal(s,'[role="tab"]');return nodes}},preventDefault(){}});
  assert.equal(ctx.ui.tab,next); check(descendants(render(ctx,[])).filter(v=>v?.props?.role==='tab'));
 }
});
