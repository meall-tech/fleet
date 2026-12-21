#!/usr/bin/env node
// Regression checks for the public 1.0 release-prep hygiene work (issue #136).
// Non-browser, dependency-free; run with: node scripts/check-repo-hygiene.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;

const check = (name, ok, detail = '') => {
  if (ok) console.log(`ok   ${name}`);
  else { console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`); failures += 1; }
};

const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// 1. License.
check('LICENSE exists at repo root', existsSync(join(root, 'LICENSE')));
const license = read('LICENSE');
check('LICENSE contains the PolyForm Noncommercial 1.0.0 title and URL',
  license.includes('# PolyForm Noncommercial License 1.0.0') && license.includes('https://polyformproject.org/licenses/noncommercial/1.0.0'));
check('LICENSE names the agreed licensor', license.includes('Copyright MeAll Technologies'));

// 2. README Licensing section wording.
const readme = read('README.md');
check('README has a Licensing section with the source-available wording',
  readme.includes('## Licensing') && /source-available/i.test(readme));
check('README never says "open source"', !/open.?source/i.test(readme), 'case-insensitive grep must be empty');

// 3. ISSUE work products relocated / deleted.
const rootIssueFiles = tracked.filter((f) => !f.includes('/') && /^ISSUE/i.test(f));
check('no root ISSUE* files are tracked', rootIssueFiles.length === 0, rootIssueFiles.join(', '));
check('ISSUE-123-BACKUP-LOCATION.txt content is gone',
  !tracked.some((f) => f.endsWith('ISSUE-123-BACKUP-LOCATION.txt')));
check('worklog archive with index exists', existsSync(join(root, '.agents/worklog/README.md')) &&
  read('.agents/worklog/README.md').includes('# Agent worklog'));
const worklogIndex = read('.agents/worklog/README.md');
const missingFromIndex = tracked
  .filter((f) => f.startsWith('.agents/worklog/') && f !== '.agents/worklog/README.md')
  .filter((f) => !worklogIndex.includes(f.split('/').pop()));
check('worklog index lists every archived file', missingFromIndex.length === 0, missingFromIndex.join(', '));

// 4. Stale verification docs removed.
const staleDocs = ['docs/issue-17-verification.md', 'docs/issue-29-verification.md',
  'docs/issue-30.md', 'docs/issue-33-review.md', 'docs/issue-48-checklist.md'];
check('stale docs/issue-* files are untracked',
  !staleDocs.some((d) => tracked.some((f) => f === d || f.startsWith('docs/issue-17/'))));

// 5. Built dist untracked and ignored.
check('no tracked files under root dist/', !tracked.some((f) => f.startsWith('dist/')));
const gitignore = read('.gitignore');
check('.gitignore contains /dist/, /.packwork/ and eurohpc-aifsw-15-*.md',
  gitignore.includes('/dist/') && gitignore.includes('/.packwork/') && gitignore.includes('eurohpc-aifsw-15-*.md'));

// 6. Node version consistency.
const NODE = '26.13.1';
check('.nvmrc pins the agreed Node target', read('apps/fleet-backend/.nvmrc').trim() === NODE);
for (const f of ['README.md', 'docs/install-and-upgrade.md', 'apps/fleet-sdk/README.md', 'apps/fleet-backend/package.json']) {
  check(`${f} states the pinned Node target`, read(f).includes(NODE));
}
check('backend engines floor stays >=22.19.0', /">=22\.19\.0"/.test(read('apps/fleet-backend/package.json')));

// 7. No machine-local paths in tracked files.
const localPathNeedle = ['/home/', 'jpt'].join('');
const localPathFiles = tracked.filter((f) => {
  if (f.startsWith('vendor/')) return false; // vendored upstream docs may quote paths
  try { return read(f).includes(localPathNeedle); } catch { return false; }
});
check(`no ${localPathNeedle} path remains in tracked files`, localPathFiles.length === 0, localPathFiles.join(', '));

// 8. Community files and CI workflow.
for (const f of ['CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', '.github/workflows/ci.yml']) {
  check(`${f} exists`, existsSync(join(root, f)));
}
check('CHANGELOG has a 1.0.0 entry', read('CHANGELOG.md').includes('## [1.0.0]'));
const ci = read('.github/workflows/ci.yml');
check('CI workflow pins the Node target and runs the component checks',
  ci.includes(`node-version: ${NODE}`) && ci.includes('npm --prefix apps/fleet-backend test') &&
  ci.includes('npm --prefix apps/fleet-sdk test') && ci.includes('npm --prefix apps/fleet-tui test') &&
  ci.includes('npm --prefix apps/fleet-web run build'));
check('SECURITY.md uses the agreed contact', read('SECURITY.md').includes('mail@meall.tech'));

// 9. Issue #138: untracked web frontend dist.
const feDist = 'apps/fleet-web/apps/fleet-web-fe/dist';
check('no tracked files under apps/fleet-web/apps/fleet-web-fe/dist/',
  !tracked.some((f) => f.startsWith(`${feDist}/`)));
check('.gitignore covers the web frontend dist', gitignore.includes(`${feDist}/`));

// 10. Issue #138: README overhaul.
check('README has a table of contents', readme.includes('## Contents'));
check('README pins exact Node version', readme.includes('Node.js 26.13.1 LTS'));
check('README documents install all', readme.includes('`./fleet install all`') || readme.includes('./fleet install all'));
check('README has a command reference', readme.includes('## Command reference'));
check('README has a configuration reference', readme.includes('## Configuration reference'));
check('README has four topology diagrams',
  (readme.match(/```mermaid/g) || []).length >= 5, 'needs the overview diagram plus four topologies');
check('README has a pack-system section', readme.includes('## Packs'));
check('README layout includes .agents/, .fleet/, packs/, docs/, scripts/',
  readme.includes('.agents/') && readme.includes('.fleet/') && readme.includes('packs/') &&
  readme.includes('docs/') && readme.includes('scripts/'));

// 11. Issue #138: macOS install support. The launcher is a thin shim; the
// checkout behavior now lives in scripts/fleet.mjs, so the behavioral markers
// are checked there (the shim only defaults env and execs node).
const launcherSrc = read('fleet') + '\n' + read(join('scripts', 'fleet.mjs'));
check('launcher accepts install all', launcherSrc.includes("a === 'all'"));
check('launcher installs the hub via launchd on macOS',
  launcherSrc.includes("'launchctl'") && launcherSrc.includes("'bootstrap'") && launcherSrc.includes('LAUNCHD_PLIST'));
check('launcher keeps systemd behavior on Linux',
  launcherSrc.includes("'daemon-reload'") && launcherSrc.includes('meall-fleet-ui.service'));
check('hub LaunchAgent template exists', existsSync(join(root, 'apps/fleet-web/deploy/fleet-ui.plist')));
check('install-and-upgrade documents macOS without sudo',
  read('docs/install-and-upgrade.md').includes('macOS'));

// 12. Issue #138: .agents/ guides.
check('.agents/README.md exists', existsSync(join(root, '.agents/README.md')));
check('.agents/install-configure-debug.md exists', existsSync(join(root, '.agents/install-configure-debug.md')));
check('docs reference the agent runbook', read('docs/development.md').includes('.agents/install-configure-debug.md'));

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall repo-hygiene checks passed');
