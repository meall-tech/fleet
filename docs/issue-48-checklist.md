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
