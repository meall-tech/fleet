// Regression test for issue #142: the @earendil-works/* family (pi-durable,
// pi-ai, pi-schema, chord, pi-tui) releases in lockstep, so every tracked
// package.json must pin the whole family to exactly one agreed version, and
// every affected package-lock.json must resolve all family entries to it.
//
// EXPECTED_PINS remains a hook for deliberate standalone exclusions; no tracked
// package currently deviates from the family version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
// semver is a dependency of apps/fleet-backend; resolve it from there because
// the repo root has no package.json of its own.
const { validRange, satisfies } = createRequire(new URL('../apps/fleet-backend/package.json', import.meta.url))('semver');

// The currently agreed family version (issue #142: 1.9.0 -> 1.9.1).
const FAMILY_VERSION = '1.12.0';
const FAMILY_PACKAGES = ['chord', 'pi-ai', 'pi-durable', 'pi-schema', 'pi-tui'];
const FAMILY_SCOPE = '@earendil-works';

// Every tracked @earendil-works family pin must match FAMILY_VERSION.
const EXPECTED_PINS = {};

function trackedPackageJsonPaths() {
  const out = execFileSync('git', ['ls-files', '--', 'package.json', 'apps/*/package.json', 'apps/*/*/package.json', 'packs/*/package.json'], { encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

function trackedPackJsonPaths() {
  const out = execFileSync('git', ['ls-files', '--', 'packs/*/fleet-pack.json'], { encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

function familyPins(manifest) {
  const pins = {};
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const [name, version] of Object.entries(manifest[section] ?? {})) {
      if (name.startsWith(`${FAMILY_SCOPE}/`) && FAMILY_PACKAGES.includes(name.slice(FAMILY_SCOPE.length + 1))) {
        pins[name] = version;
      }
    }
  }
  return pins;
}

test('every tracked package.json pins the @earendil-works family consistently', () => {
  const observed = new Map(); // file -> version of the first family pin found
  for (const file of trackedPackageJsonPaths()) {
    const pins = familyPins(JSON.parse(readFileSync(file, 'utf8')));
    const versions = new Set(Object.values(pins));
    assert.ok(versions.size <= 1, `${file} pins the family at mixed versions: ${[...versions]}`);
    if (versions.size === 1) {
      const version = [...versions][0];
      const expected = EXPECTED_PINS[file] ?? FAMILY_VERSION;
      assert.equal(version, expected, `${file} should pin the family at ${expected}`);
      observed.set(file, version);
    } else if (EXPECTED_PINS[file]) {
      assert.fail(`${file} is expected to reference the family but has no family pins`);
    }
  }
  // The main family consumers must actually be covered by this check.
  for (const consumer of ['apps/fleet-backend/package.json', 'apps/fleet-sdk/package.json', 'apps/fleet-tui/package.json', 'packs/browser/package.json', 'packs/watcher/package.json']) {
    assert.ok(observed.get(consumer) === FAMILY_VERSION, `${consumer} must be covered and pinned at ${FAMILY_VERSION}`);
  }
});

test('affected package-lock.json files resolve every family entry to the agreed version', () => {
  for (const dir of ['apps/fleet-backend', 'apps/fleet-sdk', 'apps/fleet-tui', 'packs/browser', 'packs/watcher']) {
    const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
    const entries = [];
    for (const [key, entry] of Object.entries(lock.packages ?? {})) {
      const name = key.replace(/^node_modules\//, '').split('/node_modules/').pop();
      if (name?.startsWith(`${FAMILY_SCOPE}/`) && FAMILY_PACKAGES.includes(name.slice(FAMILY_SCOPE.length + 1))) {
        entries.push([key, entry.version]);
      }
    }
    assert.ok(entries.length > 0, `${dir}/package-lock.json should contain family entries`);
    const expected = FAMILY_VERSION;
    for (const [key, version] of entries) {
      assert.equal(version, expected, `${dir}/package-lock.json: ${key} should resolve to ${expected}`);
    }
  }
});



// #196: shipped pack manifests must declare a compatibility.piDurable range
// that accepts the currently pinned family version, so the backend's runtime
// pin check accepts the shipped core pack bundle out of the box.
test('shipped pack manifests accept the pinned family version', () => {
  for (const file of trackedPackJsonPaths()) {
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    const range = manifest.compatibility?.piDurable;
    if (range === undefined) continue;
    assert.ok(validRange(range), `${file}: compatibility.piDurable "${range}" is not a valid semver range`);
    assert.ok(
      satisfies(FAMILY_VERSION, range),
      `${file}: compatibility.piDurable "${range}" must accept the pinned family version ${FAMILY_VERSION}`,
    );
  }
});
