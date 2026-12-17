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

test("bundled pack declares the fleet-project-github-issues id at v1.8.0", () => {
  const manifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  assert.equal(manifest.id, "fleet-project-github-issues");
  assert.equal(manifest.version, "1.8.0");
});

test("bundled pack declares github-issue-create, github-issue-implement and github-release jobs/access entries", () => {
  const bundledManifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  const jobs = (manifest) => manifest.components.jobs.map((job) => job.id).sort();
  assert.deepEqual(jobs(bundledManifest), ["github-issue-create", "github-issue-implement", "github-release"]);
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
