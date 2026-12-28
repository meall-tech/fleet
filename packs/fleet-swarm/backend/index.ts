import { defineDoc, defineTask } from '@earendil-works/pi-durable';
import manifest from '../fleet-pack.json';
import { startSubagent, waitForSubagent } from '../../../apps/fleet-sdk/src/node/agent-runtime.js';
import { JobRuns, startJobRun } from '../../../apps/fleet-sdk/src/node/job-runtime.js';
import type { Context } from '@earendil-works/chord/context';
import type { PackHost, PackRuntime, PackSession } from '../../../apps/fleet-sdk/src/node/pack-host.js';
import { artifactUri } from '../../../apps/fleet-sdk/src/artifacts.js';
import { briefsFrom, synthesisFrom } from './parse.mjs';
import { researcherPrompt, plannerPrompt, synthesisPrompt } from './prompts.mjs';

// Session-scoped board the browser panel reads through the standard /docs endpoint.
export const SwarmBoard = defineDoc({
  kind: 'fleet-swarm.board', version: 1, scope: 'session',
  initial: () => ({ ready: false }),
  checkpointWhen: () => false
});

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type BoardResearcher = { key: string; focus: string; lens: string; status: 'running' | 'done' | 'lost' };
type Board = { ready: boolean; updatedAt?: number; taskId?: number; problem?: string; count?: number; model?: string; status?: string; briefs?: { focus: string; lens: string }[]; researchers?: BoardResearcher[]; answered?: number; degraded?: boolean; headline?: string; takeaways?: string[]; dissent?: string[]; artifactUri?: string; error?: string };

export async function register(host: PackHost): Promise<PackRuntime> {
  return { async dispose() {}, async quiesce() {}, async session(session: PackSession) {
    const definition = { ...manifest.components.jobs[0], summary: manifest.components.jobs[0].description, resultPath: 'swarm', seconds: 600 };
    const taskDef = defineTask<{ job: string; input: Record<string, string | number> }, { phase: string }, string>({
      name: 'pack.fleet-swarm.swarm', version: 1,
      initial: () => ({ phase: 'run' }),
      phases: { async run(task, runtime, context) {
        const active = { value: 0 };
        async function progress(index: number, child?: number) {
          active.value = index;
          await runtime.commit(async tx => {
            const run = (await tx.doc(JobRuns, task.conversationId)).items[String(task.id)];
            const now = runtime.now();
            run.phase = definition.phases[index].id;
            run.updatedAt = now;
            if (child !== undefined) run.childConversationId = child;
            run.phases.forEach((p, i) => {
              if (i > index || p.status === 'done') return;
              p.status = i === index ? 'running' : 'done';
              p.startedAt ??= now;
              if (i < index) p.endedAt ??= now;
            });
            return { status: 'running', checkpoint: task.state.checkpoint };
          }, context);
        }
        async function finish(text: string, failed = false) {
          await runtime.commit(async tx => {
            const run = (await tx.doc(JobRuns, task.conversationId)).items[String(task.id)];
            const now = runtime.now();
            run.status = failed ? 'failed' : 'completed';
            if (failed) run.error = text; else run.result = text;
            run.updatedAt = run.endedAt = now;
            run.phases.forEach((p, i) => {
              if (i < active.value) return;
              p.status = i > active.value ? 'skipped' : failed ? 'failed' : 'done';
              p.endedAt = now;
              if (i === active.value) p.summary = text.split('\n')[0].slice(0, 300);
            });
            return { status: 'terminal', outcome: failed ? { status: 'failed', error: { message: text } } : { status: 'completed', result: text } };
          }, context);
        }
        async function memo<T extends Json>(key: string, compute: () => Promise<T>): Promise<T> {
          const saved = await runtime.memo(key, context) as T | undefined;
          return saved === undefined ? await runtime.memo(key, await compute(), context) as T : saved;
        }
        async function board(update: (state: Board) => void, status: string) {
          await runtime.commit(async tx => {
            const state = await tx.doc(SwarmBoard);
            update(state as unknown as Board);
            (state as unknown as Board).status = status;
            (state as unknown as Board).updatedAt = runtime.now();
            return { status: 'running', checkpoint: task.state.checkpoint };
          }, context);
        }
        try {
          const problem = String(task.input.input.problem ?? '').trim();
          if (!problem || problem.length > 12000) throw new Error('Provide the problem to swarm on (1–12000 characters).');
          const count = Math.max(1, Math.min(20, Number(task.input.input.count) || 8));
          const model = String(task.input.input.model ?? '').trim().slice(0, 100) || undefined;
          const cwd = (await runtime.agent(context)).cwd ?? session.cwd;
          const agentSpec = model ? { model: model as never } : {};
          await progress(0);
          await board(state => {
            state.ready = true;
            state.taskId = Number(task.id);
            state.problem = problem;
            state.count = count;
            state.model = model;
            state.researchers = [];
            state.answered = 0;
            state.degraded = false;
            state.headline = undefined; state.takeaways = undefined; state.dissent = undefined; state.artifactUri = undefined; state.error = undefined;
          }, 'Planning coverage');
          // Planner: frozen in the checkpoint by memo before first launch.
          const briefs = await memo('briefs', async () => {
            const child = await startSubagent(runtime, { key: 'planner', prompt: plannerPrompt(count, problem, '') }, context);
            await progress(0, child.conversationId);
            const outcome = await waitForSubagent(runtime, child, context);
            if (outcome.status !== 'done' || typeof outcome.text !== 'string') throw new Error('The planner did not complete; no swarm was launched.');
            return briefsFrom(outcome.text, count);
          });
          await board(state => { state.briefs = briefs.map(b => ({ focus: b.focus, lens: b.lens })); }, 'Running the swarm');
          await progress(1);
          // Launch all researchers, then wait; partial swarms degrade, not fail.
          const handles = [] as { key: string; handle: Awaited<ReturnType<typeof startSubagent>> }[];
          for (let i = 0; i < briefs.length; i++) {
            const key = `research-${i}`;
            const handle = await startSubagent(runtime, { key, prompt: researcherPrompt(briefs[i], problem, ''), agent: agentSpec }, context);
            handles.push({ key, handle });
            await progress(1, handle.conversationId);
            await board(state => { (state.researchers ??= []).push({ key, focus: briefs[i].focus, lens: briefs[i].lens, status: 'running' }); }, `Running the swarm (${i + 1}/${briefs.length} launched)`);
          }
          const reports: { focus: string; lens: string; text: string }[] = [];
          for (const { key, handle } of handles) {
            const outcome = await waitForSubagent(runtime, handle, context);
            const done = outcome.status === 'done' && typeof outcome.text === 'string' && outcome.text.trim().length > 0;
            const i = Number(key.split('-').pop());
            await board(state => {
              const r = (state.researchers ?? []).find(x => x.key === key);
              if (r) r.status = done ? 'done' : 'lost';
            }, `Running the swarm (${reports.length}/${briefs.length} answered)`);
            if (done) reports.push({ focus: briefs[i].focus, lens: briefs[i].lens, text: (outcome as { text: string }).text });
          }
          if (!reports.length) throw new Error('Every swarm researcher failed to answer; nothing was published.');
          const degraded = reports.length < briefs.length;
          await board(state => { state.answered = reports.length; state.degraded = degraded; }, 'Synthesizing');
          await progress(2);
          const synthesis = await memo('synthesis', async () => {
            const child = await startSubagent(runtime, { key: 'synthesis', prompt: synthesisPrompt(problem, reports, '') , agent: agentSpec }, context);
            await progress(2, child.conversationId);
            const outcome = await waitForSubagent(runtime, child, context);
            if (outcome.status !== 'done' || typeof outcome.text !== 'string') throw new Error('The synthesis worker did not complete; findings were gathered but no report was produced.');
            return synthesisFrom(outcome.text);
          });
          await progress(3);
          const markdown = [
            `# ${synthesis.headline}`,
            '',
            `Swarm: ${reports.length}/${briefs.length} researchers answered${degraded ? ' (degraded: some researchers were lost)' : ''}.`,
            '',
            synthesis.report,
            synthesis.dissent.length ? `\n## Preserved dissent\n${synthesis.dissent.map(d => `- ${d}`).join('\n')}` : '',
            degraded ? `\n## Degradation notice\n${briefs.length - reports.length} researcher(s) did not answer; their lens coverage is a gap in this report.` : ''
          ].filter(Boolean).join('\n');
          const metadata = await host.artifacts.publish({
            sessionId: session.id,
            agentId: Number(task.conversationId),
            bytes: new TextEncoder().encode(markdown),
            name: `swarm-report-${task.id}.md`,
            caption: synthesis.headline,
            receiptKey: `swarm-report:${task.id}`
          }, context);
          const uri = artifactUri(metadata.id);
          const summary = `${synthesis.headline}\nSwarm: ${reports.length}/${briefs.length} answered${degraded ? ' (degraded)' : ''}.\nReport: ${uri}\n\n${synthesis.takeaways.map(t => `- ${t}`).join('\n')}`;
          await board(state => {
            state.headline = synthesis.headline;
            state.takeaways = synthesis.takeaways;
            state.dissent = synthesis.dissent;
            state.artifactUri = uri;
          }, 'Report published');
          return await finish(summary + (degraded ? `\n\nDegradation: ${briefs.length - reports.length} researcher(s) were lost; see the board for which lenses are gaps.` : ''));
        } catch (error) {
          if (runtime.signal.aborted) throw error;
          const message = error instanceof Error ? error.message : String(error);
          await board(state => { state.error = message; }, 'Failed');
          await finish(message, true);
        }
      } },
      async abort(task, runtime, context) {
        await runtime.commit(async tx => {
          const run = (await tx.doc(JobRuns, task.conversationId)).items[String(task.id)];
          if (!run) throw new Error(`Missing job run ${task.id}`);
          const now = runtime.now();
          run.status = 'aborted';
          run.error = 'Stopped before completion; no report is claimed.';
          run.updatedAt = run.endedAt = now;
          for (const phase of run.phases) {
            if (phase.status === 'done') continue;
            phase.status = phase.status === 'running' ? 'aborted' : 'skipped';
            phase.endedAt = now;
          }
          return { status: 'terminal', outcome: { status: 'aborted', reason: run.error } };
        }, context);
      }
    });
    const job = { definition, task: taskDef, start: (tx: any, input: any) => startJobRun(tx, { ...input, definition, task: taskDef }) };
    return { tasks: [job.task], jobs: [job], documents: [{ token: SwarmBoard, expose: 'agent' }] };
  }};
}
