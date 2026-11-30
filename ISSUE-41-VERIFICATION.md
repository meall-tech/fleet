# Issue 41 verification follow-up

Updated network browser assertions to scope roving-tab selection to its tablist and explicitly switch App State modes before using helper controls. No assertions removed or weakened.

Passed:
- `cd apps/fleet-web && npm test`: 33 passed, 1 Docker test skipped by its environment gate.
- `npm run build`: frontend/hub type checks and production build passed.
- `npm run lint`: zero errors, 973 warnings.
- `node tests/json-browser.mjs`: passed (375px, hostile/deep/large payloads, streaming completion, draft/conflict and helper operations).
- `node tests/chat-scroll.mjs`: passed all scrolling/reconnect/mobile assertions.
- `node tests/operator-input-ui.mjs`: passed.
- `node tests/network-ui.mjs`: ALL NETWORK UI CHECKS PASSED, including restart recovery, transcript preservation, state conflicts, keyboard navigation and responsive matrix.
- `FLEET_URL=http://localhost:14789 FLEET_DEVICE=fleet-dev node tests/json-docker.mjs`: passed against real Docker device.
- Same environment `node tests/browser-close.mjs`: passed real-model completion after browser process closure.

Remaining external verification blockers:
- Real-device `device-ui.mjs` passed creation, model response, tool rendering, configuration and state editing, then failed waiting for Change watch running phase (20s). Disposable network suite passes its complete durable-job coverage. This device runtime issue predates this follow-up; no production runtime changes within presentation scope.
- Real-model `agent-features.mjs` failed line 80: expected counter 5, observed 3 following a steering request. Shared device state/model execution is nondeterministic; no assertions relaxed.
- `e2e-network.mjs` requires a registered device managed by launchd/systemd and restarts it through fleet-sdk. Available verification device is Docker, not a provisioned service-managed test device. Needs an isolated service-managed device for the restart scenario; restarting operator infrastructure is not appropriate.

No merge, deployment or PR requested/performed in this follow-up.
