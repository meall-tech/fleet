// Build-time allowlist: never copy a developer's untracked files, credentials,
// dependencies or Git metadata into a release executable.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, rm, lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export function distributionInput(path) {
  return path === '.dockerignore' || path === 'packs/bundle.json' ||
    /^apps\/fleet-(backend|sdk)\/(package(?:-lock)?\.json|src\/|scripts\/|deploy\/|docker\/|prompts\/|Dockerfile\.tuxee$)/.test(path) ||
    /^vendor\/tuxee\/(LICENSE$|assets\/|go\.(mod|sum)$|package(?:-lock)?\.json$|web\/|internal\/|cmd\/|third_party\/|docker\/|THIRD_PARTY_NOTICES\.md$)/.test(path);
}

export async function stageDistributionSources(root, destination) {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  await rm(destination, { recursive: true, force: true });
  let count = 0;
  for (const path of tracked.filter(distributionInput)) {
    if (path.split('/').some(part => part === 'node_modules' || part === '.git' || part === '.env')) throw Error(`Private distribution input: ${path}`);
    const source = join(root, path);
    if (!(await lstat(source)).isFile()) throw Error(`Distribution inputs must be regular files: ${path}`);
    const target = join(destination, path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
    count++;
  }
  return count;
}
