// Issue #158 regression tests: the bundled packs/github-issues copy must match
// the canonical .fleet/github-issues pack at v1.7.0 (with the github-release job).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const canonical = join(repoRoot, ".fleet/github-issues");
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

test("bundled pack declares the same id and v1.7.0 as the canonical copy", () => {
  for (const dir of [canonical, bundled]) {
    const manifest = JSON.parse(readFileSync(join(dir, "fleet-pack.json"), "utf8"));
    assert.equal(manifest.id, "fleet-project-github-issues");
    assert.equal(manifest.version, "1.7.0");
  }
});

test("bundled pack declares github-issue-create, github-issue-implement and github-release jobs/access entries", () => {
  const canonicalManifest = JSON.parse(readFileSync(join(canonical, "fleet-pack.json"), "utf8"));
  const bundledManifest = JSON.parse(readFileSync(join(bundled, "fleet-pack.json"), "utf8"));
  const jobs = (manifest) => manifest.components.jobs.map((job) => job.id).sort();
  assert.deepEqual(jobs(bundledManifest), ["github-issue-create", "github-issue-implement", "github-release"]);
  assert.deepEqual(jobs(bundledManifest), jobs(canonicalManifest));
  assert.deepEqual(bundledManifest.access, canonicalManifest.access);
});

test("bundled pack directory matches the canonical copy in file set and content", () => {
  // backend/manifest.test.mjs is this regression test; it lives only in the bundled copy.
  const canonicalFiles = listPackFiles(canonical).filter((file) => file !== "backend/manifest.test.mjs");
  assert.deepEqual(listPackFiles(bundled).filter((file) => file !== "backend/manifest.test.mjs"), canonicalFiles);
  for (const file of canonicalFiles) {
    assert.equal(
      readFileSync(join(bundled, file)).toString("base64"),
      readFileSync(join(canonical, file)).toString("base64"),
      `bundled and canonical copies differ: ${file}`,
    );
  }
});

test("bundled pack ships the github-release job sources", () => {
  for (const file of ["backend/release.mjs", "backend/release.test.mjs"]) {
    assert.equal(statSync(join(bundled, file)).isFile(), true, `missing: ${file}`);
  }
});

test("no stale pack version string remains under packs/", () => {
  for (const file of listPackFiles(join(repoRoot, "packs"))) {
    const path = join(repoRoot, "packs", file);
    if (!/\.(json|mjs|js|ts|md|css|txt)$/.test(file)) continue;
    const text = readFileSync(path, "utf8");
    assert.ok(!/"version":\s*"1\.4\.22"/.test(text), `stale v1.4.22 manifest version in packs/${file}`);
  }
});
