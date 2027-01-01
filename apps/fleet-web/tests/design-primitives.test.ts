// #67 regression tests: design-system primitives (motion, elevation, focus
// ring, density) and the replaced network-of-agents app mark. Non-browser
// source assertions, following the tests/theme-system.test.ts pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fe = new URL('../apps/fleet-web-fe/', import.meta.url);
const fePath = fileURLToPath(fe);
const read = (f: string) => readFileSync(join(fePath, f), 'utf8');

const tokens = read('src/design/tokens.css');
const style = read('src/style.css');
const network = read('src/network.css');
const jobs = read('src/jobs.css');
const extensions = read('src/extensions.css');
const icon = read('public/icons/fleet-network.svg');
const indexHtml = read('index.html');

// Stylesheets scanned for hardcoded motion/shadow values that must be
// token-mapped (colors are covered by theme-system.test.ts).
const stylesheets: Array<[string, string]> = [
  ['src/style.css', style],
  ['src/network.css', network],
  ['src/jobs.css', jobs],
  ['src/extensions.css', extensions],
  ['src/mobile.css', read('src/mobile.css')],
  ['src/components/OperatorInputPanel.vue', read('src/components/OperatorInputPanel.vue')],
  ['src/components/NetworkSidebar.vue', read('src/components/NetworkSidebar.vue')],
  ['src/components/HubOperations.vue', read('src/components/HubOperations.vue')],
  ['src/components/DeviceOverview.vue', read('src/components/DeviceOverview.vue')],
  ...readdirSync(join(fePath, 'src/components')).filter((f) => f.endsWith('.vue'))
    .map((f) => ['src/components/' + f, read('src/components/' + f)]),
  ['src/App.vue', read('src/App.vue')],
];

test('token layer defines motion, elevation, focus-ring and density primitives', () => {
  for (const token of [
    '--duration-fast', '--duration-base', '--duration-slow',
    '--ease-standard', '--ease-emphasized',
    '--shadow-1', '--shadow-2', '--shadow-3',
    '--ring-width', '--ring-color', '--focus-ring',
    '--control-height', '--control-height-sm', '--control-height-lg',
  ]) {
    assert.match(tokens, new RegExp('\\' + token + ':'), `${token} defined in tokens.css`);
  }
});

test('style.css consumes the motion, elevation and focus-ring primitives', () => {
  assert.match(style, /outline: var\(--focus-ring\)/, 'shared focus ring primitive is the focus source');
  assert.match(style, /outline-offset: var\(--ring-offset\)/);
  assert.match(style, /var\(--duration-fast\)/, 'hover/press feedback uses motion tokens');
  assert.match(style, /var\(--ease-standard\)/);
  assert.match(style, /box-shadow: var\(--shadow-2\)/, 'elevation scale consumed');
  assert.match(style, /box-shadow: var\(--shadow-raised\)/, 'composer uses the raised elevation token');
  assert.match(style, /box-shadow: var\(--ring-soft\)/, 'input focus halo comes from the ring token');
  assert.match(network, /\.theme-menu \{[^}]*box-shadow: var\(--shadow-overlay\)/s, 'theme menu uses the overlay elevation token');
  assert.match(network, /\.creation-menu \{[^}]*box-shadow: var\(--shadow-overlay\)/s, 'creation menu uses the overlay elevation token');
  assert.match(style, /box-shadow: var\(--shadow-modal\)/, 'modal dialogs use the modal elevation token');
  assert.match(style, /\.ownership-link:focus-visible \{ outline: var\(--focus-ring\)/, 'ownership link uses the shared focus ring');
});

test('hardcoded durations and shadows are eliminated from stylesheets', () => {
  const offenders: string[] = [];
  for (const [f, src] of stylesheets) {
    for (const line of src.split('\n')) {
      if (/transition:/.test(line) && /\d+(\.\d+)?m?s/.test(line) && !/var\(--/.test(line))
        offenders.push(`${f}: ${line.trim()}`);
      if (/animation:/.test(line) && !/none/.test(line) && !/var\(--/.test(line))
        offenders.push(`${f}: ${line.trim()}`);
      // Every literal box-shadow must come from the elevation/ring token
      // scale. Allowed exceptions: `none` and ring-style shadows (inset or
      // solid --background counter-rings with no blur alpha geometry).
      if (/box-shadow:/.test(line) && !/box-shadow:\s*(var\(--|none)/.test(line) && !/box-shadow:\s*(inset\s+)?0\s+0\s+0\s+\d+px\s+var\(--/.test(line))
        offenders.push(`${f}: ${line.trim()}`);
    }
  }
  assert.deepEqual(offenders, [], `hardcoded motion/shadow values: ${offenders.join(' | ')}`);
});

test('loop animations and stagger delays are token-mapped too', () => {
  assert.match(style, /animation: pulse var\(--duration-pulse\) infinite/);
  // Issue #121: the typing ellipsis CSS moved into design/TypingEllipsis.vue;
  // the same token-mapping assertions apply to the shared primitive.
  const typingPrimitive = readFileSync(new URL('src/design/TypingEllipsis.vue', fe), 'utf8');
  assert.match(typingPrimitive, /animation: pulse var\(--duration-pulse-fast\) infinite/);
  assert.match(typingPrimitive, /animation-delay: var\(--duration-stagger\)/);
  assert.match(typingPrimitive, /animation-delay: var\(--duration-stagger-2\)/);
  assert.match(network, /animation: dpi-spin var\(--duration-spin\) var\(--ease-loop\) infinite/);
  assert.match(jobs, /animation: pulse var\(--duration-pulse-fast\) infinite/);
});

test('every focusable control class is covered by a visible focus treatment', () => {
  // Global treatment covers buttons, summaries, links, tree rows, tabs,
  // options, menu items, dialog controls and labels; fields keep their
  // border+halo focus via the ring tokens.
  const focusSources = [style, network, jobs, extensions, read('src/components/OperatorInputPanel.vue')];
  for (const selector of [
    'button:focus-visible', 'summary:focus-visible', 'a:focus-visible',
    '[role="treeitem"]:focus-visible', '[role="tab"]:focus-visible',
    '[role="option"]:focus-visible', '[role="menuitem"]:focus-visible',
  ]) {
    assert.ok(focusSources.some((s) => s.includes(selector)), `${selector} has a visible-focus rule`);
  }
  assert.match(network, /\.tree-row \.acts \.fleet-btn:focus-visible \{\s*outline:\s*var\(--focus-ring\);\s*outline-offset:\s*-2px;/, 'tree action focus ring stays inset');
  // No focus rule hardcodes its own outline color/width anymore.
  for (const [f, src] of stylesheets) {
    for (const line of src.split('\n')) {
      if (/focus-visible/.test(line) && /outline:\s*(?!var\()\S/.test(line) && !/outline:\s*none/.test(line))
        assert.fail(`${f} hardcodes focus outline: ${line.trim()}`);
    }
  }
});

test('hover/press feedback is sourced from shared primitives', () => {
  assert.match(style, /button:not\(:disabled\):active/, 'press state defined once globally');
  assert.match(network, /\.tree-row:hover \{\s*\n\s*background: var\(--hover\)/, 'tree rows share the hover token');
  assert.match(style, /\.tool-call summary:hover/, 'tool-call chrome has hover feedback');
  assert.match(jobs, /\.job-phase > summary:hover/, 'job phase disclosures have hover feedback');
  assert.match(style, /\.inspector-tabs button:not\(\.active\):hover/, 'inactive tabs lift on hover');
});

test('tool-call and phase disclosure chevrons rotate on open', () => {
  assert.match(style, /\.tool-call\[open\] summary:after/);
  assert.match(style, /transform: rotate\(180deg\)/);
  assert.match(style, /transition: transform var\(--duration-fast\) var\(--ease-standard\)/);
});

test('the replaced app mark is a swarm constellation, not the old radial spokes', () => {
  // Old mark: exactly 5 satellite nodes fed by a single hub. New mark: 3
  // interconnected agents (mesh edges among agents, not just spokes).
  const circles = [...icon.matchAll(/<circle /g)].length;
  assert.equal(circles, 5, 'one core (outer + center dot) plus three agents');
  const agents = [...icon.matchAll(/r="6" /g)].length;
  assert.equal(agents, 3, 'three ring-styled agent nodes');
  const paths = [...icon.matchAll(/<path d="M/g)].length;
  assert.ok(paths >= 5, 'agent-to-agent mesh edges exist alongside core links');
  assert.doesNotMatch(icon, /d="M32 32 L/, 'old hub-and-spoke composition is gone');
  assert.ok(icon.includes('fleet-node'), 'gradient stays on the token-compatible Fleet green');
  assert.match(icon, /aria-label="Fleet swarm of agents"/);
  for (const consumer of [indexHtml, read('src/App.vue'), read('src/components/AgentView.vue')]) {
    assert.ok(consumer.includes('/icons/fleet-network.svg') || consumer.includes('appIconUrl'),
      'mark referenced consistently (static green default or reactive resolution)');
  }
  assert.match(icon, /stop-color="#00e591"/, 'Fleet green preserved');
  assert.doesNotMatch(icon, /stop-color="#(?!00e591|00b56b")[0-9a-fA-F]{3,8}"/, 'palette stays on the approved gradient greens');
});

test('#70: per-theme icon variants exist and components resolve them reactively', () => {
  for (const theme of ['green', 'amber', 'violet']) {
    const variant = read(`public/icons/fleet-network-${theme}.svg`);
    assert.match(variant, /<circle/, 'nodes motif per theme');
    assert.match(variant, /fleet-node/, 'theme-local gradient id');
  }
  assert.match(read('public/icons/fleet-network-amber.svg'), /stop-color="#fbbf24"/);
  assert.match(read('public/icons/fleet-network-violet.svg'), /stop-color="#a78bfa"/);
  const appIcon = read('src/design/appIcon.ts');
  assert.match(appIcon, /APP_ICON_FILES/, 'per-theme file map');
  assert.match(appIcon, /applyAppIcon/, 'runtime favicon/theme-color swap');
  const app = read('src/App.vue');
  assert.match(app, /appIconUrl/, 'brandmark/welcome resolve reactively');
  const agentView = read('src/components/AgentView.vue');
  assert.match(agentView, /appIconUrl/, 'agent orb resolves reactively');
  assert.match(read('src/main.ts'), /initAppIcon/, 'runtime icon swap installed at boot');
});
