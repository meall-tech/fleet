import { readdir, readFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
// Install only inside this worktree. Never link/copy another checkout's node_modules.
export async function discoverPackages(root) {
  const packages = [];
  async function walk(dir) {
    const entries = await readdir(dir, {withFileTypes:true});
    if (entries.some(e => e.name === 'package.json' && e.isFile())) {
      const manifest = JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
      const locks = entries.filter(e => ['package-lock.json','pnpm-lock.yaml','yarn.lock','bun.lock','bun.lockb'].includes(e.name)).map(e=>e.name);
      if (locks.length) {
        if (locks.length !== 1) throw Error(`Ambiguous lockfiles at ${dir}; select the repository's documented package manager.`);
        packages.push({cwd:dir, lock:locks[0], manager:manifest.packageManager});
        if (manifest.workspaces || entries.some(e=>e.name==='pnpm-workspace.yaml')) return;
      } else if (manifest.workspaces) throw Error(`Workspace ${dir} has no lockfile; provide a reproducible documented install.`);
    }
    for (const e of entries) if(e.isDirectory() && !['node_modules','.git','.fleet-worktrees','dist','vendor'].includes(e.name)) await walk(join(dir,e.name));
  }
  await walk(root);
  return packages;
}
export async function setupDependencies(root, signal, run = exec) {
  try {
    const packages = await discoverPackages(root);
    for (const p of packages) {
      if (p.lock !== 'package-lock.json' || (p.manager && !p.manager.startsWith('npm@'))) throw Error(`Unsupported automatic install at ${p.cwd} (${p.lock}); run the documented frozen install with the declared manager in this worktree, then resume explicitly.`);
      // Reject links before npm ci can mutate dependencies outside this worktree.
      try { if ((await lstat(join(p.cwd,'node_modules'))).isSymbolicLink()) throw Error(`Shared node_modules link at ${p.cwd}; remove it and install private dependencies.`); } catch(e) { if(e.code !== 'ENOENT') throw e; }
      await installPackage(root, p.cwd, signal, run);
      await smokeImport(root, p.cwd, signal, run);
    }
    return packages.length;
  } catch(e) { throw Error(`Dependency setup failed; verification cannot complete. ${e.message}\n${e.stderr || ''}\nResolve the install/registry/runtime problem in the isolated worktree and resume explicitly. No checks were skipped.`); }
}

export function dependencyCache(root) { return join(tmpdir(), 'fleet-issue-npm-' + createHash('sha256').update(root).digest('hex')); }

// Post-install smoke import: a missing transitive module must fail here in Prepare
// with a precise package/cwd error, never at the first worker test run.
export const SMOKE_IMPORT_TIMEOUT = 120000;
export function smokeDeps(manifest) {
  return [...new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})])]
    // Type-only packages have no runtime entry and would fail a valid install.
    .filter(name => !name.startsWith('@types/'));
}
export function smokeScript(deps, cwd) {
  return [
    `const deps = ${JSON.stringify(deps)};`,
    `const base = ${JSON.stringify(cwd)};`,
    `for (const d of deps) {`,
    `  let ok = false;`,
    `  try { await import(d); ok = true; } catch {}`,
    `  if (!ok) try { const { createRequire } = await import('node:module'); createRequire(base + '/package.json')(d); ok = true; } catch {}`,
    `  if (!ok) { process.stderr.write('SMOKE_IMPORT_FAILED ' + d + '\\n'); process.exit(1); }`,
    `}`,
  ].join('\n');
}
export async function smokeImport(root, cwd, signal, run = exec) {
  const manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  const deps = smokeDeps(manifest);
  try {
    await run('node', ['--input-type=module', '-e', smokeScript(deps, cwd)], { cwd, signal, timeout: SMOKE_IMPORT_TIMEOUT, maxBuffer: 1024 * 1024 });
  } catch (e) {
    const missing = /SMOKE_IMPORT_FAILED\s+(\S+)/.exec(e.stderr || e.message || '')?.[1];
    throw Error(`Smoke import failed for package ${cwd}: module "${missing ?? 'unknown'}" could not be imported after install (missing or broken dependency). ${e.message}`);
  }
}

export async function installPackage(root, cwd, signal, run = exec) {
  const args = ['ci','--cache',dependencyCache(root),'--prefer-offline','--no-audit','--no-fund','--maxsockets=4','--fetch-timeout=60000','--fetch-retries=1'];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { await run('npm', args, {cwd,signal,timeout:600000,maxBuffer:4*1024*1024}); return; }
    catch (e) {
      const detail = `${e.message}\n${e.stderr || ''}`;
      if (signal?.aborted || attempt === 2 || !/ETIMEDOUT|ECONNRESET|EAI_AGAIN|ETXTBSY/.test(detail))
        throw Error(`npm ci failed at ${cwd} (attempt ${attempt}/2). ${detail}`);
    }
  }
}
