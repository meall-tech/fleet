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
