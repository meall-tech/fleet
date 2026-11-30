# Issue 48 implementation checklist

- [x] Built-in start_agent schema and explicit-authorization instructions
- [x] Transactional ownerless peer receipt with incompatible replay rejection
- [x] Stable initial submission, truthful status, restart/failure recovery
- [x] Safe parent model/workspace/thinking defaults and validated overrides
- [x] Persistent tool allowlist/read-only non-escalation and managed derivation
- [x] Normal visibility and independent stop/archive lifecycle
- [x] Replay, permissions, lifecycle, continuity and orchestration tests
- [ ] Real-model browser-close test (external runtime prerequisite; see below)
- [x] Backend, SDK, web checks and isolated Docker runtime
- [x] Focused commits pushed to origin fleet/issue-48 (no PR)

## Verification record

Backend full suite: 106 passed, 3 skipped; TypeScript check passed. Managed pack regression suite and check passed after adding managed-peer rejection coverage. Earlier SDK suite: 49 passed; web suite: 31 passed, 1 skipped. Isolated Docker (`--network none`) start_agent receipt/restart test passed.

Additional store coverage executes the actual model-facing tool, verifies parent archive independence, and injects initial submission failure before restart/retry to prove receipt recovery and truthful failure reporting.

Browser-close remains blocked: `node apps/fleet-web/tests/browser-close.mjs` fails fetching the configured default hub at localhost:4781 with ECONNREFUSED. The script requires a hub, paired device, real-model credentials and Chrome channel. No operator services were started or altered and credentials were not copied into the disposable image. A provisioned disposable real-model hub/device environment is needed to complete this check; passing unit or Docker tests is not a browser-test substitute.

## Completion pass

Fixed an uncovered valid-model override bug: the string tool parameter is now validated as a model ID using the caller's effective provider, matching start_session. Added tests for inherited model/cwd/thinking, explicit valid model/cwd, invalid workspace atomicity, active-peer independence from launcher cancellation, and read-only tool exclusion and denial after restart/catalog reconciliation.

Checks: backend TypeScript passed; backend full suite 107 passed, 3 existing skips; SDK TypeScript passed and 49 tests passed; web full suite 31 passed, 1 existing skip, production build passed. Docker image fleet-issue48-test with current source/tests mounted read-only and network disabled: all four start_agent tests passed. No tests weakened or newly skipped. Browser-close was retried and still fails before browser launch with ECONNREFUSED on both localhost:4781 addresses. Docker verification supplies a disposable backend but not the missing authenticated real-model hub/device and Chrome runtime required by that script. This remains the sole external verification blocker.
