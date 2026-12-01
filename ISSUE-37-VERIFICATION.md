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
