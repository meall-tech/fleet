// #154 regression tests: the Extend panel presents the shipped core pack bundle's
// inactive default state (browser-free source review; no visual claims).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse, compileScript } from "@vue/compiler-sfc";
import ts from "typescript";

const source = readFileSync(new URL("../apps/fleet-web-fe/src/components/ExtensionsPanel.vue", import.meta.url), "utf8");
const { descriptor } = parse(source);
const compiled = compileScript(descriptor, { id: "test", inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } });
ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });

test("ExtensionsPanel compiles and renders the bundled-inactive affordance for archive bundle packs", () => {
  assert.ok(source.includes("pack.bundled && !pack.builtIn"), "bundled badge/hint must exclude compiled built-ins");
  assert.ok(source.includes("Included with Fleet and installed inactive by default"), "inactive-default hint");
});

test("the panel explains the default bundle and keeps enablement as the operator's choice", () => {
  assert.ok(source.includes("installed inactive on every new core"), "bundle explainer paragraph");
  assert.ok(source.includes("GitHub issues, Kanban, Browser and Proactive Ops"), "bundle roster naming");
  assert.ok(source.includes("Enabling any of them stays a deliberate choice"), "activation trust boundary wording");
});
