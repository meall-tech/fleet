import type { TreeNode } from "@sdk/models";
import type { JobRun } from "@sdk/jobs";
export interface SidebarRow { node: TreeNode; depth: number; parent?: string; job?: JobRun; key: string }
const dated = (time?: number) => typeof time === "number" && Number.isFinite(time) && time > 0;
/** Stable run row identity: one key per owner/run pair, so collapsing is independent per run. */
export const runKey = (ownerKey: string, runId: number) => `${ownerKey}/job/${runId}`;
/** Job ownership, not wall-clock proximity, determines worker placement. */
export function sidebarRows(nodes: TreeNode[], expanded: Set<string>, runs: Record<string, JobRun[]>): SidebarRow[] {
 const out: SidebarRow[] = [];
 function walk(nodes: TreeNode[], depth: number, parent?: string) {
  for (const node of nodes) {
   out.push({node, depth, parent, key: node.key});
   if (!expanded.has(node.key)) continue;
   const jobs = (runs[node.key] ?? []).filter(job => dated(job.startedAt));
   const owner = (child: TreeNode) => child.type === "agent" ? jobs.find(job => child.agent.ownerTaskId === job.id || child.agent.id === job.childConversationId) : undefined;
   const items: SidebarRow[] = [
    ...node.children.filter(child => !owner(child)).map(child => ({node: child, depth: depth+1, parent: node.key, key: child.key})),
    ...jobs.map(job => ({node, job, depth: depth+1, parent: node.key, key: runKey(node.key, job.id)})),
   ];
   const time = (row: SidebarRow) => row.job?.startedAt ?? (row.node.type === "agent" ? row.node.agent.createdAt : 0) ?? 0;
   items.sort((a,b) => time(a)-time(b) || a.key.localeCompare(b.key));
   for (const item of items) {
    if (item.job) {
     out.push(item);
     // A run is a parent like any other: its worker subtree shows only while the run's own
     // expansion key is open, so runs collapse independently of their owner.
     if (expanded.has(item.key)) walk(node.children.filter(child => owner(child)?.id === item.job!.id), depth+2, item.key);
    }
    else walk([item.node], depth+1, node.key);
   }
  }
 }
 walk(nodes,0); return out;
}
