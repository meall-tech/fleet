// Issue #158 regression tests: packs/github-issues is the bundled copy of the
// github-issues pack and must be the current v1.8.0 source (with the
// github-release job). Since the pack sources moved from .fleet/github-issues
// into packs/ on main, packs/github-issues is the canonical copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const bundled = join(repoRoot, "packs/github-issues");

function listPackFiles(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "dist" && entry.name !== "node_modules") walk(path); continue; }
      files.push(relative(dir, path));
    }
  };
  walk(dir);
  return files.sort();
}

test("bundled pack declares the fleet-project-github-issues id at a semantic version", () => {
  const manifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  assert.equal(manifest.id, "fleet-project-github-issues");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
});

test("bundled pack declares github-issue-create, github-issue-implement and github-release jobs/access entries", () => {
  const bundledManifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  const jobs = (manifest) => manifest.components.jobs.map((job) => job.id).sort();
  assert.deepEqual(jobs(bundledManifest), [
    "github-comment", "github-detail", "github-issue-create", "github-issue-create-implement",
    "github-issue-implement", "github-refresh", "github-release",
  ]);
  const jobIds = new Set(jobs(bundledManifest));
  for (const entry of bundledManifest.access) {
    assert.ok(entry.description, "access entry has a description");
  }
  assert.equal(bundledManifest.access.length > 0, true);
  assert.equal(jobIds.has("github-release"), true);
});

test("bundled pack ships the github-release job sources", () => {
  for (const file of ["backend/release.mjs", "backend/release.test.mjs"]) {
    assert.equal(statSync(join(bundled, file)).isFile(), true, `missing: ${file}`);
  }
});

test("the superseded .fleet/github-issues staging copy is gone", () => {
  assert.equal(existsSync(join(repoRoot, ".fleet/github-issues")), false);
});

test("no stale pack version string remains under packs/", () => {
  for (const file of listPackFiles(join(repoRoot, "packs"))) {
    const path = join(repoRoot, "packs", file);
    if (!/\.(json|mjs|js|ts|md|css|txt)$/.test(file)) continue;
    const text = readFileSync(path, "utf8");
    assert.ok(!/"version":\s*"1\.4\.22"/.test(text), `stale v1.4.22 manifest version in packs/${file}`);
  }
});

test("the panel ui component, uiEntry and browser module agree", () => {
  const manifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  assert.equal(manifest.runtime.uiEntry, "ui/index.js");
  assert.equal(existsSync(join(bundled, manifest.runtime.uiEntry)), true, "uiEntry file must exist");
  assert.equal(manifest.components.ui.length, 1);
  const ui = manifest.components.ui[0];
  assert.equal(ui.id, "github-overview");
  assert.equal(ui.element, "fleet-github-overview");
  assert.equal(ui.icon, "git-branch");
  const browser = readFileSync(join(bundled, manifest.runtime.uiEntry), "utf8");
  assert.ok(browser.includes(`export const panels`), "browser module exports panels");
  assert.ok(browser.includes('"github-overview": "fleet-github-overview"'), "panels maps the manifest id to the element");
  assert.ok(browser.includes("customElements.define(\"fleet-github-overview\""), "registers the custom element");
  assert.ok(!/require\(|from\s+"node:|child_process|\bgh\b api/.test(browser), "browser module imports no Node modules or gh");
});

test("new panel job entries match their runtime contracts", () => {
  const manifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  const jobs = Object.fromEntries(manifest.components.jobs.map((job) => [job.id, job]));
  const expect = {
    "github-refresh": ["prepare", "collect", "publish"],
    "github-detail": ["resolve", "fetch", "publish"],
    "github-comment": ["verify", "post", "confirm"],
    "github-issue-create-implement": ["overlap", "investigate", "publish", "chain"],
  };
  for (const [id, phases] of Object.entries(expect)) {
    assert.equal(jobs[id].version, 1, `${id} version 1`);
    assert.deepEqual(jobs[id].phases.map((p) => p.id), phases, `${id} phases`);
    assert.equal(jobs[id].approval, false);
    for (const input of jobs[id].inputs) assert.ok(input.name && input.description, `${id} inputs described`);
  }
  // The comment job is an honest external write: it is not labeled safe/idempotent.
  assert.equal(jobs["github-comment"].inputs.some((i) => i.name === "idempotencyKey"), true);
  // The chain exposes implementer instructions for the auto-started run.
  assert.equal(jobs["github-issue-create-implement"].inputs.some((i) => i.name === "instructions"), true);
});

test("panel access entries disclose the new reads and comment writes", () => {
  const manifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  const network = manifest.access.filter((entry) => entry.kind === "network").map((entry) => entry.description);
  assert.ok(network.some((text) => /panel overview and detail documents/.test(text)), "overview/detail read disclosure");
  assert.ok(network.some((text) => /panel comments/.test(text)), "panel comment write disclosure");
});

test("backend registers the panel documents with stable kinds and honest exposure", () => {
  const source = readFileSync(join(bundled, "backend/index.ts"), "utf8");
  for (const kind of ["fleet-project-github-issues.github-overview", "fleet-project-github-issues.github-detail", "fleet-project-github-issues.chain"]) {
    assert.ok(new RegExp(`kind: '${kind}', version: 1, scope: 'session'`).test(source), `doc ${kind} registered at version 1, session scope`);
  }
  assert.ok(/initial: \(\) => \(\{ready: false\}\)/.test(source), "panel docs start in an honest empty state");
  assert.ok(/expose: 'agent'/.test(source) && /expose: 'none'/.test(source), "overview/detail exposed to agents; internal chain doc not exposed");
  const jobIds = ["github-refresh", "github-detail", "github-comment", "github-issue-create-implement"];
  for (const id of jobIds) {
    assert.ok(new RegExp(`id === '${id}'`).test(source) || new RegExp(`'${id}'`).test(source), `runtime handles ${id}`);
  }
});
