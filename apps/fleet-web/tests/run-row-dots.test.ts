// Run-row phase dots: issue #60 made dots state-dependent (hidden when the run row was
// expanded or hovered). These tests pin that the production component renders identical
// phase-dot markup in collapsed and expanded states, without executing a browser:
// source review of the scoped stylesheet plus a server-side render of the real SFC.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createServer, type ViteDevServer } from "vite";

// Non-browser harness for client modules that touch browser globals only at load time.
const element = () => ({
  setAttribute() {}, getAttribute() { return null; }, appendChild() {}, removeChild() {},
  insertBefore() {}, style: {}, children: [] as unknown[], firstChild: null, nextSibling: null,
  parentNode: null, tagName: "div", remove() {}, addEventListener() {},
});
(globalThis as Record<string, unknown>).window = {
  matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
};
(globalThis as Record<string, unknown>).document = {
  addEventListener() {}, removeEventListener() {}, hidden: true, querySelector: () => null,
  querySelectorAll: () => [], documentElement: element(), createElement: element,
  createElementNS: () => element(), createTextNode: () => ({}), body: element(), head: element(),
  activeElement: null,
};

const componentRoot = join(import.meta.dirname ?? ".", "../apps/fleet-web-fe");

const run = {
  id: 7, status: "running", startedAt: 1, title: "My run",
  phases: [
    { id: "p1", label: "Plan", status: "done" },
    { id: "p2", label: "Build", status: "running" },
    { id: "p3", label: "Report", status: "failed" },
  ],
};
const baseProps = {
  target: { deviceId: "d1", sessionId: "s1", agentId: 1, name: "main" },
  depth: 2, item: run, workers: true, online: true, focused: false, rowKey: "a1/job/7",
};

async function renderRow(open: boolean, item = run) {
  const root = componentRoot;
  const server: ViteDevServer = await createServer({
    configFile: join(root, "vite.config.ts"), root, logLevel: "error",
    server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true },
  });
  try {
    const mod = (await server.ssrLoadModule("/src/components/SidebarJobs.vue")) as { default: unknown };
    const { h, createSSRApp } = await import("vue");
    const { renderToString } = await import("vue/server-renderer");
    return await renderToString(createSSRApp({ render: () => h(mod.default, { ...baseProps, open, item }) }));
  } finally {
    await server.close();
  }
}

const dots = (html: string) => [...html.matchAll(/<i[^>]*role="img"[^>]*>/g)].map((m) => m[0]);

test("run rows keep identical phase dots collapsed and expanded (no runopen/hover CSS hiding)", async () => {
  const collapsed = dots(await renderRow(false));
  const expanded = dots(await renderRow(true));
  assert.equal(collapsed.length, 3, "every phase renders one labelled dot");
  assert.equal(expanded.length, collapsed.length, "expanding a run row never removes phase dots");
  assert.deepEqual(expanded, collapsed, "dot classes, titles and aria-labels are state-independent");
  for (const dot of collapsed) {
    assert.match(dot, /title="[^"]+"/);
    assert.match(dot, /aria-label="[^"]+"/);
  }
  assert.match(collapsed[1]!, /aria-label="Build: running"/, "dot labels carry phase status");
});

test("the scoped stylesheet keeps phase dots right-aligned, single-line and hover-hidden (source review)", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(join(componentRoot, "src/components/SidebarJobs.vue"), "utf8");
  const style = source.slice(source.indexOf("<style"));
  const baseRule = style.match(/\.phase-dots\s*\{[^}]*\}/);
  assert.ok(baseRule, "a base .phase-dots rule exists");
  assert.match(baseRule![0], /display:\s*flex/, "phase dots render by default in every row state");
  assert.match(baseRule![0], /margin-left:\s*auto/, "phase dots align to the row's far edge");
  assert.match(baseRule![0], /flex-wrap:\s*nowrap/, "status stays on a single line, never wrapping");
  assert.match(baseRule![0], /overflow:\s*hidden/, "narrow rows clip (hide) dots instead of wrapping them");
  const hoverRule = [...style.matchAll(/[^{}]*\.phase-dots[^{}]*\{[^}]*display:\s*none[^}]*\}/g)].map(m => m[0]);
  assert.ok(hoverRule.length, "a state rule hides dots when action icons show");
  for (const r of hoverRule) assert.match(r, /:hover|:focus-within|\.focus/, "dots hide only on hover/focus, never in the resting state");
  const actsRule = style.match(/\.tree-row\.job \.acts\s*\{[^}]*\}/);
  assert.ok(actsRule && /position:\s*absolute/.test(actsRule[0]) && /right:\s*6px/.test(actsRule[0]) && /top:\s*50%/.test(actsRule[0]), "actions are always absolute and centered: no flow space at rest, no height change on hover");
  const actsHover = style.match(/\.tree-row\.job:is\(:hover,:focus-within,\.focus\)\.acts\s*\{[^}]*\}/) || style.match(/\.tree-row\.job:is\(:hover,:focus-within,\.focus\) \.acts\s*\{[^}]*\}/);
  assert.ok(!actsHover, "no static/flow hover rule for job actions: absolute in both states prevents layout shift");
  assert.doesNotMatch(source, /runopen/, "the state-dependent runopen presentation class is gone");
});

test("agent/subagent running dots hide on hover only while action icons show (source review)", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(join(componentRoot, "src/network.css"), "utf8");
  // The shared tree-row rule must hide .dot.work only on hover/focus, together with the
  // background count that already yields to the hover action icons.
  const rule = [...css.matchAll(/[^{}]*\.tree-row[^{}]*\.dot\.work[^{}]*\{[^}]*display:\s*none[^}]*\}/g)].map((m) => m[0]);
  assert.ok(rule.length, "a hover rule hides the running dot when action icons appear");
  for (const r of rule) assert.match(r, /:hover|\.focus/, "the running dot hides only on hover/focus, never in the resting state");
  // The base .dot rule (the resting-state presentation) must not itself set display:none.
  assert.doesNotMatch(css.match(/\.dot\s*\{[^}]*\}/)![0], /display:\s*none/, "running dots render by default");
});

test('ordered phase labels coexist with Stop only for active runs', async () => {
  for(const [status, phases, labels, stop] of [
    ['running',run.phases,['Plan: completed','Build: running','Report: failed'],true],
    ['waiting',[],[],true], ['failed',run.phases,['Plan: completed','Build: running','Report: failed'],false], ['done',[],[],false],
  ] as const) for(const open of [false,true]) {
    const html = await renderRow(open,{...run,status,phases:[...phases],title:'Long job title '.repeat(12)});
    assert.deepEqual(dots(html).map(tag=>tag.match(/aria-label="([^"]+)"/)?.[1]),labels);
    assert.equal(html.includes('aria-label="Stop Long job title'),stop);
  }
});
