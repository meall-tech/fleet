import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const root = new URL("../apps/fleet-web-fe/", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");
test("all nine added palettes retain canonical icon geometry and distinct gradients", () => {
 const canonical = read("public/icons/fleet-network-green.svg");
 const geometry = (s: string) => [...s.matchAll(/\b(?:d|cx|cy|r|viewBox)="[^"]*"/g)].map(m=>m[0]);
 for (const theme of ["blue","cyan","teal","rose","pink","red","orange","indigo","slate"]) {
  const icon = read(`public/icons/fleet-network-${theme}.svg`);
  assert.deepEqual(geometry(icon), geometry(canonical));
  const stops = [...icon.matchAll(/stop-color="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(stops.length,2); assert.notEqual(stops[0],stops[1]);
  assert.ok(icon.includes("#060706"));
  assert.ok(read("src/design/tokens.css").includes(`data-theme="${theme}"`));
  assert.ok(read("src/design/theme.ts").includes(theme));
 }
});
test("draft precedence and interrupt protections remain wired to one action", () => {
 const s=read("src/components/Composer.vue");
 assert.ok(s.includes("action.kind === 'abort' ? interrupt() : send()"));
 assert.ok(s.includes("const action = computed(() => composerAction("));
 assert.ok(s.includes("dpi.pending-send"));
 assert.ok(s.includes("draft.value"), "the composer writes its conversation-scoped draft");
});
test("state modes retain accessible navigation and distinct renderers", () => {
 const s=read("src/components/panels/StatePanel.vue");
 for (const mode of ["Raw JSON", "Visualizer", "Editor"]) assert.ok(s.includes(`stateMode === '${mode}'`));
 for (const marker of ["@keydown=\"navigateTabs\"", "<JsonView", "<HighlightedEditor", "<StateEditor", "state-workspace"]) assert.ok(s.includes(marker));
});
test("settings tiles preserve every management form in single-column detail", () => {
 const s=read("src/components/HubOperations.vue");
 for (const key of ["attach", "saved", "docker", "provision", "desktop"]) assert.ok(s.includes(`managementSection === '${key}'`));
 assert.match(s, /\.management-content\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
 assert.ok(s.includes("← All device actions"));
 assert.ok(s.includes("management-action-grid"));
});

test("composer readiness dereferences the production computed store ref", () => {
 const source = read("src/components/Composer.vue");
 assert.match(source, /ready:\s*agentState\.value\.ready/);
 assert.doesNotMatch(source, /ready:\s*agentState\.ready/);
});
