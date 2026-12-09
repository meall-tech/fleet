import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runKey, sidebarRows } from '../apps/fleet-web-fe/src/client/sidebar-rows.js';
import type { TreeNode } from '../../fleet-sdk/src/models.js';
import type { JobRun } from '../../fleet-sdk/src/jobs.js';
const agent = (id: number, createdAt?: number, ownerTaskId?: number, children: TreeNode[] = []) => ({type:'agent',key:`a${id}`,agent:{id,createdAt,ownerTaskId},children}) as TreeNode;
const job = (id: number, startedAt?: number, childConversationId?: number) => ({id,startedAt,childConversationId}) as JobRun;

test('groups overlapping job workers by ownership, including legacy workers', () => {
 const root=agent(1,1,undefined,[agent(2,40,10,[agent(5,45)]),agent(3,30,20),agent(4,25),agent(6,undefined,10)]);
 const rows=sidebarRows([root],new Set(['a1','a2',runKey('a1',10),runKey('a1',20)]),{a1:[job(20,20),job(10,10)]});
 assert.deepEqual(rows.map(r=>r.key),['a1','a1/job/10','a2','a5','a6','a1/job/20','a3','a4']);
 assert.equal(rows[2].parent,runKey('a1',10)); assert.equal(rows[2].depth,2);
});

test('preserves undated agents, omits undated jobs and supports explicit worker IDs', () => {
 const root=agent(1,1,undefined,[agent(2),agent(3,undefined),agent(4,50)]);
 const rows=sidebarRows([root],new Set(['a1',runKey('a1',10)]),{a1:[job(10,10,2),job(20)]});
 assert.deepEqual(rows.map(r=>r.key),['a1','a3',runKey('a1',10),'a2','a4']);
 assert.deepEqual(sidebarRows([root],new Set(),{}).map(r=>r.key),['a1']);
});

test('legacy machine/session/root remains traversable with jobs and descendants', () => {
 const root=agent(1,undefined,undefined,[agent(2,undefined,10),agent(3)]);
 const session={type:'session',key:'s',children:[root]} as TreeNode;
 const device={type:'device',key:'d',children:[session]} as TreeNode;
 const rows=sidebarRows([device],new Set(['d','s','a1',runKey('a1',10)]),{a1:[job(10,100)]});
 assert.deepEqual(rows.map(r=>r.key),['d','s','a1','a3',runKey('a1',10),'a2']);
});

test('a collapsed run hides only its own worker subtree, not siblings or its owner', () => {
 const worker=agent(2,20,10,[agent(5,25,undefined,[agent(7,30)])]);
 const root=agent(1,1,undefined,[worker,agent(3,30,20),agent(4,25)]);
 const collapsed=sidebarRows([root],new Set(['a1',runKey('a1',20)]),{a1:[job(10,10),job(20,20)]});
 // Run 10's worker a2 (and its nested a5/a7) is hidden; run 20's worker a3 stays visible.
 assert.deepEqual(collapsed.map(r=>r.key),['a1',runKey('a1',10),runKey('a1',20),'a3','a4']);
 assert.ok(!collapsed.some(r=>['a2','a5','a7'].includes(r.key)));
 const expanded=sidebarRows([root],new Set(['a1',runKey('a1',10),runKey('a1',20),'a2','a5']),{a1:[job(10,10),job(20,20)]});
 assert.deepEqual(expanded.map(r=>r.key),['a1',runKey('a1',10),'a2','a5','a7',runKey('a1',20),'a3','a4']);
});

test('run keys are stable and unique per owner and run id', () => {
 assert.equal(runKey('a1',10),'a1/job/10');
 assert.notEqual(runKey('a1',10),runKey('a2',10));
 assert.notEqual(runKey('a1',10),runKey('a1',20));
});

test('colliding numeric ids across devices and sessions keep distinct row keys', () => {
 // Same agent id 1 and run id 10 on two devices: ownership and keys never mix.
 const device=(id:string,root:TreeNode)=>({type:'device',key:id,device:{id},children:[{type:'session',key:`${id}/s`,session:{id:'s'},children:[root]}]} as TreeNode);
 const a=agent(1,1,undefined,[agent(2,20,10)]);
 const rows=sidebarRows([device('d1',a),device('d2',structuredClone(a))],new Set(['d1','d1/s','a1',runKey('a1',10),'d2','d2/s',runKey('a1',10)]),{a1:[job(10,10,2)]});
 const keys=rows.map(r=>r.key);
 assert.deepEqual(keys.filter(k=>k===runKey('a1',10)).length,2);
 assert.deepEqual(keys.filter(k=>k==='a2').length,2);
 assert.deepEqual(keys.filter(k=>k==='a1').length,2);
});

test('run-only children: an agent whose only children come from runs stays traversable', () => {
 const root=agent(1,1,undefined,[agent(2,20,10),agent(3,30,10)]);
 const rows=sidebarRows([root],new Set(['a1',runKey('a1',10),'a2','a3']),{a1:[job(10,10)]});
 assert.deepEqual(rows.map(r=>r.key),['a1',runKey('a1',10),'a2','a3']);
 assert.ok(rows.slice(2).every(r=>r.parent===runKey('a1',10)));
});

test('unknown and missing ownership keeps the legacy fallback without duplication', () => {
 // A worker with no owning run at all stays under its agent; a worker claimed by a run moves once.
 const root=agent(1,1,undefined,[agent(2,20,undefined),agent(3,30,10),agent(4,25,99)]);
 const rows=sidebarRows([root],new Set(['a1',runKey('a1',10)]),{a1:[job(10,10,3)]});
 assert.deepEqual(rows.map(r=>r.key),['a1',runKey('a1',10),'a3','a2','a4']);
 assert.ok(rows.filter(r=>r.key==='a3').length===1, 'a run-claimed worker appears exactly once');
 assert.ok(rows.some(r=>r.key==='a4'), 'an ownerTaskId matching no run stays as an ordinary child');
});

test('ordering is stable: startedAt then key, workers under their run', () => {
 const root=agent(1,1,undefined,[agent(2,40,10),agent(3,30,20),agent(4,25)]);
 const rows=sidebarRows([root],new Set(['a1',runKey('a1',10),runKey('a1',20)]),{a1:[job(20,20),job(10,10)]});
 assert.deepEqual(rows.map(r=>r.key),['a1',runKey('a1',10),'a2',runKey('a1',20),'a3','a4']);
});

test('archived runs and all their task-owned workers, including siblings, leave the active tree', () => {
 // Before archive: run 10 owns child a2 and sibling a6 (same ownerTaskId); both group under the run row.
 const worker=agent(2,20,10); const sibling=agent(6,22,10);
 const owner=agent(1,1,undefined,[worker,agent(3,30,20),agent(4,25),sibling]);
 const pre=sidebarRows([owner],new Set(['a1',runKey('a1',10)]),{a1:[job(10,10,2),job(20,30)]});
 assert.deepEqual(pre.map(r=>r.key),['a1',runKey('a1',10),'a2','a6','a4',runKey('a1',20)]);
 assert.ok(pre.filter(r=>r.key==='a6').every(r=>r.parent===runKey('a1',10)),'sibling ownerTaskId workers group under their run');
 // After archive the backend cascade hides the run and every task-owned worker: the tree no
 // longer contains a2/a6 and the runs map no longer contains run 10. Nothing may leak back.
 const after=sidebarRows([agent(1,1,undefined,[agent(3,30,20),agent(4,25)])],new Set(['a1',runKey('a1',20),'a3']),{a1:[job(20,30)]});
 assert.deepEqual(after.map(r=>r.key),['a1','a4',runKey('a1',20),'a3']);
 assert.ok(!after.some(r=>['a2','a6',runKey('a1',10)].includes(r.key)));
});

test("session tree rows never surface an archived-count badge", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync("apps/fleet-web-fe/src/components/TreeRow.vue", "utf8");
  assert.doesNotMatch(source, /archivedN|archivedCount/, "archived counts are not shown in the network tree");
  assert.doesNotMatch(source, /⌫/, "no archived-count marker glyph in tree rows");
});

test("tree rows: no stray '>' text nodes between action icons, solid icon backgrounds", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync("apps/fleet-web-fe/src/components/TreeRow.vue", "utf8");
  assert.doesNotMatch(source, /\n\s*><FleetButton/, "no stray '>' text node between action icons");
  const css = readFileSync("apps/fleet-web-fe/src/network.css", "utf8");
  const rule = css.match(/\.tree-row \.acts \.fleet-btn \{[^}]*\}/);
  assert.ok(rule && /background:\s*var\(--panel\)/.test(rule[0]), "action icons sit on an opaque surface, not transparent-over-text");
  assert.ok(rule && /padding:\s*1px 3px/.test(rule[0]), "icon tiles are slightly smaller than the row: breathing room, not edge-to-edge");
  const hoverRule = css.match(/\.tree-row:hover \.acts \.fleet-btn[^{]*\{[^}]*\}/);
  assert.ok(hoverRule && /linear-gradient\(var\(--hover\), var\(--hover\)\) var\(--panel\)/.test(hoverRule[0]), "hover icon tile matches the row hover background exactly");
});

test('#117: a pruned run kept as a tombstone still owns and nests its worker thread', () => {
 // After pruning, the run record survives as a bounded tombstone: no input/phases, but the
 // identity and ownership fields (id, startedAt, childConversationId, status) remain, so the
 // worker thread stays nested under the run instead of rendering inline.
 const tombstone = (id: number, startedAt: number, childConversationId?: number) =>
  ({ id, startedAt, childConversationId, job: 'demo', title: 'Demo job', run: 1, input: {}, startedBy: 'agent', background: true, status: 'completed', phases: [], resumed: 0, updatedAt: startedAt, tombstone: true }) as JobRun;
 const root = agent(1, 1, undefined, [agent(2, 20, 10), agent(3, 30)]);
 const rows = sidebarRows([root], new Set(['a1', runKey('a1', 10)]), { a1: [tombstone(10, 10, 2)] });
 assert.deepEqual(rows.map(r => r.key), ['a1', runKey('a1', 10), 'a2', 'a3']);
 assert.equal(rows[2].parent, runKey('a1', 10), 'a worker of a tombstoned run nests under the run row');
 assert.equal(rows[2].depth, 2);
 // Collapsing the tombstoned run still hides only its own worker subtree.
 const collapsed = sidebarRows([root], new Set(['a1']), { a1: [tombstone(10, 10, 2)] });
 assert.deepEqual(collapsed.map(r => r.key), ['a1', runKey('a1', 10), 'a3']);
 assert.ok(!collapsed.some(r => r.key === 'a2'));
});
