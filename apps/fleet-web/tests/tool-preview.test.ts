import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolInputPreview, toolErrorPreview } from '../apps/fleet-web-fe/src/client/toolPreview';
test('bash preview is the actual multiline command, not the argument JSON', () => {
  assert.equal(toolInputPreview('bash',{command:'pwd\nls -la',timeout:60}),'pwd\nls -la');
  assert.ok(toolInputPreview('bash',{command:'x'.repeat(10000)}).length <= 1201);
});
test('file tools show the path and relevant scope without payloads', () => {
  assert.equal(toolInputPreview('read',{path:'src/main.ts',offset:20,limit:40}),'src/main.ts · from line 20 · 40 lines');
  assert.equal(toolInputPreview('write',{path:'a.ts',content:'SECRET'}),'a.ts · 6 characters');
  assert.equal(toolInputPreview('edit',{path:'a.ts',edits:[{oldText:'SECRET',newText:'PRIVATE'}]}),'a.ts · 1 edit');
  assert.equal(toolInputPreview('search_history',{query:'resize regression',agent_id:5}),'query: resize regression · agent id: 5');
});
test('unknown tools and malformed or empty inputs stay bounded and readable', () => {
  for (const input of [null,undefined,[],42,{}]) assert.equal(toolInputPreview('custom',input),'');
  assert.equal(toolInputPreview('custom',{name:'Widget',enabled:false,ids:[1,2]}),'name: Widget · enabled: false · ids: 2 items');
});
test('failed calls expose a useful bounded diagnostic without terminal escapes', () => {
  assert.equal(toolErrorPreview({status:'done',result:'error: not actually an error'}),'');
  assert.equal(toolErrorPreview({status:'error',summary:{isError:true,error:'Permission denied'},result:'lots of output'}),'Permission denied');
  assert.equal(toolErrorPreview({status:'error',result:'building...\n\u001b[31mError: compilation failed\u001b[0m\nmore'}),'Error: compilation failed');
  assert.equal(toolErrorPreview({status:'error',output:'fallback diagnostic'}),'fallback diagnostic');
  assert.ok(toolErrorPreview({status:'error',result:'e'.repeat(20000)}).length <= 241);
});
