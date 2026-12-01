# Issue 51 verification handoff

The FLEET_DEVICE_FIXTURE=1 path previously exited after device-ui.mjs and never ran the network suite's desktop/mobile unread assertions. It now continues with the same disposable hub after the device fixture succeeds; failures still propagate and close resources. No assertions were removed or weakened.

Dedicated verification must run, under the shared resource lock:

```
FLEET_DEVICE_FIXTURE=1 node apps/fleet-web/tests/network-ui.mjs
```

Require BOTH `ALL DEVICE UI CHECKS PASSED` and `ALL NETWORK UI CHECKS PASSED`. The latter includes 1440/390 viewport unread persistence, correct-agent association, needs-input suppression/restoration, clear-on-view, and working-dot/check exclusion. No browser success is claimed by this implementation handoff.

Latest fetched main: 1a032e088019e7a20e543a0656cd56f8009764ec; merged into issue branch. Ancestry exit 0. Both web/backend npm ci succeeded with zero vulnerabilities. Syntax and whitespace checks passed. Full suites intentionally left to dedicated verification.

Browser runner SHA256: d392a2a80d27102bb6278f75b82f3ff81be1e3191a1faded0db617c66f66cd7f. Previous browser evidence is not sufficient for this runner. Existing generated dist work is preserved in git stash `issue51-preserved-generated-dist` (not applied over newer main-generated output); checkout/dependencies retained.

## Working indicator continuation
The mobile lifecycle closes the network drawer before returning to desktop. The subsequent selected row remains attached but hidden in the collapsed sidebar. Restore the desktop sidebar and assert selected-row visibility before the busy scenario; retain the working-dot visibility and unread-exclusion assertions unchanged. This corrects test setup, not product busy semantics.

Fetched main remains 1a032e088019e7a20e543a0656cd56f8009764ec; merge reported already up to date; ancestry exit 0. Verifier-generated dist preserved in stash `issue51-preserve-verifier-dist`. Resource-locked web/backend npm ci --ignore-scripts both passed (zero vulnerabilities). node --check runner and git diff --check passed. No browser/full suite execution in implementation phase.

New runner SHA256 ad938ca768f18c6a2513402fcfa0ad4672d18646bbca2e5882006243aaf0116c invalidates previous browser evidence. Dedicated verifier must run the full documented fixture command and require working-dot visibility AND unread exclusion, plus all existing desktop/mobile lifecycle checks. Unit helper/test sources unchanged; prior focused evidence retained. Checkout/dependencies retained; no cleanup.

## Hover/focus working-indicator correction
Root cause of repeated browser failure: network.css explicitly hid `.dot.work` on
hover or keyboard focus, even though the row and busy state were correct. Keep
working dots visible while action controls are exposed; background-count behavior
is unchanged. Browser regression now explicitly hovers the busy row before the
existing visibility and unread-exclusion assertions. No assertions removed.

Main fetched/merged: 1a032e088019e7a20e543a0656cd56f8009764ec (already up to date).
Ancestry check exit 0; no unresolved entries. Web/backend npm ci --ignore-scripts
completed under resource lock. Runner node --check and git diff --check passed.
Dedicated verifier must run FLEET_DEVICE_FIXTURE=1 node apps/fleet-web/tests/network-ui.mjs
under the shared resource lock. CSS and runner changes invalidate previous browser
evidence; unchanged completion/unread unit sources retain their prior evidence.
No suites executed in this implementation batch. Generated dist retained untouched.

Continuation: synchronized origin/main 8e9d647074ab6fc641fec0ba7d354ce7a6e73dff (ancestry exit 0).
Preserved generated output in stash and untracked assets; resolved stash application
against main's generated entrypoint, keeping main assets referenced. npm ci
--ignore-scripts passed for web/backend under host lock (zero vulnerabilities).
Archive regression now selects Child 0 and asserts persistent focus before hover,
so action-strip reflow cannot remove hover and hide the archive button. All archive
and unread assertions retained. Runner syntax and git diff --check pass.
Runner hash 0f004ef1a830827fafe5b72f2f494f34c115292974c18e5997d7ce345734a6f1.
Dedicated verifier must execute the full FLEET_DEVICE_FIXTURE=1 browser invocation;
prior lifecycle evidence remains historical, not proof for this runner/dependency tree.
No suite run in implementation continuation. Checkout/dependencies retained.

Latest continuation: fetched main 8e9d647074ab6fc641fec0ba7d354ce7a6e73dff;
merge already up to date; ancestry exit 0. No pending merge or unresolved files.
Fixed archived job navigation race: cached job documents could trigger reveal before
the conversation snapshot forced its initial bottom scroll. Reveal now requires a
ready snapshot and runs on the next animation frame, retaining navigation/unmount
cancellation. Archived regression reloads before navigation to cover cold snapshots;
viewport assertion remains unchanged. Existing unread desktop/mobile and busy checks
remain intact. npm ci --ignore-scripts passed for both web/backend under resource lock.
Locked runner syntax and frontend vue-tsc passed; git diff --check passed.
No suites executed (dedicated verifier owns execution). Required next verification:
FLEET_DEVICE_FIXTURE=1 node apps/fleet-web/tests/network-ui.mjs under resource lock.
New SidebarJobs SHA256 86883cc58640c60663e4a4fbf58590badfe8489f1bf5e1e426698afc55f7fcf9;
runner e793abfdf38e44df86d38814b300c1b0d704d37c7ac0d204351ecbd7adde0fdc.
These changes invalidate full browser evidence; prior unread unit source fingerprints
are unchanged, but dependency reinstalls change installed-environment evidence.
Generated output, checkout, and dependencies preserved. No cleanup performed.

Continuation: synchronized origin/main 8e9d647074ab6fc641fec0ba7d354ce7a6e73dff
(already up to date); ancestry exit 0, no merge state or unresolved entries.
Locked npm ci --ignore-scripts passed for web/backend, zero vulnerabilities.
Audited last browser failure: store.ts initializes showArchived = ref(false), so
reload intentionally resets the transient sidebar filter. Cold-snapshot regression
now explicitly reopens Archived after reload, before the existing row visibility,
job visibility, viewport and selected-owner assertions. No assertions removed or
weakened. Unread implementation and working/input indicators untouched.
Runner SHA256 ce6461b51d9d89190da23779d0acc2ab1090b2cf1ec6d269103af69eee60da85.
node --check runner and git diff --check pass. Dedicated verifier owns suite runs:
run locked FLEET_DEVICE_FIXTURE=1 node apps/fleet-web/tests/network-ui.mjs with
its disposable faux backend/hub. Prior browser result remains failing historical
evidence; this runner change invalidates full-browser evidence. Dependency reinstall
also invalidates installed-environment evidence; unread source/unit files unchanged.
Checkout, dependencies and generated output retained. Ready for verification,
not claiming browser success. No external blockers.

Latest continuation: fetched main 8e9d647074ab6fc641fec0ba7d354ce7a6e73dff;
merge already up to date; ancestry exit 0. No unresolved merge entries.
Remaining cold-reload failure traced to transient expanded Set in store.ts:
archived owners are not selected automatically, so restoring Archived alone
cannot expose their job children. Regression setup now explicitly expands the
archived owner and asserts expanded=true before the unchanged job visibility,
viewport, selection and unarchive checks. No assertion weakened or skipped.
Unread lifecycle and desktop/mobile coverage remain unchanged.
Locked web/backend npm ci --ignore-scripts passed. node --check runner and
git diff --check passed. Suite execution left to dedicated verification as
requested; required command remains FLEET_DEVICE_FIXTURE=1 node
apps/fleet-web/tests/network-ui.mjs under the resource lock (disposable fixtures).
Runner SHA256 667be015aa2f3b248fe702488b41d85a5d9e2d95834aa97c311e7feeef5950f9.
This invalidates prior full browser evidence; dependency reinstall invalidates
installed-environment evidence, not unchanged unit source fingerprints.
No browser success claimed. Generated output and dependencies retained.

Final continuation: remaining four opt-in Docker gates executed, not skipped.
All commands held the prescribed resource lock. Backend targeted command:
FLEET_TEST_PACK_RUNTIME_IMAGE=fleet-pack-validator:local node --import tsx --test
--test-name-pattern="Docker orchestrator|malicious candidate" tests/pack-workflow.test.ts
passed 3/3, zero skips. Web targeted command: FLEET_TEST_DOCKER=1 node
--import tsx --test --test-name-pattern="real Docker:" tests/hub.test.ts
passed 1/1, zero skips, using disposable hub/device (issue5-e2e-93778).
Focused unread-replies and completed-reply regressions passed 1/1 and 3/3,
zero skips. No full suites rerun. Latest origin/main remains 8e9d647;
fetch/merge reports already up to date; required 72a5012 remains ancestor.
Audited per-device/session/agent identity, baseline, hidden/view clearing,
backend completion suppression and accessible TreeRow check. No code change
needed. Reuse supplied verifier desktop/mobile disposable-browser and build
results at unchanged source HEAD 96f72e6; runner SHA256 remains
667be015aa2f3b248fe702488b41d85a5d9e2d95834aa97c311e7feeef5950f9.
Existing generated dist changes retained unstaged, not included in commit.
Checkout and dependencies retained. Ready for parent verification; no merge,
deploy or parent cleanup performed.
