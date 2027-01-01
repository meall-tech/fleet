import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { distributionInput, stageDistributionSources } from './stage-distribution-sources.mjs';

test('distribution source allowlist excludes secrets, checkout metadata and unrelated apps', () => {
  for (const path of ['packs/private.json', 'packs/watcher/.env', '.env', '.git/config', 'apps/fleet-backend/node_modules/key', 'apps/fleet-web/.env', 'vendor/tuxee/.env']) assert.equal(distributionInput(path), false, path);
  for (const path of ['packs/bundle.json', '.dockerignore', 'apps/fleet-backend/src/main.ts', 'apps/fleet-sdk/package-lock.json', 'vendor/tuxee/internal/keeper/native/main.c', 'vendor/tuxee/web/package.json']) assert.equal(distributionInput(path), true, path);
});
test('only tracked regular allowlisted sources are staged, never untracked credentials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fleet-stage-test-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    await mkdir(join(root, 'apps/fleet-backend/src'), { recursive: true });
    await writeFile(join(root, 'apps/fleet-backend/src/main.ts'), 'export {};');
    await writeFile(join(root, 'apps/fleet-backend/src/private.ts'), 'untracked credential');
    await writeFile(join(root, '.env'), 'SECRET=private');
    execFileSync('git', ['add', '.env', 'apps/fleet-backend/src/main.ts'], { cwd: root });
    const destination = join(root, 'output');
    assert.equal(await stageDistributionSources(root, destination), 1);
    assert.equal(await readFile(join(destination, 'apps/fleet-backend/src/main.ts'), 'utf8'), 'export {};');
    await assert.rejects(readFile(join(destination, '.env')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(destination, 'apps/fleet-backend/src/private.ts')), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
