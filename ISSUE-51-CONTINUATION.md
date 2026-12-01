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
