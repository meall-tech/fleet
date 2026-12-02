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
 const c = functions('Inspector', ['resetStateDraft', 'saveStateJson'], {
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
 const c = functions('NetworkSidebar', ['chooseManagementSection'], { managementSection: cell(''), desktopPassword: cell('secret'), nextTick: async () => {}, document: { getElementById: () => ({ focus: () => focused++ }) } });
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
