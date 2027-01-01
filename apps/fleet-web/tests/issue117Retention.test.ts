// Issue #117: run-catalog retention. Non-browser tests only (custom Vue host renderer, no DOM,
// no browser, no rendered-geometry claims). Covers: the production `demo.job-runs` ingestion and
// resolution helpers in client/jobs.ts (run through a faked store data layer, no copied logic),
// the AgentModel doc-frame path, and the TranscriptItem rendering contract for full versus
// tombstoned runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
import { AgentModel } from '../../fleet-sdk/src/models.js';
import type { JobRun, JobRunsDoc } from '../../fleet-sdk/src/jobs.js';

const require_ = createRequire(import.meta.url);
const JOB_RUNS_DOC = require_('../../fleet-sdk/src/jobs.js').JOB_RUNS_DOC as string;
/** Resolve the frontend's `@sdk/*` path alias to the real SDK sources. */
const sdkRequire = (id: string) => require_(new URL(`../../fleet-sdk/src/${id.slice(5).replace(/\.js$/, '')}.js`, import.meta.url).href);

const fullRun = (over: Partial<JobRun> = {}): JobRun => ({
  id: 7, job: 'demo', title: 'Demo job', run: 1, input: { path: '.' }, startedBy: 'agent',
  toolCallId: 'call_1', background: true, status: 'completed', phases: [{ id: 'gather', label: 'Gather', status: 'done', steps: [] }],
  resumed: 0, startedAt: 100, updatedAt: 200, endedAt: 200, ...over,
});
const tombstoneRun = (over: Partial<JobRun> = {}): JobRun => ({
  ...fullRun({ id: 3, toolCallId: undefined, input: {}, phases: [], status: 'failed', error: 'boom' }),
  childConversationId: 1003, tombstone: true, ...over,
});

// ------------------------------------------------------------------ AgentModel ingestion

test('#117: AgentModel exposes demo.job-runs doc frames so a transcript callId resolves to card state', () => {
  const model = new AgentModel();
  const doc: JobRunsDoc = { counts: { demo: 2 }, items: { '3': tombstoneRun(), '7': fullRun() } };
  model.apply({ type: 'snapshot', snapshot: { entries: [], tools: [], compactions: [], inbox: [], agent: { model: { provider: 'openrouter', modelId: 'm' } }, usage: { models: {}, tools: {} } } as never, inbox: [] } as never);
  model.apply({ type: 'doc', kind: JOB_RUNS_DOC, value: doc } as never);
  const runs = Object.values((model.state.docs[JOB_RUNS_DOC] as JobRunsDoc).items);
  assert.equal(runs.length, 2);
  // The production matching contract: a run resolvable by its run_durable_job call id …
  assert.equal(runs.find((r) => r.toolCallId === 'call_1')?.id, 7);
  // … and past (pruned) runs still resolvable by id for the sidebar and event anchors.
  const tomb = runs.find((r) => r.id === 3);
  assert.ok(tomb?.tombstone);
  assert.equal(tomb?.childConversationId, 1003, 'ownership survives on the ingested tombstone');
});

// ------------------------------------------------------------------ production jobs helpers

/** Load the production `client/jobs.ts` module with the store data layer faked. */
function loadJobs(doc: JobRunsDoc | undefined) {
  // The production module installs a shared 1 Hz clock; keep the test process exitable.
  const realSetInterval = globalThis.setInterval;
  const timers: ReturnType<typeof realSetInterval>[] = [];
  (globalThis as { setInterval: unknown }).setInterval = ((fn: () => void, ms: number) => {
    const t = realSetInterval(fn, ms);
    timers.push(t);
    return t;
  }) as typeof setInterval;
  const store = {
    selected: Vue.ref(undefined),
    device: Vue.ref(undefined),
    agentHandle: Vue.ref(undefined),
    sessionHandle: Vue.ref(undefined),
    agentState: Vue.ref({ ready: true, docs: doc ? { [JOB_RUNS_DOC]: doc } : {} }),
    attempt: async (fn: () => unknown) => fn(),
    hideInspector: () => {},
    narrow: Vue.ref(false),
    notify: () => {},
    select: () => {},
  };
  const source = readFileSync(new URL('../apps/fleet-web-fe/src/client/jobs.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const sdk = (id: string) => require_(new URL(`../../fleet-sdk/src/${id.slice('@sdk/'.length).replace(/\.js$/, '')}.js`, import.meta.url).href);
  new Function('require', 'exports', code)((id: string) => (id === './store' ? store : id.startsWith('@sdk/') ? sdk(id) : require_(id)), exports);
  for (const t of timers) clearInterval(t);
  (globalThis as { setInterval: unknown }).setInterval = realSetInterval;
  return exports as { jobRuns: { value: JobRun[] }; runById: (id: number) => JobRun | undefined; runByCall: (callId: string) => JobRun | undefined };
}

test('#117: production runByCall resolves a full run and runById resolves a pruned tombstone', () => {
  const doc: JobRunsDoc = { counts: { demo: 2 }, items: { '3': tombstoneRun(), '7': fullRun() } };
  const jobs = loadJobs(doc);
  assert.deepEqual(jobs.jobRuns.value.map((r) => r.id), [7, 3], 'newest first');
  assert.equal(jobs.runByCall('call_1')?.id, 7);
  assert.equal(jobs.runByCall('missing'), undefined, 'no card anchor for unknown calls');
  // A tombstone drops the transcript anchor on purpose: runByCall never resolves it, so no
  // degraded card can render; the run stays resolvable by id.
  assert.equal(jobs.runByCall('call_1'), jobs.runById(7));
  const tomb = jobs.runById(3);
  assert.ok(tomb?.tombstone);
  assert.equal(tomb?.toolCallId, undefined);
  assert.equal(jobs.runByCall(undefined as never), undefined, 'a falsy call id never matches a tombstone');
  // Empty catalog: no resolution and no crash.
  const empty = loadJobs(undefined);
  assert.deepEqual(empty.jobRuns.value, []);
  assert.equal(empty.runById(7), undefined);
  assert.equal(empty.runByCall('call_1'), undefined);
});

// ------------------------------------------------------------------ TranscriptItem rendering

let focusedHost: any = null;
function node(type = '', text = ''): any {
  return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null, focus() { focusedHost = this; } });
}
const renderer = Vue.createRenderer<any, any>({
  createElement: node, createText: (t) => node('#text', t), createComment: (t) => node('#comment', t),
  setText: (n, t) => { n.text = t; }, setElementText: (n, t) => { n.text = t; n.children = []; },
  parentNode: (n) => n.parent, nextSibling: (n) => n.parent?.children[n.parent.children.indexOf(n) + 1],
  patchProp: (n, k, _p, v) => { n.props[k] = v; },
  insert(n, p, a) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = p; const i = a && a !== n && p.children.includes(a) ? p.children.indexOf(a) : p.children.length; p.children.splice(i, 0, n); },
  remove(n) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = null; },
});
function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
  const srcDir = new URL('../apps/fleet-web-fe/src/', import.meta.url);
  const source = readFileSync(new URL(`../apps/fleet-web-fe/${relPath}`, import.meta.url), 'utf8');
  const { descriptor } = parse(source);
  const compiled = compileScript(descriptor, { id: 'test', inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
  const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const resolveId = (id: string) => {
    if (!id.startsWith('.')) return id;
    if (id.startsWith('./')) return new URL(id.replace('./', 'components/'), srcDir).href;
    if (id.startsWith('../design/') || id.startsWith('./design/')) return new URL(id.replace(/^\.\.\//, ''), srcDir).href;
    if (id === '../design') return new URL('design/index.ts', srcDir).href;
    if (id.startsWith('../')) return new URL(id.replace(/^\.\.\//, ''), srcDir).href;
    return id;
  };
  const req = (id: string) => {
    if (id in mocks) return mocks[id];
    if (id.endsWith('client/store') || id === './store') return store;
    if (id.endsWith('client/chat')) return { useChat: () => store, CHAT_KEY: Symbol('chat') };
    if (id.endsWith('client/packRuntime')) return { devicePacks: () => [], loadPackUi: () => undefined, packUiAvailable: () => false };
    if (id.endsWith('client/markdown')) return { markdown: (t: string) => t };
    if (id.endsWith('client/toolOutput')) return require_(new URL('../apps/fleet-web-fe/src/client/toolOutput.ts', import.meta.url).href);
    if (id.startsWith('@sdk/')) return sdkRequire(id);
    const resolved = resolveId(id);
    if (resolved.endsWith('.vue')) return compileVue(resolved.replace(/^.*apps\/fleet-web-fe\//, ''), mocks);
    if (id.startsWith('@sdk/')) return sdkRequire(id);
    return require_(resolved);
  };
  new Function('require', 'exports', code)(req, exports);
  return exports.default;
}
function mount(component: any, props: any = {}) { const root = node('root'); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }
function all(n: any): any[] { return [n, ...n.children.flatMap(all)]; }
const text = (n: any): string => (n.type === '#comment' ? '' : n.text) + n.children.map(text).join('');
const hasClass = (n: any, c: string) => typeof n.props.class === 'string' && n.props.class.split(/\s+/).includes(c);

const clientJobs = {
  jobDef: () => undefined,
  decide: () => undefined,
  stopRun: () => undefined,
  openAgent: () => undefined,
  pending: Vue.ref(undefined),
  now: Vue.ref(1_000_000),
  seconds: (ms: number) => `${Math.round(ms / 1000)}s`,
  runById: (id: number) => jobDoc().items[String(id)],
  runByCall: (callId: string) => Object.values(jobDoc().items).find((r) => r.toolCallId === callId),
};
const store = {
  detail: Vue.ref(undefined),
  device: Vue.ref(undefined),
  selected: Vue.ref(undefined),
  target: Vue.ref(undefined),
  json: (v: unknown) => JSON.stringify(v),
};
let docValue: JobRunsDoc | undefined;
const jobDoc = () => docValue ?? { counts: {}, items: {} };

const runItem = (run: JobRun) => ({
  kind: 'tool' as const, id: 1, name: 'run_durable_job', isLive: false,
  call: { callId: run.toolCallId ?? 'call_none', name: 'run_durable_job', status: 'done', args: {} },
});

test('#117: a run_durable_job tool item with a matching full run renders a JobCard; a tombstone does not', () => {
  const TranscriptItem = compileVue('src/components/TranscriptItem.vue', {
    '../client/jobs': { ...clientJobs, scopedJobs: () => ({ ...clientJobs }) },
    './store': store,
  });
  // Full run: the card renders with the run's data.
  docValue = { counts: { demo: 1 }, items: { '7': fullRun() } };
  const full = mount(TranscriptItem, { item: runItem(fullRun()) });
  const card = all(full.root).find((n) => typeof n.props['data-job-run'] === 'number');
  assert.ok(card, 'the job card renders for a full run');
  assert.ok(text(card).includes('Demo job'));
  // Tombstone run: no card, no crash (the tool call stays a plain tool block).
  docValue = { counts: { demo: 1 }, items: { '3': tombstoneRun() } };
  const pruned = mount(TranscriptItem, { item: runItem(tombstoneRun()) });
  assert.equal(all(pruned.root).find((n) => n.props['data-job-run'] !== undefined), undefined, 'no degraded card for a pruned run');
  assert.ok(all(pruned.root).length > 0, 'the transcript item still renders');
  // A call id matching nothing renders no card either.
  docValue = undefined;
  const none = mount(TranscriptItem, { item: runItem(fullRun()) });
  assert.equal(all(none.root).find((n) => n.props['data-job-run'] !== undefined), undefined);
});
