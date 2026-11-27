// Test-only pack for a disposable core. Uses the real SDK, not seeded UI rows.
import type { PackHost, PackJob } from '../../../../../fleet-sdk/src/node/pack-host.js';
import { defineTask } from '@earendil-works/pi-durable';
import { type SubagentHandle, startSubagent, waitForSubagent } from '../../../../../fleet-sdk/src/node/agent-runtime.js';
import { JobRuns, startJobRun } from '../../../../../fleet-sdk/src/node/job-runtime.js';

export async function register(host: PackHost) {
  return { quiesce: async () => {}, dispose: async () => {}, async session() {
    const definition = { summary: 'Exercise subagent titles', resultPath: 'title-smoke', seconds: 1, ...host.manifest.components.jobs[0] };
    const task = defineTask({
      name: 'fixture.title-smoke', version: 1, initial: () => ({ phase: 'create' as const }),
      abort: async (_task, runtime, context) => {
        await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), context);
      },
      phases: { create: async (running, runtime, context) => {
        const handles: SubagentHandle[] = [];
        for (const options of [
          { key: 'titled', title: 'Reviewer title proof', prompt: 'Title fixture response' },
          { key: 'untitled', prompt: 'Untitled fixture response' },
        ]) {
          const child = await startSubagent(runtime, options, context);
          const result = await waitForSubagent(runtime, child, context);
          if (result.status !== 'done') throw new Error(result.reason);
          handles.push(child);
        }
        await runtime.commit(async tx => {
          const run = (await tx.doc(JobRuns, running.conversationId)).items[String(running.id)];
          run.status = 'completed';
          run.result = JSON.stringify(handles);
          run.childConversationId = handles[0].conversationId;
          run.phases[0].status = 'done';
          run.endedAt = run.updatedAt = runtime.now();
          return { status: 'terminal', outcome: { status: 'completed', result: handles } };
        }, context);
      } },
    });
    return { tasks: [task], jobs: [{ definition, task,
      start: (tx: Parameters<PackJob['start']>[0], input: Parameters<PackJob['start']>[1]) => startJobRun(tx, { ...input, definition, task }) }] };
  } };
}
