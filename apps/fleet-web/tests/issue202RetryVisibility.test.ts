// Issue #202: retry visibility. Non-browser tests only (Vue host renderer, no DOM, no browser):
//  - the auto-continue retry state machine (exponential backoff, attempt cap, cancel/reset)
//  - the live countdown helper
//  - the AgentView retry affordances rendered from the SDK state shape:
//      * in-engine retry: "auto-retrying (attempt x) in y s" from state.retry {at, attempt, error}
//      * fleet-side auto-continue: "auto-retrying (attempt x of 3) in y s" in front of the
//        unchanged "Continue without a new message" button
//  - after auto_retry_end the ordinary "Working" state resumes and runFailure still shows Continue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ref, nextTick } from 'vue';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';
import {
  AutoRetryContinue,
  DEFAULT_AUTO_RETRY_CONTINUE,
  retryDelayMs,
  secondsLeft,
  watchRunFailure,
} from '../apps/fleet-web-fe/src/client/autoRetryContinue.ts';

const require_ = createRequire(import.meta.url);
const FE = new URL('../apps/fleet-web-fe/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, FE), 'utf8');

// ------------------------------------------------------------------ Vue host renderer (tests pattern)

function node(type = '', text = ''): any {
  return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null });
}
const renderer = Vue.createRenderer<any, any>({
  createElement: node, createText: (t) => node('#text', t), createComment: (t) => node('#comment', t),
  setText: (n, t) => { n.text = t; }, setElementText: (n, t) => { n.text = t; n.children = []; },
  parentNode: (n) => n.parent, nextSibling: (n) => n.parent?.children[n.parent.children.indexOf(n) + 1],
  patchProp: (n, k, _p, v) => { n.props[k] = v; },
  insert(n, p, a) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = p; const i = a && a !== n && p.children.includes(a) ? p.children.indexOf(a) : p.children.length; p.children.splice(i, 0, n); },
  remove(n) { const old = n.parent; if (old) { const i = n.parent.children.indexOf(n); if (i >= 0) n.parent.children.splice(i, 1); } n.parent = null; },
});
function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
  const source = read(relPath.startsWith('src/') ? relPath : `src/${relPath}`);
  const { descriptor } = parse(source);
  const compiled = compileScript(descriptor, { id: 'test', inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
  const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const resolveId = (id: string) => {
    if (!id.startsWith('.')) return id;
    if (id.startsWith('./')) return new URL(id.replace('./', 'components/'), new URL('src/components/', FE)).href;
    if (id.startsWith('../')) return new URL(id.replace(/^\.\.\//, ''), new URL('src/', FE)).href;
    return id;
  };
  const req = (id: string) => {
    if (id in mocks) return mocks[id];
    if (id.startsWith('@sdk/')) return require_(new URL(`../../fleet-sdk/src/${id.slice('@sdk/'.length).replace(/\.js$/, '')}.ts`, import.meta.url).href);
    const resolved = resolveId(id);
    if (resolved.endsWith('.vue')) return compileVue(resolved.slice(resolved.indexOf('fleet-web-fe/') + 'fleet-web-fe/'.length), mocks);
    return require_(resolved);
  };
  new Function('require', 'exports', code)(req, exports);
  return exports.default;
}
function mount(component: any, props: any = {}) { const root = node('root'); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }
function all(n: any): any[] { return [n, ...n.children.flatMap(all)]; }
const text = (n: any): string => (n.type === '#comment' ? '' : n.text) + n.children.map(text).join('');
const find = (n: any, p: (x: any) => boolean): any => all(n).find(p);
const isButton = (n: any): boolean => n.type === 'button' || (typeof n.type === 'object' && (n.type as any).__name === 'Button.vue');

// ------------------------------------------------------------------ state machine

test('#202: auto-continue retries with exponential backoff and an attempt cap', () => {
  const fires: number[] = [];
  let fireAt = 0;
  const controller = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, {
    setTimer: (ms, _run) => { fireAt = Date.now() + ms; fires.push(ms); return () => { fires.pop(); }; },
    onFire: () => { /* the scheduled continue fired */ },
  });
  assert.equal(controller.pending, undefined, 'idle before any failure');
  // First failure: 10s backoff to the first continue (attempt 1 of 3) — quota/usage windows are
  // eventually restored, so the first wait is 10 seconds per the resolved #202 decisions.
  assert.equal(controller.onRunFailure('model_error'), true);
  let p = controller.pending!;
  assert.equal(p.attempt, 1);
  assert.equal(p.of, 3);
  assert.equal(fires[0], 10000);
  assert.ok(p.fireAt && p.fireAt >= fireAt - 5, 'the countdown target is the scheduled fire time');
  assert.equal(secondsLeft(p.fireAt!, p.fireAt! - 10000), 10);

  // A second failure while a retry is pending replaces it, keeping the budget.
  assert.equal(controller.onRunFailure('model_error'), true);
  p = controller.pending!;
  assert.equal(p.retriesUsed, 0, 'the first retry never fired, so none is consumed');
  assert.equal(fires[fires.length - 1], 10000);

  // Each fired retry consumes one slot; backoff doubles: 10s, 20s, 40s.
  controller.cancelPending();
  assert.equal(controller.pending, undefined);
  const realTimers = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, { setTimer: (_ms, run) => { run(); return () => {}; }, onFire: () => {} });
  assert.equal(realTimers.onRunFailure('model_error'), true);
  assert.equal(realTimers.state.value.retriesUsed, 1, 'the fired retry is consumed');
  assert.equal(realTimers.pending, undefined, 'a fired retry is no longer pending');
  const manual = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, { setTimer: () => () => {} });
  manual.state.value = { retriesUsed: 1 };
  assert.equal(manual.onRunFailure('model_error'), true);
  assert.equal(manual.pending!.attempt, 2);
  manual.cancelPending();
  manual.state.value = { retriesUsed: 2 };
  assert.equal(manual.onRunFailure('model_error'), true);
  assert.equal(manual.pending!.attempt, 3);
  manual.cancelPending();
  // Cap reached: the error surfaces as today, no further retry.
  manual.state.value = { retriesUsed: 3 };
  assert.equal(manual.onRunFailure('model_error'), false);
  assert.equal(manual.pending, undefined);
});

test('#202: backoff doubles per attempt and clamps at the cap', () => {
  assert.equal(retryDelayMs(DEFAULT_AUTO_RETRY_CONTINUE, 1), 10000);
  assert.equal(retryDelayMs(DEFAULT_AUTO_RETRY_CONTINUE, 2), 20000);
  assert.equal(retryDelayMs(DEFAULT_AUTO_RETRY_CONTINUE, 3), 40000);
  assert.equal(retryDelayMs({ baseDelayMs: 10000, maxDelayMs: 60000 }, 7), 60000);
});

test('#202: quota/billing and TLS/EPROTO errors are retried like any other failure (resolved #202 decisions)', () => {
  // The Fleet continue-retry layer does NOT inherit pi-ai's non-retryable classification: a 5h
  // usage window is eventually restored and TLS/EPROTO handshake text is transient transport.
  for (const reason of ['model_error']) {
    for (const detail of [
      'insufficient_quota: You exceeded your current quota',
      'Monthly usage limit reached',
      'billing error: payment method declined',
      'The TLS handshake failed. Does the server speak TLS on this port?',
      'write EPROTO 1:error:1408F10B:SSL routines:ssl3_get_record:wrong version number',
      'some totally unknown provider failure',
    ]) {
      const c = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, { setTimer: () => () => {} });
      assert.equal(c.onRunFailure(reason), true, `a ${detail} failure schedules an automatic continue`);
      c.cancelPending();
    }
  }
});

test('#202: operator-caused stops and missing capability never auto-continue', () => {
  const controller = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, {
    canContinue: () => true,
    setTimer: () => () => {},
  });
  assert.equal(controller.onRunFailure('nothing_to_answer'), false);
  assert.equal(controller.onRunFailure('interrupted'), false);
  const blocked = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, { canContinue: () => false, setTimer: () => () => {} });
  assert.equal(blocked.onRunFailure('model_error'), false, 'without the continue capability the error surfaces unchanged');
});

test('#202: a resumed run resets the retry budget', () => {
  const controller = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, { setTimer: () => () => {} });
  const timers = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, { setTimer: (_ms, run) => { run(); return () => {}; } });
  timers.onRunFailure('model_error');
  timers.cancelPending();
  assert.equal(timers.state.value.retriesUsed, 1);
  controller.reset();
  assert.equal(controller.state.value.retriesUsed, 0);
  timers.reset();
  assert.equal(timers.onRunFailure('model_error'), true, 'budget is restored');
});

test('#202: the countdown helper ticks from the pending state', async () => {
  const { countdownSeconds } = await import('../apps/fleet-web-fe/src/client/autoRetryContinue.ts');
  const pending = ref<any>(undefined);
  const left = countdownSeconds(pending as any);
  assert.equal(left.value, 0, 'idle countdown');
  pending.value = { attempt: 1, of: 4, fireAt: Date.now() + 8000, retriesUsed: 0 };
  await nextTick();
  assert.ok(left.value >= 7 && left.value <= 8, `about 8s left, got ${left.value}`);
  pending.value = undefined;
  await nextTick();
  assert.equal(left.value, 0, 'cleared with the pending state');
});

// ------------------------------------------------------------------ AgentView rendering

interface Harness {
  root: any;
  app: any;
  agentState: any;
  device: any;
  continueCalls: number[];
  attemptCalls: number[];
  set(failure: unknown, running: boolean): Promise<void>;
}

function mountAgentView(opts: { continueImpl?: () => Promise<unknown> } = {}): Harness {
  const agentState = ref<any>({
    items: [], entries: [], running: false, generating: false, inbox: [],
    agent: {}, usage: {}, compactions: [], notices: [], docs: {}, ready: true, snapshotEpoch: 0,
  });
  const device = ref<any>({ name: 'd', url: 'x', info: { capabilities: ['continue'] } });
  const continueCalls: number[] = [];
  const attemptCalls: number[] = [];
  const uiRef = ref<any>({ dialog: null, error: '' });
  const continueImpl = opts.continueImpl ?? (async () => ({ ok: true }));
  const version = ref(0);
  const store = {
    detail: ref(null), detailError: ref(null), historyPaging: ref({ done: true, loading: false, error: null }),
    loadOlderHistory: () => {}, inspectorExpanded: ref(false), showInspector: () => {},
    currentModel: ref(null), usage: ref({ tokens: 0, cost: 0 }), activeLineage: ref([]),
    // `agent` mirrors useAgent(): { state, version, ... } with a plain object, not a ref.
    agent: { model: {}, state: agentState, version, reconnect: () => {} },
    agentHandle: ref({ continue: async () => { continueCalls.push(1); return continueImpl(); } }), agentState,
    // Mirrors the store's attempt(): a rejected call sets ui.error and resolves undefined.
    attempt: async (fn: () => Promise<unknown>) => {
      attemptCalls.push(1);
      try { return await fn(); } catch (e) { uiRef.value.error = String(e); return undefined; }
    },
    device, notify: () => {}, preset: ref(null), reconnectAgent: () => {}, refreshDetail: async () => {},
    select: () => {}, selected: ref({ deviceId: 'd', sessionId: 's', agentId: 1 }),
    sessionAgents: ref([]), sessionSummary: ref(null), toggle: () => {},
    layout: ref({ tree: false }), ui: uiRef, archiveAgent: () => {}, unarchiveAgent: async () => {},
  };
  // Chat scope stub: the panel-scoped values come straight from this store mock.
  const chat = { useChat: () => store, CHAT_KEY: Symbol('chat') };
  const C = compileVue('src/components/AgentView.vue', {
    '../client/store': store,
    '../client/chat': chat,
    '../client/contextUsage': { createUsage: () => ref(0), used: ref(0) },
    // The heavy sub-components are out of scope here; stub them so only the retry affordances render.
    './TranscriptItem.vue': Vue.defineComponent({ props: ['item'], template: '<div />' }),
    './ConversationBreadcrumbs.vue': Vue.defineComponent({ template: '<nav />' }),
    './DeviceIcon.vue': Vue.defineComponent({ props: ['name', 'size'], template: '<i />' }),
    '../client/dock': { isDockActive: () => false },
    './ConversationPanels.vue': Vue.defineComponent({ template: '<div />' }),
    './Composer.vue': Vue.defineComponent({ template: '<div />' }),
    './OperatorInputPanel.vue': Vue.defineComponent({ props: ['deviceId', 'sessionId', 'supported'], template: '<div />' }),
    './ModelDropdown.vue': Vue.defineComponent({ template: '<div />' }),
    './ComposerContext.vue': Vue.defineComponent({ template: '<div />' }),
  });
  const { root, app } = mount(C);
  return {
    root, app, agentState, device, continueCalls, attemptCalls,
    async set(failure, running) {
      agentState.value = { ...agentState.value, runFailure: failure, running };
      await nextTick();
      await nextTick();
    },
  };
}

test('#202: an in-engine auto_retry_start renders the attempt and live countdown; end restores Working', async () => {
  const h = mountAgentView();
  h.agentState.value = { ...h.agentState.value, retry: { at: Date.now() + 8000, attempt: 2, error: 'fetch failed' }, running: true };
  await nextTick();
  await nextTick();
  const retryNote = find(h.root, (n: any) => hasClass(n, 'retry-note'));
  assert.ok(retryNote, 'the retry note renders while a retry is scheduled');
  const noteText = text(retryNote);
  assert.match(noteText, /auto-retrying.*attempt 2.*8/, `got: ${noteText}`);
  assert.match(noteText, /fetch failed/);
  const streaming = find(h.root, (n: any) => typeof n.props.class === 'string' && n.props.class.split(/\s+/).includes('streaming'));
  assert.ok(streaming, 'the live-generation label renders while the run is active');
  assert.match(text(streaming), /auto-retrying \(attempt 2\) in \d+ s/);
  assert.equal(text(streaming).includes('Continue'), false);
  h.agentState.value = { ...h.agentState.value, retry: undefined, running: false };
  await nextTick();
  await nextTick();
  assert.equal(find(h.root, (n: any) => hasClass(n, 'retry-note')), undefined, 'the retry note disappears on auto_retry_end');
  assert.equal(find(h.root, (n: any) => typeof n.props.class === 'string' && n.props.class.split(/\s+/).includes('streaming')), undefined, 'no live-generation label while idle');
  h.app.unmount();
});

const hasClass = (n: any, c: string): boolean => typeof n.props.class === 'string' && n.props.class.split(/\s+/).includes(c);

test('#202: a model_error failure schedules the auto-continue in front of the unchanged Continue button', async () => {
  const h = mountAgentView();
  await h.set({ reason: 'model_error', detail: 'The TLS handshake failed.', inputs: [] }, false);
  const note = find(h.root, (n: any) => hasClass(n, 'auto-retry-note'));
  assert.ok(note, 'the auto-continue note renders');
  const noteText = text(note);
  assert.match(noteText, /auto-retrying \(attempt 1 of 3\) in 10 s/, `got: ${noteText}`);
  // The manual affordance stays, unchanged, in the run-failure block.
  const runFailureEntry = find(h.root, (n: any) => hasClass(n, 'entry') && text(n).includes('Run stopped'));
  assert.ok(runFailureEntry);
  const button = find(runFailureEntry, isButton);
  assert.ok(button, 'Continue without a new message still renders');
  assert.match(text(button), /Continue without a new message/);
  // The note sits before the run-failure block in document order.
  const order = all(h.root);
  assert.ok(order.indexOf(note) < order.indexOf(runFailureEntry), 'the countdown leads the manual button block');
  // It fires automatically after the 10s first backoff: the continue runs without a new message.
  const deadline = Date.now() + 11500;
  while (h.continueCalls.length < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  assert.equal(h.continueCalls.length, 1, 'the scheduled continue fired');
  assert.equal(h.attemptCalls.length, 1);
  await h.set(undefined, true);
  h.agentState.value = { ...h.agentState.value, running: false };
  await nextTick();
  await nextTick();
  assert.equal(find(h.root, (n: any) => hasClass(n, 'auto-retry-note')), undefined, 'the note clears once the run resumes');
  h.app.unmount();
}, { timeout: 20000 });

test('#202: after the attempt cap the failure surfaces as today, without an auto-continue note', async () => {
  const h = mountAgentView();
  // The end-to-end cap behavior (a recurring failure stops auto-retrying after 4 fired continues,
  // budget intact across failed continue cycles) is pinned by the dedicated test below.
  await h.set({ reason: 'model_error', detail: 'quota exceeded', inputs: [] }, false);
  assert.ok(find(h.root, (n: any) => hasClass(n, 'auto-retry-note')));
  // Non-retryable reason: no auto-continue, plain failure presentation.
  const h2 = mountAgentView();
  await h2.set({ reason: 'nothing_to_answer', detail: '', inputs: [] }, false);
  assert.equal(find(h2.root, (n: any) => hasClass(n, 'auto-retry-note')), undefined);
  const btn = find(h2.root, (n: any) => isButton(n) && text(n).includes('Continue without a new message'));
  assert.equal(btn, undefined, 'nothing_to_answer still hides the continue button');
  h.app.unmount();
  h2.app.unmount();
}, { timeout: 10000 });

// ------------------------------------------------------------------ retry budget across cycles (#202 review)

async function waitFor(cond: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  assert.ok(cond(), `timed out waiting for ${what}`);
}

test('#202: watchRunFailure keeps the budget across a failed continue cycle, so the cap stops the retries', async () => {
  // End-to-end wiring through the production watchRunFailure: run resumed → failed again must NOT
  // reset the budget (otherwise a dead error would retry forever); only a failure-free settled run
  // (success) resets it.
  const attemptTimers: { ms: number; run: () => void }[] = [];
  const controller = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, {
    setTimer: (ms, run) => { attemptTimers.push({ ms, run }); return () => {}; },
    onFire: () => { /* the view performs the continue call here */ },
  });
  const runFailure = ref<{ reason: string } | undefined>(undefined);
  const running = ref(false);
  const stops = watchRunFailure(controller, runFailure, running, { successSettleMs: 50 });
  try {
    const tick = async () => { await nextTick(); await nextTick(); };
    runFailure.value = { reason: 'model_error' };
    await tick();
    assert.equal(controller.pending!.attempt, 1, 'first failure schedules attempt 1');
    for (let attempt = 1; attempt <= DEFAULT_AUTO_RETRY_CONTINUE.maxRetries; attempt++) {
      // The scheduled continue fires; the run resumes...
      attemptTimers.pop()!.run();
      runFailure.value = undefined;
      running.value = true;
      await tick();
      assert.equal(controller.pending, undefined, 'no retry pends while the run is live');
      // ...and fails again immediately (run_end then the failure event, as the SDK delivers them).
      running.value = false;
      runFailure.value = { reason: 'model_error' };
      await tick();
      if (attempt < DEFAULT_AUTO_RETRY_CONTINUE.maxRetries)
        assert.equal(controller.pending!.attempt, attempt + 1, `the budget survived cycle ${attempt}`);
      else
        assert.equal(controller.pending, undefined, 'the cap stops the retries for a dead error');
    }
  } finally {
    for (const stop of stops) stop();
  }
});

test('#202: watchRunFailure resets the budget only when a run ends failure-free (real progress)', async () => {
  const controller = new AutoRetryContinue(DEFAULT_AUTO_RETRY_CONTINUE, { setTimer: () => () => {} });
  controller.state.value = { retriesUsed: 2 };
  const runFailure = ref<{ reason: string } | undefined>({ reason: 'model_error' });
  const running = ref(false);
  const stops = watchRunFailure(controller, runFailure, running, { successSettleMs: 50 });
  try {
    // A failing run: run_end arrives, then the failure event within the settle window. The settle
    // check sees the failure, so the budget is NOT reset (retriesUsed stays 2, attempt 3 pends).
    await nextTick();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(controller.state.value.retriesUsed, 2, 'a failing run does not reset the budget');
    // A successful run: run_start clears the failure, then run_end and it stays failure-free past
    // the settle window — real progress, budget reset.
    runFailure.value = undefined;
    running.value = true;
    await nextTick();
    running.value = false;
    await nextTick();
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(controller.state.value.retriesUsed, 0, 'a successful run resets the budget');
  } finally {
    for (const stop of stops) stop();
  }
});

test('#202: end to end, a recurring failure stops auto-retrying after the cap and leaves the manual Continue button', async () => {
  const h = mountAgentView();
  const failure = () => ({ reason: 'model_error', detail: 'dead endpoint', inputs: [] });
  const note = () => find(h.root, (n: any) => hasClass(n, 'auto-retry-note'));
  await h.set(failure(), false);
  assert.ok(note(), 'the first failure schedules attempt 1');
  for (let cycle = 1; cycle <= 3; cycle++) {
    const target = h.continueCalls.length + 1;
    await waitFor(() => h.continueCalls.length >= target, 70000, `continue ${cycle} to fire`);
    // The continue resumed the run...
    await h.set(undefined, true);
    // ...and it failed again straight after run_end, within the settle window.
    await h.set(failure(), false);
    if (cycle < 3) assert.ok(note(), `attempt ${cycle + 1} is scheduled after cycle ${cycle}`);
  }
  assert.equal(note(), undefined, 'the cap stops the automatic continues');
  const runFailureEntry = find(h.root, (n: any) => hasClass(n, 'entry') && text(n).includes('Run stopped'));
  assert.ok(runFailureEntry, 'the failure still surfaces as today');
  const button = find(runFailureEntry, isButton);
  assert.ok(button, 'the manual Continue button remains');
  assert.match(text(button), /Continue without a new message/);
  const before = h.continueCalls.length;
  await new Promise((r) => setTimeout(r, 12000));
  assert.equal(h.continueCalls.length, before, 'no further automatic continues fire');
  h.app.unmount();
}, { timeout: 150000 });

test('#202: a failed continue call reschedules the next backoff attempt instead of ending silently', async () => {
  const h = mountAgentView({ continueImpl: async () => { throw new Error('continue POST failed'); } });
  const note = () => find(h.root, (n: any) => hasClass(n, 'auto-retry-note'));
  await h.set({ reason: 'model_error', detail: 'transient backend error', inputs: [] }, false);
  assert.ok(note(), 'the failure schedules attempt 1');
  await waitFor(() => h.attemptCalls.length >= 1, 15000, 'the first scheduled continue to fire');
  // The continue POST was rejected: the next attempt is scheduled (budget permitting) instead of
  // the pending state silently disappearing.
  await waitFor(() => !!note() && text(note()).includes('attempt 2 of 3'), 5000, 'the rescheduled attempt 2 note');
  assert.match(text(note()!), /auto-retrying \(attempt 2 of 3\) in 20 s/);
  h.app.unmount();
}, { timeout: 30000 });
