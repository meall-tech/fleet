import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sidebarRows } from '../apps/fleet-web-fe/src/client/sidebar-rows.js';
import type { TreeNode } from '../../fleet-sdk/src/models.js';
import type { JobRun } from '../../fleet-sdk/src/jobs.js';
const agent = (id: number, createdAt?: number, ownerTaskId?: number, children: TreeNode[] = []) => ({type:'agent',key:`a${id}`,agent:{id,createdAt,ownerTaskId},children}) as TreeNode;
const job = (id: number, startedAt?: number, childConversationId?: number) => ({id,startedAt,childConversationId}) as JobRun;
test('groups overlapping job workers by ownership, including legacy workers', () => {
 const root=agent(1,1,undefined,[agent(2,40,10,[agent(5,45)]),agent(3,30,20),agent(4,25),agent(6,undefined,10)]);
 const rows=sidebarRows([root],new Set(['a1','a2']),{a1:[job(20,20),job(10,10)]});
 assert.deepEqual(rows.map(r=>r.key),['a1','a1/job/10','a2','a5','a6','a1/job/20','a3','a4']);
 assert.equal(rows[2].parent,'a1/job/10'); assert.equal(rows[2].depth,2);
});
test('preserves undated agents, omits undated jobs and supports explicit worker IDs', () => {
 const root=agent(1,1,undefined,[agent(2),agent(3,undefined),agent(4,50)]);
 const rows=sidebarRows([root],new Set(['a1']),{a1:[job(10,10,2),job(20)]});
 assert.deepEqual(rows.map(r=>r.key),['a1','a3','a1/job/10','a2','a4']);
 assert.deepEqual(sidebarRows([root],new Set(),{}).map(r=>r.key),['a1']);
});

test('legacy machine/session/root remains traversable with jobs and descendants', () => {
 const root=agent(1,undefined,undefined,[agent(2,undefined,10),agent(3)]);
 const session={type:'session',key:'s',children:[root]} as TreeNode;
 const device={type:'device',key:'d',children:[session]} as TreeNode;
 const rows=sidebarRows([device],new Set(['d','s','a1']),{a1:[job(10,100)]});
 assert.deepEqual(rows.map(r=>r.key),['d','s','a1','a3','a1/job/10','a2']);
});
