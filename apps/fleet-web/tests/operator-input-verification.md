# Issue 29 follow-up verification

Chromium original-component reproduction (original source from parent of 0e3ee56,
current shared stylesheet): sampled composer geometry every 50ms over 4.5s,
with alternating 150/700ms list latency. Composer Y alternated 1063/1094px as
the `.sr-only` refresh span appeared/disappeared. This confirms a visible
31px polling shift in this fixture, not a claim about every production page.
Restored current component immediately afterward.

Current browser regression checks transmitted Approve, Decline, four and ordinary
text values, duplicate cancellation suppression, cancellation failure and retry,
in addition to existing desktop/mobile and security-boundary regressions.
Synthetic password values are not recorded in request evidence.

Checks: build passed; FLEET_TEST_DOCKER=1 npm test passed 32/32, zero skipped;
Chromium regression passed; lint zero errors, 960 warnings.
Keyboard focus and live-region semantics are automated checks. No manual assistive
technology/screen-reader session was available; do not treat these as such.

## Actual application shell follow-up

`CHROMIUM_PATH=/usr/bin/chromium FLEET_TEST_DOCKER=1 node tests/network-ui.mjs`
passed, including real hub/backends, native AgentView/composer, and Docker browser
provisioning. Only the operator-input endpoint is intercepted for deterministic
long prompts, long labels and multiple cards. At 390px and 1440px, 90 samples
100ms apart per width found identical card/composer geometry across alternating
150/700ms poll latency, aligned edges, no document overflow, and intact focused
ordinary draft. Screenshots: test-results/operator-input/shell-{390,1440}.png.

Negative control: temporarily built the original component from 1775e12 in the
same application shell. The alignment assertion failed (card x=20,width=350;
composer x=12,width=366). With only that assertion temporarily removed to reach
poll sampling, the unchanged geometry assertion failed: composer Y moved from
1083 to 1114 (+31px) during refresh. Both temporary changes were restored;
no negative-control test weakening is committed. This reproduces the reported
polling shift in the actual shell with deterministic endpoint latency, not a
claim of a live production capture. Current production build passed again.

Repeated checks: npm run build; FLEET_TEST_DOCKER=1 npm test (32 passed, no
skips); node tests/operator-input-ui.mjs; npm run lint (0 errors, 960 warnings).
No manual screen-reader testing was performed; accessible semantics remain
covered by automated browser assertions. No deployment or pack installation.
