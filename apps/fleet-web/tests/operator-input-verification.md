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
