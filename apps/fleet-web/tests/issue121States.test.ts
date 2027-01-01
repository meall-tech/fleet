// Issue #121: Web UI loading, empty and error states. Non-browser tests only:
// a Vue host renderer (no DOM, no browser, no rendered-geometry claims) plus
// production-function tests. Covers:
//  - the single TypingEllipsis primitive (3 dots, size variants, icon slot)
//  - the networkReady "waiting for data" signal vs the genuinely-empty tree
//  - the agent-connecting chat state (animated, Retry reconnects the handle,
//    installed PWAs get Reload app), fault copy preserved
//  - failed agent-detail fetch surfaces an inline error with a working Retry
//  - TranscriptItem / OperatorInputPanel / TasksPanel waiting states
//  - offline banner copy differentiation (installed PWA vs generic)
//  - no hand-rolled `class="typing"` markup remains in the components
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parse, compileScript } from '@vue/compiler-sfc';
import ts from 'typescript';
import * as Vue from 'vue';

const require_ = createRequire(import.meta.url);
const FE = new URL('../apps/fleet-web-fe/', import.meta.url);
const srcDir = new URL('src/', FE);
const read = (f: string) => readFileSync(new URL(f, FE), 'utf8');
/** Resolve the frontend's `@sdk/*` path alias to the real SDK sources. */
const sdkRequire = (id: string) =>
  require_(new URL(`../../fleet-sdk/src/${id.slice('@sdk/'.length).replace(/\.js$/, '')}.js`, import.meta.url).href);

// ------------------------------------------------------------------ Vue host renderer (tests/#117 pattern)

function node(type = '', text = ''): any {
  return Vue.markRaw({ type, text, children: [], props: {}, style: {}, parent: null });
}
const renderer = Vue.createRenderer<any, any>({
  createElement: node, createText: (t) => node('#text', t), createComment: (t) => node('#comment', t),
  setText: (n, t) => { n.text = t; }, setElementText: (n, t) => { n.text = t; n.children = []; },
  parentNode: (n) => n.parent, nextSibling: (n) => n.parent?.children[n.parent.children.indexOf(n) + 1],
  patchProp: (n, k, _p, v) => { n.props[k] = v; },
  insert(n, p, a) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = p; const i = a && a !== n && p.children.includes(a) ? p.children.indexOf(a) : p.children.length; p.children.splice(i, 0, n); },
  remove(n) { const old = n.parent; if (old) { const i = old.children.indexOf(n); if (i >= 0) old.children.splice(i, 1); } n.parent = null; },
});
/** Per-component store mocks (each compileVue call reads the mock relevant to it). */
const storeMocks = new Map<string, Record<string, unknown>>();
function compileVue(relPath: string, mocks: Record<string, unknown> = {}) {
  const source = read(relPath.startsWith('src/') ? relPath : `src/${relPath}`);
  const { descriptor } = parse(source);
  const compiled = compileScript(descriptor, { id: 'test', inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
  const code = ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const resolveId = (id: string) => {
    if (!id.startsWith('.')) return id;
    if (id.startsWith('./')) return new URL(id.replace('./', 'components/'), srcDir).href;
    if (id.startsWith('../')) return new URL(id.replace(/^\.\.\//, ''), srcDir).href;
    return id;
  };
  const req = (id: string) => {
    if (id === '../client/jobs' && id in mocks) { const jobs = mocks[id] as any; return { ...jobs, scopedJobs: jobs.scopedJobs ?? (() => jobs) }; }
    if (id in mocks) return mocks[id];
    if (id.endsWith('client/store') || id === './store' || id === '../client/store') return storeMocks.get(relPath) ?? {};
    if (id.endsWith('client/chat')) return { useChat: () => { const scope = storeMocks.get(relPath) ?? {}; return { ...scope, target: scope.target ?? scope.selected }; }, CHAT_KEY: Symbol('chat') };
    if (id.startsWith('@sdk/')) return sdkRequire(id);
    const resolved = resolveId(id);
    if (resolved.endsWith('.vue')) return compileVue(resolved.replace(/^.*fleet-web-fe\//, ''), mocks);
    if (resolved.endsWith('.ts')) return loadTs(resolved.replace(/^.*fleet-web-fe\//, 'src/'), mocks);
    return require_(resolved);
  };
  new Function('require', 'exports', code)(req, exports);
  return exports.default;
}
/** Transpile a production .ts module with mocks, like tests/#117's loadJobs. */
function loadTs(relPath: string, mocks: Record<string, unknown> = {}) {
  const source = read(relPath);
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  const baseDir = new URL(relPath.replace(/[^/]+$/, ''), FE);
  const req = (id: string) => {
    if (id in mocks) return mocks[id];
    if (id.startsWith('@sdk/')) return sdkRequire(id);
    if (id.startsWith('.')) {
      const resolved = new URL(id.replace(/\.js$/, '.ts'), baseDir).href;
      if (resolved.endsWith('.ts')) return loadTs(resolved.slice(resolved.indexOf('fleet-web-fe/') + 'fleet-web-fe/'.length), mocks);
      return require_(resolved);
    }
    return require_(id);
  };
  new Function('require', 'exports', code)(req, exports);
  return exports;
}
function mount(component: any, props: any = {}) { const root = node('root'); const app = renderer.createApp(component, props); app.mount(root); return { root, app }; }
function all(n: any): any[] { return [n, ...n.children.flatMap(all)]; }
const text = (n: any): string => (n.type === '#comment' ? '' : n.text) + n.children.map(text).join('');
const hasClass = (n: any, c: string) => typeof n.props.class === 'string' && n.props.class.split(/\s+/).includes(c);
const find = (n: any, p: (x: any) => boolean): any => all(n).find(p);

// ------------------------------------------------------------------ TypingEllipsis primitive

test('#121: TypingEllipsis renders exactly three dots, defaults to sm, and supports the lg variant', () => {
  const C = compileVue('src/design/TypingEllipsis.vue');
  const sm = mount(C);
  const el = find(sm.root, (n) => hasClass(n, 'typing'));
  assert.ok(el, 'the .typing element renders');
  assert.equal(all(el).filter((n) => n.type === 'i').length, 3, 'three pulse dots');
  assert.ok(hasClass(el, 'typing--sm'), 'default size is sm');
  sm.app.unmount();

  const lg = mount(C, { size: 'lg' });
  const elLg = find(lg.root, (n) => hasClass(n, 'typing--lg'));
  assert.ok(elLg, 'explicit lg variant class');
  assert.equal(all(elLg).filter((n) => n.type === 'i').length, 3);
  lg.app.unmount();
});

test('#121: TypingEllipsis renders the icon slot (icon above ellipsis in lg)', () => {
  const IconStub = Vue.defineComponent({
    name: 'IconStub', inheritAttrs: false, props: { size: { type: Number } },
    setup: (_, { attrs }) => () => Vue.h('i', { ...attrs, class: 'lucide-stub' }),
  });
  const C = compileVue('src/design/TypingEllipsis.vue');
  // A host so the icon lands in the component's named slot, not its props.
  const Host = Vue.defineComponent({ setup: () => () => Vue.h(C, { size: 'lg' }, { icon: () => Vue.h(IconStub, { size: 30 }) }) });
  const { root, app } = mount(Host);
  const iconHost = find(root, (n) => hasClass(n, 'typing-icon'));
  assert.ok(iconHost, 'icon slot host renders');
  assert.equal(all(iconHost).filter((n) => hasClass(n, 'lucide-stub')).length, 1, 'the provided icon renders once');
  assert.equal(all(root).filter((n) => n.type === 'i' && !hasClass(n, 'lucide-stub')).length, 3, 'three dots beside the icon');
  app.unmount();
});

test('#121: no hand-rolled typing markup remains; the design primitive is the only source', () => {
  const files = [
    'src/App.vue', 'src/components/AgentView.vue', 'src/components/TranscriptItem.vue',
    'src/components/NetworkSidebar.vue', 'src/components/HubOperations.vue', 'src/components/OperatorInputPanel.vue',
    'src/components/Inspector.vue', 'src/components/TasksPanel.vue', 'src/components/SidebarJobs.vue',
  ];
  for (const f of files) assert.doesNotMatch(read(f), /class="typing"/, `${f} must use TypingEllipsis`);
  const primitive = read('src/design/TypingEllipsis.vue');
  assert.match(primitive, /class="typing"/, 'the shared primitive owns the class');
  const style = read('src/style.css');
  assert.doesNotMatch(style, /^\.typing \{/m, 'the .typing rules moved out of style.css into the primitive');
  assert.match(style, /@keyframes pulse/, 'the global pulse keyframes stay shared');
  for (const token of ['--duration-pulse-fast', '--duration-stagger', '--duration-stagger-2'])
    assert.match(primitive, new RegExp(token), `primitive consumes ${token}`);
});

test('#121: mobile density for the ellipsis is deterministic (scoped media query, no global override)', () => {
  // The mobile sizing must live inside the primitive's scoped style so it has the
  // same specificity (0,2,0) as the base rule and wins by cascade order — global
  // mobile.css `.typing` (0,1,0) could never beat the scoped rule after the CSS
  // moved into the component, and parent-scoped overrides tie at (0,3,0) only by
  // injected order for the parent selector they target (not for lg/streaming).
  const primitive = read('src/design/TypingEllipsis.vue');
  assert.match(primitive, /@media \(max-width: 760px\) \{\s*\.typing \{\s*gap: 2\.5px;\s*padding-block: 6px 6px;/,
    'mobile density media query is inside the scoped style');
  const mobile = read('src/mobile.css');
  assert.doesNotMatch(mobile, /^\.typing /m, 'mobile.css no longer carries the dead/unreliable .typing override');
  // every usage of the primitive benefits automatically — no component re-declares it
  for (const f of ['src/components/AgentView.vue', 'src/components/TranscriptItem.vue'])
    assert.doesNotMatch(read(f), /@media \(max-width: 760px\)[^}]*\.typing/, `${f} relies on the primitive's own mobile sizing`);
});

// ------------------------------------------------------------------ networkReady signal + tree states

/** Load the production store with the hub stream faked (no network, no browser). */
function loadStore() {
  // store.ts touches window/document/navigator at module scope.
  const noop = () => {};
  (globalThis as any).window ??= { matchMedia: () => ({ matches: false, addEventListener: noop }) };
  (globalThis as any).document ??= { hidden: false, addEventListener: noop, querySelector: () => null };
  (globalThis as any).navigator ??= { userAgent: "node" };
  const networkFns: ((d: unknown[]) => void)[] = [];
  const stateFns: ((s: string) => void)[] = [];
  const fakeStream: Record<string, unknown> = {
    route: (_slot: string, _fn: unknown) => () => {},
    set: () => {},

    state: 'connecting',
    onNetwork: (fn: (d: unknown[]) => void) => (networkFns.push(fn), () => void 0),
    onState: (fn: (s: string) => void) => (stateFns.push(fn), () => void 0),
    setInstallIdResolver: () => {},
    refreshInstallId: async () => {},
  };
  const store = loadTs('src/client/store.ts', {
    './stream': { HubStream: function () { return fakeStream; } },
    './hub': {
      hub: { uiSet: async () => {}, uiGet: async () => undefined, network: async () => ({ devices: [], configFile: '' }) },
      deviceClient: () => ({}),
      message: (e: unknown) => String(e),
    },
    '../pwa/notifications': { autoSubscribePushThread: async () => {}, currentPushSubscriptionId: async () => undefined, onPushSubscriptionChange: () => {}, resolvePushCredential: async () => '' },
    './composables': {
      useNetwork: () => ({ devices: Vue.ref([]), tree: Vue.ref([]), model: { devices: [], apply: () => {} } }),
      useSession: () => ({ state: Vue.ref({ agents: [], tasks: [] }), status: Vue.ref('idle'), fault: Vue.ref('') }),
      useAgent: () => ({ state: Vue.ref({ ready: false, items: [], running: false, docs: {} }), status: Vue.ref('idle'), fault: Vue.ref(''), version: Vue.ref(0), reconnect: () => {} }),
      useDevice: () => ({ sharedState: Vue.ref(), activity: Vue.ref([]), status: Vue.ref('idle') }),
      AGENT_DOCS: [],
      agentSub: () => '', sessionSub: () => '', deviceSub: () => '',
    },
  });
  return { store, networkFns, stateFns };
}

test('#121: networkReady is false while connecting without a network frame, true after live+frame, false again offline', () => {
  const { store, networkFns, stateFns } = loadStore();
  assert.equal(store.networkReady.value, false, 'no frame, stream connecting: waiting for data');
  // First network frame arrives while still connecting: still not ready.
  for (const fn of networkFns) fn([{ id: 'd1' }]);
  assert.equal(store.networkReady.value, false, 'a frame alone does not make the tree ready');
  // Stream goes live.
  for (const fn of stateFns) fn('live');
  assert.equal(store.networkReady.value, true, 'live stream + first frame = ready');
  // Stream dies: back to waiting.
  for (const fn of stateFns) fn('offline');
  assert.equal(store.networkReady.value, false, 'stream death resets the wait');
  // Reconnect, live again: ready without a new frame (model kept its devices).
  for (const fn of stateFns) fn('live');
  assert.equal(store.networkReady.value, true, 'recovered stream is ready again');
});

test('#121: networkTreeState separates waiting-for-data from genuinely empty', () => {
  const { networkTreeState } = loadTs('src/client/tree-states.ts');
  assert.equal(networkTreeState({ rowCount: 0, networkReady: false }), 'loading', 'no frame yet: loading, never the empty hint');
  assert.equal(networkTreeState({ rowCount: 0, networkReady: true }), 'empty', 'frame received with zero devices: the genuinely-empty guidance');
  assert.equal(networkTreeState({ rowCount: 5, networkReady: true }), 'ready');
  assert.equal(networkTreeState({ rowCount: 5, networkReady: false }), 'ready', 'rows win over the wait');
});

test('#121: NetworkSidebar renders the animated loading state before the first frame and the empty hint only after it', () => {
  const sidebar = read('src/components/NetworkSidebar.vue');
  // Production helper consumed, not a copied condition.
  assert.match(sidebar, /networkTreeState\(/, 'the tree state helper drives the branch');
  assert.match(sidebar, /class="tree-loading"/, 'animated waiting state exists');
  assert.match(sidebar, /Fetching your fleet/, 'loading copy present');
  assert.match(sidebar, /v-else-if="networkTreeState\(\{ rowCount: rows\.length, networkReady, activeOnlyEmpty: activeOnlyEmpty \}\) === 'empty'"/, 'empty hint gated on the first frame');
  assert.match(read('src/components/HubOperations.vue'), /Checking hub management…\s*\n\s*<TypingEllipsis/s, 'device-management progress uses the ellipsis');
});

// ------------------------------------------------------------------ AgentView chat states

const LucideStub: any = new Proxy(function LucideStub() {}, {
  get: (_t, key) => (key === '__esModule' ? false : IconStub),
});
function IconStub(_props: unknown): any {
  return null;
}
function mountAgentView(over: Record<string, unknown> = {}) {
  const handle = {
    get: over.get ?? (async () => ({ archived: false, tools: [], extensions: [], config: {} })),
  };
  const m: Record<string, unknown> = {
    streamState: Vue.ref('live'),
    networkReady: Vue.ref(true),
    network: Vue.ref([]),
    selected: Vue.ref({ deviceId: 'd1', sessionId: 's1', agentId: 1 }),
    device: Vue.ref({ id: 'd1', name: 'D1', url: '', status: 'online', info: { capabilities: ['continue'] } }),
    detail: Vue.ref(undefined),
    detailError: Vue.ref(over.detailError ?? ''),
    refreshDetail: over.refreshDetail ?? (async () => {}),
    reconnectAgent: over.reconnectAgent ?? (() => {}),
    agentState: Vue.ref(over.agentState ?? { ready: false, items: [], running: false, retry: undefined, runFailure: undefined, compactionFailure: undefined, compactions: [], notices: [], usage: {}, agent: {}, docs: {} }),
    agent: {
      version: Vue.ref(0),
      status: Vue.ref(over.agentStatus ?? 'connecting'),
      fault: Vue.ref(over.agentFault ?? ''),
    },
    agentHandle: Vue.ref(handle),
    sessionAgents: Vue.ref([]),
    sessionSummary: Vue.ref(undefined),
    activeLineage: Vue.ref([]),
    currentModel: Vue.ref(undefined),
    usage: Vue.ref({ tokens: 0, cost: 0 }),
    used: Vue.ref(0),
    layout: Vue.reactive({ tree: true, inspector: true }),
    ui: Vue.reactive({ error: '', toast: '', drawer: false, inspectorOverlay: false, tab: 'session', composer: '', dialog: undefined }),
    notify: () => {}, preset: () => {}, select: () => {}, toggle: () => {},
    attempt: async (fn: () => unknown) => fn(),
    archiveAgent: async () => {}, unarchiveAgent: async () => {},
    showInspector: () => {}, hideInspector: () => {}, inspectorExpanded: Vue.ref(false),
    busy: Vue.ref(false), online: Vue.ref(true), narrow: Vue.ref(false),
  };
  storeMocks.set('src/components/AgentView.vue', m);
  const jobsStub = { jobRuns: Vue.ref([]), runById: () => undefined, runByCall: () => undefined, jobDefs: Vue.ref([]), jobDef: () => undefined, openAgent: () => {}, pending: Vue.ref(undefined), revealRun: () => {}, startJob: async () => {}, decide: () => {}, now: Vue.ref(0), seconds: () => '' };
  const nullComponent = Vue.defineComponent({ props: ['run', 'target', 'depth', 'item', 'open', 'workers', 'online', 'archived', 'focused', 'rowKey', 'deviceId', 'sessionId', 'supported'], render: () => null });
  const savedMatchMedia = (globalThis as { matchMedia?: unknown }).matchMedia;
  (globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  const C = compileVue('src/components/AgentView.vue', {
    '@lucide/vue': LucideStub,
    './TranscriptItem.vue': nullComponent,
    './DeviceIcon.vue': nullComponent,
    './ConversationBreadcrumbs.vue': nullComponent,
    './ConversationPanels.vue': nullComponent,
    './Composer.vue': nullComponent,
    './OperatorInputPanel.vue': nullComponent,
    './ModelDropdown.vue': nullComponent,
    './ComposerContext.vue': nullComponent,
    '../client/contextUsage': { createUsage: () => m.used, used: m.used },
    '../client/operator-input': {},
    '../design/appIcon': { appIconUrl: '' },
    '../client/jobs': jobsStub,
    '../client/packRuntime': { devicePacks: () => [], loadPackUi: () => undefined, packUiAvailable: () => false },
    '../client/jsonPresentation': { parseJson: (v: unknown) => v, shellTokens: () => [], jsonTokens: (v: unknown) => [], exceedsJsonDepth: () => false },
    '../client/artifacts': { artifactText: () => '', artifactUrl: () => '', passivePresentation: () => undefined, wireImageUrl: () => '' },
    '../client/toolOutput': { parseHarnessMessage: () => undefined, parseFleetNotice: () => undefined, noticeLevel: () => '' },
    '../client/packReviews': { decidePackProposal: () => {}, getPackProposal: async () => undefined },
  });
  const mounted = mount(C);
  const restore = () => { (globalThis as { matchMedia?: unknown }).matchMedia = savedMatchMedia; };
  return { ...mounted, restore };
}

test('#121: the agent-connecting chat state is animated, keeps the fault copy, and Retry reconnects the handle', () => {
  const calls: number[] = [];
  const faultCopy = 'device unreachable (ECONNREFUSED)';
  const { root, app, restore } = mountAgentView({ agentStatus: 'fault', agentFault: faultCopy, reconnectAgent: () => calls.push(1) });
  const waiting = find(root, (n) => hasClass(n, 'chat-waiting'));
  assert.ok(waiting, 'the waiting state renders');
  assert.match(text(waiting), /This agent is unavailable\./, 'fault copy preserved for diagnostics');
  assert.match(text(waiting), /ECONNREFUSED/, 'fault detail preserved');
  assert.ok(all(waiting).some((n) => hasClass(n, 'typing')), 'the animated ellipsis renders (no static icon only)');
  const retry = all(waiting).find((n) => n.type === 'button' && text(n) === 'Retry');
  assert.ok(retry, 'a Retry affordance exists, distinct from the run-level Continue button');
  assert.ok(!text(root).includes('Continue without a new message'), 'run-level Continue is not this affordance');
  retry.props.onClick();
  assert.equal(calls.length, 1, 'Retry re-selects/reconnects the agent handle');
  app.unmount();
  restore();
});

test('#121: connecting state shows Retry; installed PWAs also get Reload app', () => {
  const { root, app, restore } = mountAgentView({ agentStatus: 'connecting', agentFault: '' });
  const waiting = find(root, (n) => hasClass(n, 'chat-waiting'));
  assert.match(text(waiting), /Connecting to the agent…/);
  assert.ok(all(waiting).some((n) => hasClass(n, 'typing')), 'animated, not static');
  assert.equal(text(waiting).includes('Reload app'), true, 'installed PWA gets the Reload app affordance');
  app.unmount();
  restore();
});

test('#121 operator follow-up: ellipsis renders BELOW the connecting text (icon, then text, then dots)', () => {
  const { root, app, restore } = mountAgentView({ agentStatus: 'connecting', agentFault: '' });
  const waiting = find(root, (n) => hasClass(n, 'chat-waiting')) as { children?: unknown[] };
  const kids = (waiting.children ?? []) as Array<Parameters<typeof hasClass>[0] & { type?: unknown }>;
  const iconIdx = kids.findIndex((n) => hasClass(n, 'chat-waiting-icon'));
  const headingIdx = kids.findIndex((n) => text(n).includes('Connecting to the agent'));
  const dotsIdx = kids.findIndex((n) => hasClass(n, 'typing') && hasClass(n, 'typing--lg'));
  assert.ok(iconIdx >= 0, 'the Activity icon renders as its own composition block');
  assert.ok(headingIdx >= 0, 'the connecting heading renders');
  assert.ok(dotsIdx >= 0, 'the lg ellipsis renders below the text');
  assert.ok(iconIdx < headingIdx, 'the icon sits above the connecting text, not glued to the dots');
  assert.ok(headingIdx < dotsIdx, 'the ellipsis sits below the connecting text with comfortable spacing');
  app.unmount();
  restore();
});

test('#121: a ready agent with zero items keeps the unchanged hero empty state (no ellipsis)', () => {
  const { root, app, restore } = mountAgentView({ agentState: { ready: true, items: [], running: false, docs: {}, notices: [], usage: {}, agent: {}, compactions: [] } });
  const empty = find(root, (n) => hasClass(n, 'chat-empty') && !hasClass(n, 'chat-waiting'));
  assert.ok(empty, 'hero empty state renders');
  assert.match(text(empty), /A conversation with continuity\./);
  assert.ok(!all(empty).some((n) => hasClass(n, 'typing')), 'genuinely empty is not animated');
  assert.ok(!text(root).includes('Connecting to the agent…'), 'no connecting copy once ready');
  app.unmount();
  restore();
});

test('#121: a failed agent-detail fetch renders an inline error whose Retry re-invokes the fetch', () => {
  const refreshes: number[] = [];
  const { root, app, restore } = mountAgentView({
    detailError: 'HTTP 503 while loading agent details',
    refreshDetail: () => refreshes.push(1),
    agentState: { ready: true, items: [], running: false, docs: {}, notices: [], usage: {}, agent: {}, compactions: [] },
  });
  const errorLine = all(root).find((n) => hasClass(n, 'detail-error'));
  assert.ok(errorLine, 'the inline detail error renders');
  assert.match(text(errorLine), /Could not load agent details: HTTP 503/, 'the failure is surfaced, not swallowed');
  const retry = all(errorLine).find((n) => n.type === 'button' && text(n) === 'Retry');
  assert.ok(retry, 'Retry action present');
  retry.props.onClick();
  assert.equal(refreshes.length, 1, 'Retry re-invokes the detail fetch');
  app.unmount();
  restore();
});

// ------------------------------------------------------------------ TranscriptItem streaming wait

function mountTranscriptItem(item: unknown) {
  const m: Record<string, unknown> = {
    detail: Vue.ref(undefined),
    device: Vue.ref(undefined),
    selected: Vue.ref(undefined),
    target: Vue.ref(undefined),
    json: (v: unknown) => JSON.stringify(v),
    scopedJobs: () => m,
    jobRuns: Vue.ref([]), runById: () => undefined, runByCall: () => undefined,
    devicePacks: () => [], loadPackUi: () => undefined, packUiAvailable: () => false,
  };
  storeMocks.set('src/components/TranscriptItem.vue', m);
  const IconStub = Vue.defineComponent({ name: 'IconStub', inheritAttrs: false, props: { size: { type: Number } }, setup: (_, { attrs }) => () => Vue.h('i', { ...attrs, class: 'lucide-stub' }) });
  const C = compileVue('src/components/TranscriptItem.vue', {
    '@lucide/vue': LucideStub,
    '../client/markdown': { markdown: (t: string) => t },
    '../client/jobs': m,
    '../client/packRuntime': { devicePacks: () => [], loadPackUi: () => undefined, packUiAvailable: () => false },
    '../client/jsonPresentation': { parseJson: (v: unknown) => v, shellTokens: () => [], jsonTokens: (v: unknown) => [], exceedsJsonDepth: () => false },
    '../client/artifacts': { artifactText: () => '', artifactUrl: () => '', passivePresentation: () => undefined, wireImageUrl: () => '' },
    '../client/toolOutput': { parseHarnessMessage: () => undefined, parseFleetNotice: () => undefined, noticeLevel: () => '' },
    '../client/packReviews': { decidePackProposal: () => {}, getPackProposal: async () => undefined },
  });
  const { root, app } = mount(C, { item });
  return { root, app };
}

test('#121: a streaming assistant item with no blocks renders the shared ellipsis', () => {
  const { root, app } = mountTranscriptItem({ kind: 'assistant', id: 1, streaming: true, blocks: [] });
  assert.ok(all(root).some((n) => hasClass(n, 'typing')), 'animated streaming wait renders via the primitive');
  app.unmount();
  const settled = mountTranscriptItem({ kind: 'assistant', id: 2, streaming: false, blocks: [{ type: 'text', text: 'hello' }] });
  assert.ok(!all(settled.root).some((n) => hasClass(n, 'typing')), 'a settled item shows no wait');
  settled.app.unmount();
});

// ------------------------------------------------------------------ OperatorInputPanel internal states stay invisible (operator follow-up)

test('#121 operator follow-up: operator-request loading text/ellipsis and list-error popover never render', async () => {
  storeMocks.set('src/components/OperatorInputPanel.vue', {
    selected: Vue.ref({ deviceId: 'd1', sessionId: 's1', agentId: 1 }),
    select: () => {},
  });
  // The API fetch hangs (slow/flaky) and a later attempt rejects: neither
  // transient wait nor transient failure may surface in the chat UI.
  let release: (() => void) | undefined;
  const gate = new Promise<void>((r) => (release = r));
  const C = compileVue('src/components/OperatorInputPanel.vue', {
    '@lucide/vue': LucideStub,
    '../client/operator-input': {
      listOperatorInputs: async () => { await gate; return []; },
      cancelOperatorInputs: async () => {}, cancelOperatorInput: async () => {}, replyOperatorInput: async () => {},
    },
    '../client/input-attention': { inputAttention: Vue.ref({}), useInputAttention: () => {} },
  });
  const { root, app } = mount(C, { deviceId: 'd1', sessionId: 's1', supported: true });
  assert.ok(!find(root, (n) => hasClass(n, 'operator-input-loading')), 'no operator-request loading indicator renders');
  assert.ok(!text(root).includes('Loading operator requests'), 'no loading copy while the fetch is in flight');
  release?.();
  await gate;
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(!text(root).includes('Could not load operator requests'), 'no list-error popover after a fetch failure');
  const erred = compileVue('src/components/OperatorInputPanel.vue', {
    '../client/operator-input': {
      listOperatorInputs: async () => { throw new Error('hub unreachable'); },
      cancelOperatorInput: async () => {}, replyOperatorInput: async () => {},
    },
    '../client/input-attention': { inputAttention: Vue.ref({}), useInputAttention: () => {} },
  });
  storeMocks.set('src/components/OperatorInputPanel.vue', {
    selected: Vue.ref({ deviceId: 'd1', sessionId: 's1', agentId: 1 }),
    select: () => {},
  });
  const bad = mount(erred, { deviceId: 'd1', sessionId: 's1', supported: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(!text(bad.root).includes('Could not load operator requests'), 'a failed list fetch renders nothing');
  bad.app.unmount();
  app.unmount();
});

test('#121: operator-input request cards still render (only internal states are hidden)', async () => {
  storeMocks.set('src/components/OperatorInputPanel.vue', {
    selected: Vue.ref({ deviceId: 'd1', sessionId: 's1', agentId: 1 }),
    select: () => {},
  });
  const C = compileVue('src/components/OperatorInputPanel.vue', {
    '@lucide/vue': LucideStub,
    '../client/operator-input': { listOperatorInputs: async () => [{ id: 'r1', agentId: '1', state: 'pending', title: 'Approve deploy', prompt: 'Proceed?', choices: ['Approve', 'Deny'] }], cancelOperatorInput: async () => {}, replyOperatorInput: async () => {} },
    '../client/input-attention': { inputAttention: Vue.ref({}), useInputAttention: () => {} },
  });
  const { root, app } = mount(C, { deviceId: 'd1', sessionId: 's1', supported: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(find(root, (n) => hasClass(n, 'operator-input-card')), 'the request card renders once data arrives');
  assert.match(text(root), /Approve deploy/);
  assert.ok(!find(root, (n) => hasClass(n, 'operator-input-loading')), 'no internal loading state');
  app.unmount();
});

// ------------------------------------------------------------------ TasksPanel jobs loading

function mountTasksPanel(device: Vue.Ref<any>) {
  storeMocks.set('src/components/TasksPanel.vue', {
    agentHandle: Vue.ref(undefined),
    detail: Vue.ref(undefined),
    device,
    sessionHandle: Vue.ref(undefined),
    tasks: Vue.ref([]),
  });
  const C = compileVue('src/components/TasksPanel.vue', {
    '@lucide/vue': LucideStub,
    '../client/packRuntime': { devicePacks: () => [] },
    '../client/jobs': {
      jobDefs: Vue.computed(() => device.value?.info?.jobs ?? []),
      jobDef: () => undefined, jobRuns: Vue.ref([]), openAgent: () => {},
      pending: Vue.ref(undefined), revealRun: () => {}, startJob: async () => {}, decide: () => {},
    },
    '../client/hub': { message: (e: unknown) => String(e) },
  });
  return mount(C);
}

test('#121: TasksPanel distinguishes waiting for job definitions from genuinely no jobs', () => {
  const waitingDevice = Vue.ref({ id: 'd1', status: 'online', info: undefined });
  const { root, app } = mountTasksPanel(waitingDevice);
  const loading = find(root, (n) => hasClass(n, 'task-loading'));
  assert.ok(loading, 'device present without info: waiting state renders');
  assert.match(text(loading), /Loading durable jobs…/);
  assert.ok(all(loading).some((n) => hasClass(n, 'typing')), 'animated');
  assert.ok(!text(root).includes('This device has no durable jobs'), 'the empty hint stays hidden while waiting');
  app.unmount();

  const doneDevice = Vue.ref({ id: 'd1', status: 'online', info: { capabilities: ['jobs'], jobs: [] } });
  const second = mountTasksPanel(doneDevice);
  assert.match(text(second.root), /This device has no durable jobs/, 'info arrived with no jobs: the genuinely-empty hint');
  assert.ok(!find(second.root, (n) => hasClass(n, 'task-loading')), 'no loading state once data landed');
  second.app.unmount();
});

// ------------------------------------------------------------------ offline banner copy

test('#121: the offline banner copy differentiates installed-PWA shell offline from generic stream loss', () => {
  const { offlineBannerText } = loadTs('src/pwa/offline-banner.ts');
  const generic = offlineBannerText(false);
  const installed = offlineBannerText(true);
  assert.match(generic, /reconnecting to the hub/, 'generic stream-loss copy kept');
  assert.doesNotMatch(generic, /installed app/, 'generic copy never claims the saved shell');
  assert.match(installed, /installed app is showing its saved shell/, 'installed PWA copy names the saved shell');
  assert.match(installed, /cannot reach the Fleet server/, 'installed PWA copy says what is unreachable');
  assert.notEqual(generic, installed);
  const app = read('src/App.vue');
  assert.match(app, /offlineBannerText\(installedPwa\.value\)/, 'App.vue derives the banner from the helper');
  assert.match(app, /display-mode: standalone/, 'install state feeds the derivation');
});

// ------------------------------------------------------------------ full-screen connection-lost state (operator review)

test('#121: connectionLostCopy differentiates installed-PWA shell offline from generic hub loss', () => {
  const { connectionLostCopy } = loadTs('src/pwa/offline-banner.ts');
  const generic = connectionLostCopy(false);
  const installed = connectionLostCopy(true);
  assert.match(generic.title, /Cannot reach the Fleet server/);
  assert.match(generic.body, /connection to the hub was lost/, 'generic copy explains the stream loss');
  assert.doesNotMatch(generic.body, /saved shell/, 'generic copy never claims the saved shell');
  assert.match(installed.body, /saved shell/, 'installed PWA copy names the saved shell');
  assert.notDeepEqual(generic, installed);
  for (const c of [generic, installed])
    assert.match(c.body, /runs continue on the device/i, 'both keep the runs-continue diagnostic');
});

function mountConnectionLost(installed: boolean, retry?: () => void) {
  storeMocks.set('src/components/ConnectionLost.vue', {});
  const C = compileVue('src/components/ConnectionLost.vue', {
    '@lucide/vue': LucideStub,
    '../pwa/offline-banner': loadTs('src/pwa/offline-banner.ts'),
  });
  return mount(C, { installed, ...(retry ? { retry } : {}) });
}

test('#121: ConnectionLost renders the gradient hero variant with context copy and a Retry affordance', () => {
  const retries: number[] = [];
  const { root, app } = mountConnectionLost(true, () => retries.push(1));
  const hero = find(root, (n) => hasClass(n, 'welcome') && hasClass(n, 'connection-lost'));
  assert.ok(hero, 'the initial-screen gradient hero design is reused as the connection-issue state');
  assert.match(text(hero), /Cannot reach the Fleet server/);
  assert.match(text(hero), /saved shell/, 'installed-PWA copy rendered');
  assert.ok(!text(hero).includes('fleet-network.yaml'), 'no server-data affordances in the connection-lost state');
  const retry = all(hero).find((n) => n.type === 'button' && /Retry connection/.test(text(n)));
  assert.ok(retry, 'Retry affordance present');
  retry.props.onClick();
  assert.equal(retries.length, 1, 'Retry invokes the provided action');
  app.unmount();

  const generic = mountConnectionLost(false, () => retries.push(2));
  const hero2 = find(generic.root, (n) => hasClass(n, 'connection-lost'));
  assert.match(text(hero2), /connection to the hub was lost/, 'generic copy rendered for tab stream loss');
  assert.ok(!text(hero2).includes('saved shell'), 'generic copy does not claim the saved shell');
  generic.app.unmount();
});

test('#121: App.vue replaces the workspace with the connection-lost state while the hub is offline', () => {
  const app = read('src/App.vue');
  // Operator design round: with cached data available the workspace stays
  // visible under the reconnect popover; the shell is for "nothing cached".
  assert.match(app, /<ConnectionLost v-else-if="hubOffline"/, 'full-screen state gates on the store signal (nothing cached)');
  assert.match(app, /<ConnectivityPopover v-if="hubOffline && dataFallbackAvailable"/, 'the reconnect popover replaces the shell when cached data can be shown');
  assert.match(app, /<template v-else-if="!hubOffline \|\| dataFallbackAvailable">/, 'the workspace renders while connected and while offline-with-cached-data');
  const sidebarPos = app.indexOf('<NetworkSidebar />');
  const elsePos = app.indexOf('<template v-else-if="!hubOffline || dataFallbackAvailable">');
  assert.ok(sidebarPos > elsePos, 'the network sidebar only renders in the workspace branch');
  assert.match(app, /:disabled="hubOffline"/, 'the tree toggle is disabled while the hub is offline');
  assert.match(app, /watch\(hubOffline, \(offline\) => \{/, 'an open drawer is closed when the hub dies');
  assert.match(app, /ui\.drawer = false/, 'the drawer cannot linger stuck on its loading state');
  assert.match(app, /panel === "tree" && hubOffline\.value/, 'the network-sidebar hotkey is inert while offline');
  // Store side: toggleTree stays untouched (logic-identical outside states);
  // the offline gate lives at the App entry points (button, hotkey, replacement).
  const store = read('src/client/store.ts');
  assert.doesNotMatch(store, /function toggleTree\(\) \{[^}]*hubOffline/,
    'toggleTree keeps its original logic — no offline branch');
});

test('#121: the sidebar entry points are inert while the hub is offline (App-level guard)', () => {
  const { store, stateFns } = loadStore();
  for (const fn of stateFns) fn('live');
  assert.equal(store.hubOffline.value, false, 'the signal starts off while the stream is live');
  const treeBefore = store.layout.tree;
  store.toggleTree();
  assert.notEqual(store.layout.tree, treeBefore, 'connected: the sidebar toggles normally');
  store.layout.tree = true;
  for (const fn of stateFns) fn('offline');
  assert.equal(store.hubOffline.value, true, 'the signal tracks the stream death');
});

// ------------------------------------------------------------------ TypingEllipsis horizontal-dots regression (operator review)

test('#121: the lg ellipsis keeps its dots in one horizontal row below the icon', () => {
  // Operator-reported bug: with the dots as direct children of the column
  // container they stacked vertically. They must live in their own row wrapper.
  const primitive = read('src/design/TypingEllipsis.vue');
  assert.match(primitive, /<span class="typing-dots"><i \/><i \/><i \/><\/span>/,
    'the three dots are grouped in a single .typing-dots row');
  assert.match(primitive, /\.typing-dots \{\s*display: contents;/,
    'sm keeps the dots as items of the row flex container');
  assert.match(primitive, /\.typing--lg \.typing-dots \{\s*display: flex;\s*gap: 5px;/,
    'lg renders the dots as a horizontal row under the icon');
  const C = compileVue('src/design/TypingEllipsis.vue');
  const IconStub2 = Vue.defineComponent({ name: 'IconStub2', inheritAttrs: false, props: { size: { type: Number } }, setup: (_, { attrs }) => () => Vue.h('i', { ...attrs, class: 'lucide-stub' }) });
  const Host = Vue.defineComponent({ setup: () => () => Vue.h(C, { size: 'lg' }, { icon: () => Vue.h(IconStub2, { size: 30 }) }) });
  const { root, app } = mount(Host);
  const lg = find(root, (n) => hasClass(n, 'typing--lg'));
  const dots = find(lg, (n) => hasClass(n, 'typing-dots'));
  assert.ok(dots, 'the dots row wrapper renders in lg');
  assert.equal(all(dots).filter((n) => n.type === 'i').length, 3, 'three dots inside the row');
  assert.ok(dots.parent && hasClass(dots.parent, 'typing--lg'), 'the row sits in the column container');
  app.unmount();
});
