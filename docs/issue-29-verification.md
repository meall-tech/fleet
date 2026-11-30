# Operator input cards (#29)

## Requirements checklist

- [x] Native compact cards share composer responsive gutters; long prompts and actions wrap.
- [x] Up to three non-secret choices are direct buttons with exact values, no default; longer lists retain a required selector. Cancel is a separate operation.
- [x] Icon-and-label send/cancel controls, keyboard focus, disabled fieldsets and per-card pending status.
- [x] Initial loading only; background polls neither reannounce loading nor replace keyed controls. Slow polls do not abort one another.
- [x] Per-card operation guards, completed-request suppression, isolated ordinary drafts, retryable failures and generation-based session isolation.
- [x] Password inputs stay local and clear on submission; secret failures use generic text to avoid reflecting values from server errors.
- [x] Pack guidance explains Fleet-owned presentation and shared responsive gutters.
- [x] Browser regression and full build/typechecks, unit/integration tests and Docker verification.

## Verification

Run from the web workspace: `npm run build`, `npm test`, `npm run lint`,
`node tests/operator-input-ui.mjs`, and `FLEET_TEST_DOCKER=1 npm test`.

Chromium verified 390px and 1440px layouts with multiple cards, long prompts and
long choice labels. Exact card/composer bounding boxes remained unchanged over
several polls with alternating 150/700ms response latency; ordinary drafts and
focused input survived. No horizontal document overflow. Tests cover direct
choice duplicate suppression, long-list retry, secret input semantics/submission,
cancellation, session switching, initial/error/recovery states and keyboard
activation/focus outline. Screenshots are produced under the ignored test-results
directory and contain only synthetic non-secret prompts.

All 32 tests passed with Docker enabled, including real provisioning lifecycle.
Build includes frontend and hub typechecks. Lint passed with zero errors;
959 warnings originate from the generated minified bundle.

Limits: browser verification uses the real component with intercepted synthetic
API responses, not a live pack. No manual screen-reader or physical-device test
was performed. The earlier version's suspected loading-span flashing cause was
not separately reproduced; the regression verifies stable resulting geometry
and absence of background loading announcements instead. No deployment or pack
installation was performed.

## Final continuation verification

Completed the previously timed-out full application-shell suite without a timeout:
`CHROMIUM_PATH=/usr/bin/chromium FLEET_TEST_DOCKER=1 node tests/network-ui.mjs`
reported `ALL NETWORK UI CHECKS PASSED`, including native operator-card
mobile/desktop stability, responsive bounds, Docker provisioning and no browser
runtime errors. Operator-input API responses in browser checks are synthetic;
this is not live-pack or manual screen-reader evidence.

Re-ran all remaining checks successfully: `npm run build` (including typechecks),
`FLEET_TEST_DOCKER=1 npm test` (32 passed, zero skipped),
`node tests/operator-input-ui.mjs`, and `npm run lint` (0 errors, 960 warnings).
See `apps/fleet-web/tests/operator-input-verification.md` for application-shell
and original-component negative-control evidence, which supersedes the earlier
component-only limitation above. No deployment, pack installation or PR created.
