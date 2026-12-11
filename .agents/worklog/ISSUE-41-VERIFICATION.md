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

## Continuation verification (2026-07-06)

Re-ran the existing implementation without relaxing tests:

- `cd apps/fleet-web && npm test`: 33 passed, 0 failed, 1 environment-gated skip (34 total).
- `npm run build`: passed.
- `npm run lint`: passed.
- `node tests/json-browser.mjs`: passed.
- `node tests/network-ui.mjs`: completed successfully, `ALL NETWORK UI CHECKS PASSED` (600-second tool budget; no assertions changed).
- `node tests/chat-scroll.mjs`: passed.
- `node tests/operator-input-ui.mjs`: passed.
- `FLEET_URL=http://localhost:14789 FLEET_DEVICE=fleet-dev node tests/json-docker.mjs`: passed.
- Same environment `node tests/browser-close.mjs`: passed real-model continuation after Chrome closure.
- Same environment `timeout 240 node tests/device-ui.mjs`: failed again waiting 20 seconds for `.job-run` containing `Change watch` / `.job-stepper .ph-running`. The observed card describes an unrelated GitHub implementation workflow, not the expected Change watch workflow. Requires a correctly provisioned isolated device/job inventory, not weaker UI assertions.
- Same environment `timeout 240 node tests/agent-features.mjs`: failed again at line 80, actual counter 4 versus expected 6 after model steering. Requires investigation of real-model/runtime steering on an isolated device; not evidence of a JSON renderer failure.
- Service-managed restart scenario remains blocked: available Fleet verification device is a Docker container; `systemctl --user is-system-running` fails because no user bus/XDG runtime is present. No operator infrastructure restarted or modified.

All presentation scope remains implemented; full real-device acceptance is explicitly NOT claimed. The remaining blockers require an isolated service-managed test device with the expected job inventory and working model steering. No PR, merge, or deployment performed, per the latest instruction.

## Final hostile-key follow-up

- [x] JsonView expansion uses a reactive `Map<string, boolean>` with `.get`/`.set`; hostile keys cannot collide with object prototypes or Vue tracking.
- [x] Regression coverage: first keyboard expand/collapse for `__proto__`, `constructor`, `toString`; scalar/empty/heterogeneous/hostile text at narrow width; real deep expansion through depth fallback. No weakened assertions.
- [x] Targeted formatting corrected; final JSON browser suite, production build and lint passed (973 warnings, zero errors); regenerated tracked dist included. `git diff --check` passed.
- [x] Earlier checks this continuation: unit tests 33 passed / 1 environment skip; chat-scroll and operator-input passed; independent full network-ui suite ALL CHECKS PASSED.
- [x] Fresh independent Docker JSON test passed using fleet-dev at port 14789 (initial disabled-create transient resolved without changing registry or tests).
- [ ] Fresh browser-close attempt closed Chrome but timed out waiting 20 seconds for real-model `Browser quit verified` completion. Earlier passes do not establish current acceptance.
- [ ] Fresh device-ui passed online/session/model/tool/configuration/state checks, then timed out on Change watch running phase; device has unrelated GitHub workflow inventory.
- [ ] Fresh agent-features failed real-model steering assertion: counter 3, expected 5.
- [ ] Fresh e2e-network failed provisioning prerequisite: `/opt/meall-fleet/e2e is missing on fleet-dev: deploy it with fleet-sdk`; tmux socket also absent. No deployment performed. Host user systemd bus remains unavailable.

Full real-device acceptance is not claimed. Remaining requirements: isolated correctly provisioned service-managed device/job inventory and investigation of model steering/browser-close completion. Logs: `/tmp/i41-final-{json-docker,browser-close,device-ui,agent-features,e2e-network}.log`. No PR, merge or deployment.

## Extreme-depth correction and fresh verification

- Fixed review reproduction: a non-recursive, quote/escape-aware depth scan gates JsonView before parsing/subtree serialization. Beyond 64 nesting levels the complete original text renders in raw mode with an explicit notice. Existing six-level incremental tree limit remains.
- Added 10,000-level (20,001-character) unit and browser regression, verifying complete raw preservation; quoted brackets do not trigger the guard.
- `npm test`: 34 passed, 0 failed, 1 existing environment-gated skip.
- `npm run build`, `npm run lint`: passed; tracked production assets regenerated.
- `node tests/json-browser.mjs`, `node tests/network-ui.mjs`, `node tests/chat-scroll.mjs`, `node tests/operator-input-ui.mjs`: passed.
- With `FLEET_URL=http://localhost:14789 FLEET_DEVICE=fleet-dev`: `json-docker.mjs`, `browser-close.mjs`, `agent-features.mjs`: passed (including steering and browser-close completion).
- Same environment `device-ui.mjs`: failed waiting for Change watch `.ph-running`. Fresh snapshot now shows the correct Change watch workflow but **Waiting for you**, Watch 4/5, rather than running; this is a live runtime checkpoint/approval environment blocker, not the previously reported inventory mismatch. Assertions unchanged.
- Same environment `e2e-network.mjs`: blocked by missing `/opt/meall-fleet/e2e` on fleet-dev and absent tmux socket. Provisioning/deployment is explicitly outside authorization. Full real-device acceptance remains unclaimed.
- Logs: `/tmp/i41-depth-{browser-close,device-ui,agent-features,e2e-network}.log`. No tests weakened, no PR/merge/deployment.

## Latest continuation: fresh full checks

No implementation or test assertions changed. Existing presentation scope remains complete.

Fresh commands from `apps/fleet-web`:
- `npm test`: PASS, 34 passed, 0 failed, 1 existing environment-gated skip.
- `npm run build`, `npm run lint`: PASS.
- `node tests/json-browser.mjs`, `node tests/network-ui.mjs`, `node tests/chat-scroll.mjs`, `node tests/operator-input-ui.mjs`: all PASS.
- With `FLEET_URL=http://localhost:14789 FLEET_DEVICE=fleet-dev`, `node tests/json-docker.mjs` and `node tests/browser-close.mjs`: PASS.
- Same environment, `timeout 180 node tests/device-ui.mjs`: FAIL, 20-second wait for Change watch `.job-stepper .ph-running`; live card remains Waiting in Watch. Reproduces the external runtime/checkpoint blocker.
- Same environment, `timeout 240 node tests/agent-features.mjs`: FAIL line 80, counter 2 versus expected 4 after steering. Goal steering assertion passes, but real-model execution does not perform expected increments. This fluctuates across runs (previous full pass documented above); changing UI or weakening assertions would not fix real-model execution.
- Same environment, `timeout 90 node tests/e2e-network.mjs`: BLOCKED, `/opt/meall-fleet/e2e is missing on fleet-dev: deploy it with fleet-sdk`. Service restart cannot be verified on this Docker-only fixture; host `systemctl --user is-system-running` also fails for absent user bus/runtime. No deployment authorized or performed.

Logs: `/tmp/i41-current-{unit,build,lint,browser,network-ui,chat-scroll,operator-input-ui,json-docker,browser-close,device,agent-features,e2e}.log`.

Remaining external prerequisite: isolated service-managed device provisioned for the restart scenario, plus runtime/model investigation for Change watch and steering. Full real-device acceptance is not claimed. No tests weakened, PR opened, merge or deployment performed.

## Independent continuation recheck

No code or assertions changed; full presentation scope remains implemented. Fresh checks:
- `cd apps/fleet-web && npm test`: 34 passed, 0 failed, 1 environment-gated skip.
- `npm run build`, `npm run lint`, `node tests/json-browser.mjs`: PASS.
- `node tests/network-ui.mjs`, `node tests/chat-scroll.mjs`, `node tests/operator-input-ui.mjs`: PASS.
- `FLEET_URL=http://localhost:14789 FLEET_DEVICE=fleet-dev node tests/json-docker.mjs`: PASS.
- Same environment `timeout 240 node tests/device-ui.mjs`: FAIL: Change watch remains “Waiting for you”, not running (20s assertion).
- Same environment `timeout 240 node tests/agent-features.mjs`: FAIL: actual counter 3, expected 5 at line 80; steering goal assertion passed, model did not perform expected increments.
- Same environment `timeout 240 node tests/e2e-network.mjs`: BLOCKED at line 89: `/opt/meall-fleet/e2e` missing; test explicitly requires fleet-sdk deployment. Available device is Docker (`meall-fleet-fleet-dev`); host user service bus unavailable. Deployment is forbidden by current request.
- Same environment `timeout 240 node tests/browser-close.mjs`: FAIL: Chrome closed, real-model completion text absent after 20s.

Evidence logs: `/tmp/i41-next-*.log`. These reproduce real runtime/model and provisioning prerequisites outside the JSON presentation scope, not suppressed test failures. Full integration acceptance remains unclaimed. No PR, merge or deployment performed. Provisioning a service-managed test device requires authorization outside this request.

## Current requested continuation

Fresh checks (no assertions weakened):
- `npm test`: PASS (34 passed, one gated skip); `npm run build`, `npm run lint`: PASS.
- `node tests/json-browser.mjs`, `node tests/chat-scroll.mjs`, `node tests/operator-input-ui.mjs`, `node tests/network-ui.mjs`: PASS. Network coverage includes forks, specialized cards, durable jobs, reconnect, scrolling and responsive layout.
- `FLEET_URL=http://localhost:14789 FLEET_DEVICE=fleet-dev timeout 240 node tests/agent-features.mjs`: ALL REAL AGENT FEATURE CHECKS PASSED, including steering, subagent, compaction and reset. Earlier steering failure is not reproducible this run.
- Same environment `json-docker.mjs`: PASS.
- Same environment `browser-close.mjs`: FAIL after Chrome reopens. Investigation: snapshot shows the operator's unrelated active issue-41 conversation, not the newly created Browser close session. Test writes shared hub `tree.selected` before opening Chrome and assumes that selection survives until reopening; this shared operator hub does not provide isolated UI state. Tool output presence and agent idle assertions both passed before reattachment. This is concrete cross-client selection interference, not evidence of missing model completion. Needs an isolated hub/device fixture, not weaker assertions.
- Same environment `device-ui.mjs`: FAIL at line 110. Snapshot explicitly shows `Change watch run 1: Waiting for you`, Watch 4/5; expected `.ph-running` is absent because workflow awaits operator action, rather than rendering a running phase incorrectly. Needs isolated compatible runtime fixture.
- Same environment `e2e-network.mjs`: BLOCKED missing `/opt/meall-fleet/e2e`; provisioning is deployment, forbidden by current instruction.

Evidence: `/tmp/i41-investigate*.log`, `/tmp/i41-final-{unit,build,lint}.log`. No deployment, merge or PR. Remaining external blocker is a provisioned isolated test hub/service-managed device, without shared operator selection or workflow checkpoint interference. Full real-device acceptance is not claimed.
