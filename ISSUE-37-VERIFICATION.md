# Issue 37 verification

Preserved existing header dropdown implementation; synchronized main into fleet/issue-37 without conflicts. Fetched main: 31c7234d5e7ebcb696178e592cd5c2d2046412c9. `git merge-base --is-ancestor origin/main HEAD` exited 0.

Changed App.vue and network.css: named compact trigger, existing creation handlers and disabled conditions, Escape focus restoration, outside-pointer dismissal, native Tab navigation with a labeled action group rather than incomplete ARIA menu semantics, viewport-bounded mobile dropdown. Other creation entry points unchanged.

Added tests/header-creation.test.ts at batch end: two focused source-contract regressions. These are not browser interaction or visual tests.

Environment: Node v24.22.3, npm 11.19.1, Linux. Commands run under the required shared exclusive resource lock:
- `cd apps/fleet-web && npm ci && npm run build`: passed; zero audit vulnerabilities; frontend and hub typechecks and Vite production build succeeded.
- `cd apps/fleet-web && npx tsx --test tests/header-creation.test.ts`: 2 passed, 0 failed.

SHA256 source fingerprints:
- App.vue: 114f30152683b7a040354d711bcecff74b2b49dc1eff52c1fb7e255cda0f090c
- network.css: aa81c1b1f11f20c7e5981b9bddf5d9d4a93a4cafd078667622cedddafe05af26

Generated build output was restored to its pre-verification tracked contents; no generated assets included. Desktop/mobile browser execution remains required from the dedicated verification worker; no claim of end-to-end readiness is made.

## Continuation
Re-fetched main (same SHA); merge reported already up to date; ancestry exit 0.
Reinstalled lockfile dependencies under shared flock with `cd apps/fleet-web && npm ci`: exit 0, 0 vulnerabilities.
Updated existing real-device browser suites to open the disclosure before New Session (old exact-name selectors no longer matched explanatory button text). Added desktop/320/375px rendered bounds, keyboard activation/Tab/Escape focus restoration and outside dismissal coverage to device-ui.mjs. Its existing session creation and agent creation checks remain intact. Dedicated verification must execute these real-device suites; no suite was rerun here. Production source and lockfile fingerprints remain unchanged, so prior source-contract evidence remains valid. Browser test changes invalidate previous browser-suite evidence only.

## Coverage completion continuation
Main fetched again: 31c7234d5e7ebcb696178e592cd5c2d2046412c9; merge already up to date; ancestry exit 0. Locked npm ci passed (149 audited, zero vulnerabilities).
At batch end, updated rendered regressions: device-ui now creates through header New Agent, holds its POST deterministically to assert loading-disabled/New Session-enabled state, then verifies selected tree key changes after completion. network-ui checks no-session and real offline disabled states, retaining New Session availability. Existing desktop/320/375px bounds and keyboard tests preserved. Other production entry points unchanged.
Locked `node --check apps/fleet-web/tests/device-ui.mjs && node --check apps/fleet-web/tests/network-ui.mjs`: exit 0. `git diff --check`: exit 0. No suites executed; dedicated execution worker must run both browser suites. No passing rendered evidence claimed.
New SHA256 fingerprints (invalidate browser evidence only):
- device-ui.mjs: f5541b322b1ae0ca39fed9afc66578e3723e30a2a71a88791968b5823e21773c
- network-ui.mjs: 1090261221795e057b1a694e2f9ea79ba8fe452941dbac7987d34f1bd56bdb9b
Production source, source-contract tests and lockfile unchanged; prior source-only evidence retained. No generated artifacts created.

## Operator-card fixture correction and generated cleanup
Fetched/merged origin/main: 31c7234d5e7ebcb696178e592cd5c2d2046412c9 (already up to date); ancestry exit 0. No merge conflicts.
Diagnosed network-ui:258-259 timeout: OperatorInputPanel filters requests using strict equality against String(selected.agentId); early shell fixtures incorrectly supplied numeric agentId, unlike the later private-input fixtures and SDK contract. Corrected both to string IDs; retained every card visibility, geometry, focus and draft assertion (no skips). Production code unchanged.
Locked `cd apps/fleet-web && npm ci`: exit 0, 149 audited, zero vulnerabilities.
Locked `node --check apps/fleet-web/tests/network-ui.mjs`: exit 0. `git diff --check`: exit 0.
network-ui SHA256 now f25e943b41d6685a1f1b26327c6c9de50864b20341abc9de4477909d076bbd9c; invalidates network browser evidence only. Prior source-contract and build evidence retained. Dedicated verification must execute network-ui and device-ui; no suite executed in this continuation as instructed. Rendered readiness remains unconfirmed, not a passing claim.
Preserved verification-generated dist in /tmp/issue-37-generated-preservation/dist-before-cleanup.tgz before returning tracked generated files to HEAD contents and removing only archived untracked generated assets. No source work discarded.

## Stale served bundle correction
Latest fetch/merge: 31c7234d5e7ebcb696178e592cd5c2d2046412c9; already up to date; ancestry exit 0. No conflicts or source changes discarded.
Root cause of missing disclosure in last browser run: hub serves tracked frontend dist, which cleanup restored to older contents. Direct network-ui invocation previously did not build current sources. Added mandatory synchronous current-source build and proactive fixture pack preparation before starting any children/browser; failures abort setup. Added test:network-ui entry point. No assertions removed or skipped. Run this entire command under shared flock (including nested builds). No background preparation escapes lock.
Locked `cd apps/fleet-web && npm ci && node --check tests/network-ui.mjs`: exit 0; 149 audited, zero vulnerabilities. `git diff --check`: exit 0. No suites executed per dedicated verification ownership. Network fingerprint now 693e3c66c741e68a15f5ef19d8cc86827f321326cf86cbe03f7aa0ee096ed9c0; invalidates network execution only. Production source, lockfile, device tests and source-contract evidence unchanged.
Dedicated verification: run locked `cd apps/fleet-web && npm run test:network-ui`; run device-ui against a hub serving freshly built sources for desktop/mobile creation, selection, loading and bounds. Preserve generated output before cleanup; do not treat restored dist as current-source verification. Rendered pass remains pending, not claimed. No generated output created by this continuation.

## Polling route teardown correction
Fetched origin/main 31c7234d5e7ebcb696178e592cd5c2d2046412c9; merge already up to date; ancestry exit 0. Preserved generated dist in /tmp/issue-37-generated-preservation/dist-latest.tgz and restored only those generated files; source work preserved.
Fixed asynchronous fixture lifecycle: plain unroute removes interception while delayed polling callbacks are still sleeping, causing their later fulfill to hit an already handled route. All three sequential operator-input fixture phases now use unrouteAll({behavior:'wait'}) to drain pending callbacks before teardown. These are the only page routes in this suite; no unrelated interception is removed. Assertions and fixtures remain intact; no tests skipped or weakened.
Locked npm ci: passed, 149 audited, zero vulnerabilities. Locked node --check apps/fleet-web/tests/network-ui.mjs: exit 0. git diff --check: exit 0. No suites executed per dedicated verification ownership.
New network-ui SHA256 fa87d6f1742c9f5e55582643c77e14a57a1e38e63cbfd021c680417a77fe723e invalidates prior network browser execution only. Production source, source-contract tests, lockfile and device suite unchanged; prior source-only evidence remains valid. Prior build passed according to supplied verification evidence. Dedicated execution must run locked npm run test:network-ui and device-ui with current built sources; desktop/mobile interaction readiness is still pending their results, not claimed complete.

## State-mode regression repair
Synchronized origin/main 31c7234d5e7ebcb696178e592cd5c2d2046412c9 (already up to date); merge-base ancestry exit 0. No conflicts. Archived verification-generated dist at /tmp/issue-37-generated-preservation/dist-continuation.tgz and restored only generated files to tracked contents; removed archived untracked generated assets.
Diagnosed latest network failure against Inspector.vue: state modes are Raw JSON, Visualizer, Editor (not Edit), and Save JSON is rendered in Editor mode only. Updated all three stale mode selectors and explicitly switched to Editor after JSON editing before saving. No assertions removed or skipped; JSON save, controls and revision-conflict coverage preserved.
Locked `cd apps/fleet-web && npm ci && node --check tests/network-ui.mjs`: exit 0, zero vulnerabilities. `git diff --check`: exit 0. No suites run, per dedicated verification ownership.
Network SHA256 1f8e08109c2f1e4e6743122fa5eabd6a89dbcad7cbb3e7b06fe200995a2683af invalidates network browser evidence only. Production source, source-contract tests, device suite and lockfile unchanged; retain prior source-only evidence. Dedicated verifier must run locked npm run test:network-ui and device-ui against fresh sources; required desktop/mobile interactions remain unconfirmed until execution, not claimed passing.

## Final continuation / dedicated execution handoff
Fetched origin/main again: 31c7234d5e7ebcb696178e592cd5c2d2046412c9. Merge already up to date; ancestry exit 0. No unresolved merge. Preserved interrupted verifier's generated dist in /tmp/issue-37-generated-preservation/dist-final-continuation.tgz before restoring tracked generated contents and removing only the two archived generated assets. No implementation discarded.
Locked `cd apps/fleet-web && npm ci && node --check tests/network-ui.mjs && node --check tests/device-ui.mjs`: exit 0; 149 audited, zero vulnerabilities. No suites rerun: dedicated verification owns execution. No new failing assertion was reported in the interrupted run; do not treat interruption as an implementation failure or a passing suite.
All production and regression fingerprints remain unchanged from State-mode regression repair. Prior source-contract passing evidence remains valid. Network partial execution through usage remains partial only. Required next execution: locked `cd apps/fleet-web && npm run test:network-ui`, then locked device-ui against a running real device/hub serving freshly built sources (FLEET_URL/FLEET_DEVICE). Device suite covers desktop/320/375px bounds, keyboard/Escape/outside dismissal and held agent POST loading/selection; network suite covers no-session/offline availability and header session flow. No assertions skipped or weakened. Rendered readiness remains pending dedicated execution; no external blocker known.

## Whole-suite header selector audit
Synchronized main before edits: fetched 31c7234d5e7ebcb696178e592cd5c2d2046412c9; merge already up to date; `git merge-base --is-ancestor origin/main HEAD` exited 0. Clean initial worktree; no in-progress merge.
Audited both complete browser scripts for creation selectors, fixture IDs, editor modes, route teardown and source preparation. Found two obsolete direct header clicks in network-ui's later agent/sibling flows. Replaced both with a shared disclosure/action helper that also waits for distinct selected agent identity and menu dismissal after each creation; this prevents the sibling loop racing unfinished creation. No assertions removed or skipped. Device suite already uses disclosure actions and covers keyboard, mobile, loading and selection; network suite retains no-session/offline checks. String input fixture IDs, Editor selectors and awaited route teardown remain intact. Network startup builds current sources before spawning fixtures.
Environment: Linux, Node v24.22.3, npm 11.19.1. Under shared exclusive resource lock:
- `cd apps/fleet-web && npm ci && node --check tests/network-ui.mjs && node --check tests/device-ui.mjs && npx tsx --test tests/header-creation.test.ts`: exit 0; 149 packages audited, zero vulnerabilities; 2 tests passed.
- After final regression helper edit: `node --check apps/fleet-web/tests/network-ui.mjs && node --check apps/fleet-web/tests/device-ui.mjs`: exit 0.
- `git diff --check`: exit 0.
Final network-ui SHA256: 4816d2f5b91a6101af2c1cacfd67c643ae43420962ff6a8ef669ce1243a90994. Device and production sources unchanged; previous source/build evidence retained. No generated output produced.
Dedicated rendered execution remains outstanding (not passing): no durable verification run is registered in this conversation, and no FLEET_URL/FLEET_DEVICE environment or responding default hub was available for device execution. Required verifier commands remain locked `cd apps/fleet-web && npm run test:network-ui` and locked `FLEET_URL=<fresh-source-hub> FLEET_DEVICE=<real-device-id> node tests/device-ui.mjs`. No readiness claim until both succeed. No other worktree touched.

## Archive selector audit continuation
Fetched/merged origin/main 31c7234d5e7ebcb696178e592cd5c2d2046412c9; already up to date; ancestry exit 0. Existing generated dist changes remain preserved, untouched and uncommitted.
Audited archive controls and recursive fixture restoration alongside both creation suites. Replaced aggregate-text/first-match archive row lookup with label-scoped lookup and explicit uniqueness assertion; avoids silently targeting a different row whose summary includes Child 0. All archive/unarchive/input-owner assertions retained. Fixture parser restoration remains before archive phase; other archive selectors use stable selected keys. No production changes.
Locked npm ci and both browser-script syntax checks passed (zero vulnerabilities). git diff --check passed. Prior production/source-contract/build evidence retained. New network script invalidates partial network execution; dedicated verifier must execute network and device desktop/mobile suites. No rendered pass claimed; selector repair still requires execution confirmation. Generated verifier output preserved in place.
c3702674fd2868e81721cf643fab3a45262c0da8bc5976b04895388b73bb9b6e  apps/fleet-web/tests/network-ui.mjs

## Mobile header row correction
Fetched/merged origin/main 31c7234d5e7ebcb696178e592cd5c2d2046412c9 before edits; already up to date; ancestry exit 0. Generated dist changes preserved untouched.
Audited both browser scripts' later responsive flows and CSS cascade. Desktop style gives chat-header-actions width:100% below 740px and wraps header; mobile height:auto exposes that second row (reported 55px). Mobile override now retains a single row, shrinkable lineage and intrinsic-width actions without fixed-height clipping. Existing <50px assertion and all subsequent overflow/panel/composer assertions remain unchanged. Added source regression for row rules at end of implementation batch.
Locked npm ci, both browser syntax checks and header-creation source tests: passed (3 tests, zero vulnerabilities). git diff --check passed. No full suites executed, per dedicated verifier ownership. mobile.css and header-creation.test.ts changed: prior rendered/build evidence is invalid for new mobile layout; unchanged network/device scripts retain coverage but not passing execution. Dedicated verifier must run network and device desktop/mobile suites against freshly built sources. Prior network execution passed archive flow then failed header height; device execution remains outstanding. No rendered pass claimed.
7775c60bdca2a64ba15ea2c98f08d2020df263c528ae099797332ecf005bc3fc  apps/fleet-web/apps/fleet-web-fe/src/mobile.css
627eb648a54f9e7a86b4333a8696155f043e1c6b37b5bac602d49a057020b526  apps/fleet-web/tests/header-creation.test.ts

## Fork provenance height continuation
Fetched/merged origin/main 31c7234d5e7ebcb696178e592cd5c2d2046412c9 before edits; already up to date; ancestry exit 0. Generated dist remains preserved untouched.
Audited actual AgentView markup and responsive cascade: archive/rename/browse controls are inside lineage-toolbar, NOT chat-header-actions. The preceding compact-control override missed them; fork provenance adds another line. Compact lineage toolbar controls to 24px and explicitly bound provenance line-height to 12px, retaining text and automatic header height (no clipping). Existing browser height/overflow assertions unchanged. Added focused source regression after implementation.
Locked npm ci, syntax checks for both complete browser scripts, and header-creation tests passed: 4 tests, zero failures, zero vulnerabilities. Full suites deliberately not run: dedicated verifier owns execution. Prior network failure remains evidence, not a pass. Mobile CSS/source-test changes invalidate layout/build evidence; unchanged header implementation evidence retained. Network and device desktop/mobile fresh-source execution remains required. Generated artifacts untouched/uncommitted; no other worktree touched.
e74c8995507feb841f45dee712f59a294622b343033d755d31fa247fa4810295  apps/fleet-web/apps/fleet-web-fe/src/mobile.css
df6f50f9ab5ae42b1eefacef567fe64034a8921d555089b9c78bc02bbbc4f743  apps/fleet-web/tests/header-creation.test.ts

## Final isolated disposable verification
Synchronized main 31c7234d5e7ebcb696178e592cd5c2d2046412c9; merge already up to date; ancestry exit 0. Inspected both preserved detached predecessors and primary fixture changes; left them untouched. Incorporated only disposable browser fixture lifecycle/helper tests and faux-provider compatibility repairs; no pack edits copied.

Changed files this batch: tests/network-ui.mjs, tests/device-ui.mjs, tests/disposable-processes.mjs, tests/disposable-processes.test.mjs, and this report. Existing App.vue/network.css/mobile.css implementation retained: compact named disclosure, explained actions, original handlers/availability, keyboard/outside dismissal and bounded mobile layout. Other creation entry points unchanged.

All install/build/browser/test commands executed under the required exclusive resource lock. Environment Linux, Node v24.22.3, npm 11.19.1, Chromium executable supplied explicitly. Private worktree dependencies installed with `cd apps/fleet-backend && npm ci` and `cd apps/fleet-web && npm ci`: passed, zero vulnerabilities. Browser startup runs current-source web build/typechecks and proactive pack build: passed.
- `cd apps/fleet-web && CHROMIUM_PATH=/usr/bin/chromium node tests/network-ui.mjs`: ALL NETWORK UI CHECKS PASSED.
- `cd apps/fleet-web && FLEET_DEVICE_FIXTURE=1 CHROMIUM_PATH=/usr/bin/chromium node tests/network-ui.mjs`: ALL DEVICE UI CHECKS PASSED on disposable box-a. No live operator hub/devices/credentials used. Desktop/320/375px bounds, keyboard/focus/Escape/outside click, held creation/loading and selected identity checks retained.
- `cd apps/fleet-web && npx tsx --test tests/header-creation.test.ts`: 4 passed.
- `cd apps/fleet-web && node --test tests/disposable-processes.test.mjs`: 2 passed.
- `git diff --check`: passed.

Initial execution exposed two stale assertions: completed foreground work removes Abort (Composer uses v-if busy), so assert absence rather than disabled missing button; mobile hides connection indicator, so outside-click regression now clicks actual body outside dropdown. Neither change skips coverage. Retained strict <50px mobile header assertion and unique archive-row matching. Device fixture uses faux Echo and !pwd rather than requesting nondeterministic real-model output. Both complete suites subsequently passed. Docker provisioning remains opt-in and was not executed.

Current SHA256 fingerprints:
114f30152683b7a040354d711bcecff74b2b49dc1eff52c1fb7e255cda0f090c  apps/fleet-web/apps/fleet-web-fe/src/App.vue
aa81c1b1f11f20c7e5981b9bddf5d9d4a93a4cafd078667622cedddafe05af26  apps/fleet-web/apps/fleet-web-fe/src/network.css
e74c8995507feb841f45dee712f59a294622b343033d755d31fa247fa4810295  apps/fleet-web/apps/fleet-web-fe/src/mobile.css
171c4423fa4823f595aff6e12c102168b8270d14616c80b3ebd7feb23e738397  apps/fleet-web/tests/network-ui.mjs
63556b39eb1397a6cb6245e5eade8d9333458205ef6e46562ddc360c69398188  apps/fleet-web/tests/device-ui.mjs
4db090eee616274c9ae1e4daa321407f6e00cb7191824b7fefeedfe11e6a448f  apps/fleet-web/tests/disposable-processes.mjs
df6f50f9ab5ae42b1eefacef567fe64034a8921d555089b9c78bc02bbbc4f743  apps/fleet-web/tests/header-creation.test.ts

## Final archive hover repair
Final-gate failure reproduced evidence showed the archive action hidden after row-center hover. Changed only the hover target to the stable Child 0 name; retained unique row matching, normal actionable click, modal, archive/unarchive and all subsequent assertions. No force clicks, skips or weakened assertions. Both complete browser suites now passed against current-source builds under the required exclusive flock:
- `cd apps/fleet-web && CHROMIUM_PATH=/usr/bin/chromium node tests/network-ui.mjs` exit 0; /tmp/issue37-repair-network.log ends ALL NETWORK UI CHECKS PASSED.
- `cd apps/fleet-web && FLEET_DEVICE_FIXTURE=1 CHROMIUM_PATH=/usr/bin/chromium node tests/network-ui.mjs` exit 0; /tmp/issue37-repair-device.log ends ALL DEVICE UI CHECKS PASSED on box-a.
- `npx tsx --test tests/header-creation.test.ts` 4 passed; `node --test tests/disposable-processes.test.mjs` 2 passed; zero skips. No full unit suite run.
Network script SHA256: 4be4592b7c5ed41efb3efd7663db08124c75f291c11058ec697ab34640447f99. Other source fingerprints unchanged from preceding batch. Both scripts rebuild/typecheck current sources before browser execution. No live operator hub used.
Fetched origin/main; fast-forward merge already up to date; ancestry passed. Inspected both detached predecessors: their source/generated changes remain untouched. Archived current generated outputs at /tmp/issue37-35057-evidence/generated-dist-repair.tgz before restoring only this worktree's generated dist. No unrelated primary pack edits included. No merge or deployment performed.
