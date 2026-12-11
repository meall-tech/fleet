# Issue 40 requirements and verification

- [x] Header connection indicator removed; existing branch implementation preserved.
- [x] Sidebar footer retains live/reconnecting labels and colored cue.
- [x] Actual Chromium checks pass at 1440, 390 and 320px: both states, bottom-left alignment and no tree overlap.
- [x] Latest main merged; generated-asset conflicts resolved using main's baseline before rebuilding.
- [ ] Full integration suite green (blocked by unrelated operator-input and provisioning failures).

Main fetched: `1d6ca129ab6a0e0d9eef6152e7fe9737e5102433`; ancestor check exit 0.
Owning web and backend dependencies installed with npm ci using private temporary cache.
Web build passes. Default suite: 48 pass, one opt-in Docker test. Lint exits zero (existing warnings, including generated bundles).
Focused browser: `node tests/connection-browser.mjs` passes desktop and narrow/mobile widths.
Full network browser reaches session creation then times out waiting for `.operator-input-card` at network-ui.mjs:255. Its mocked pending-input fixture is not rendered; this is outside the connection footer.
Docker daemon available. Explicit `FLEET_TEST_DOCKER=1 npm test`: 48 pass; provisioning integration fails at hub.test.ts:639 because provisioning returns state failed after saving definition (rather than complete). No secrets or resource details included here.

Completion is not claimed while these integration failures remain. Investigate provisioning runtime/build environment and the operator-input fixture before certifying the full suite.
