# Issue 36 verification

Preserved existing toggle placement/labeling and archive session count (all sessions displayed in archive, including empty ones). Fixed archive suppression of background counts, input attention, unread completion marks and durable-job rows/polling. Active behavior and archive semantics remain unchanged. Includes main's unread-indicator changes.

Changed: NetworkSidebar.vue, TreeRow.vue, focused archive-presentation.test.ts and rebuilt frontend distribution.

Synchronization: fetched main 30f00a62469bcd28db6e83a4d1402b9e006fbbfe; merged into fleet/issue-36; git merge-base --is-ancestor origin/main HEAD exited 0.

Environment: Linux, Node v24.22.3. Commands from apps/fleet-web, under resource lock:
- npm ci --ignore-scripts: passed (146 packages; zero vulnerabilities).
- npm run build: passed, including frontend and hub typechecks. Previous build evidence invalidated by main merge and presentation edits.
- npx tsx --test tests/archive-presentation.test.ts tests/sidebar-rows.test.ts tests/unread-replies.test.ts: 6 passed, zero failed. New source-contract regressions plus focused row/unread integration boundaries. These are not rendered UI tests.
- git diff --check: passed.

Source SHA256:
- NetworkSidebar.vue: 54d7af188b7546fdb444beb0fd12fa7520de75937019b3096243da9ede4b3e5d
- TreeRow.vue: 430550b966111d41fa7ecba5cbbe819e5ed723f51e442307be57ef0c9cde2d23

Pending final gate: independent review and disposable-fixture browser checks: active/archive/active switching, zero/multiple-session count, accessible tooltip/name/pressed state, icon-only adjacency, absent archive busy/input/unread/background/job details, restored active details; desktop and narrow viewport. No operator hub or unrelated Docker matrix required. No broad browser/full suites run during iteration. Ready for final validation, not a claim of browser verification.

## Browser regression repair
Updated stale text-toggle selectors to accessible action names. Replaced obsolete archived job-row navigation expectations (jobs deliberately hidden now) with rendered archive heading/count, icon-only adjacency, title/pressed-state, hidden live details and desktop/narrow switching assertions. Preserved unarchive and archived input-owner navigation coverage.
Validation: node --check tests/network-ui.mjs and git diff --check passed. Existing build/unit evidence remains valid: no production changes. Browser suite is pending-final; iteration policy prohibits running the monolithic runner during this repair. Final gate must rerun network-ui.mjs because its assertions changed; no need to repeat unchanged unit/build evidence separately.

## PR46 final-gate continuation

Latest origin/main is already merged (fetch + merge reported up to date).
The archive round trip cleared selection; restoring the row did not restore its
selected owner. The browser test now explicitly selects the restored owner and
asserts selected styling and box-b before reloading the private-input fixture.
No production behavior was changed in this continuation.

Validation: node --check and git diff --check passed. The changed browser
sequence invalidated the earlier failing final-gate result; the complete
`node tests/network-ui.mjs` then passed under the required resource lock,
including archive desktop/narrow presentation, operator inputs, restored
selection, responsive behavior and zero browser runtime errors. Disposable faux
backends/hub were used. Log: /tmp/issue36-browser-reselection.log.
Prior unit evidence remains applicable (no production/dependency changes).
Unrelated opt-in Docker lifecycle checks are excluded. No merge/deploy or
checkout/dependency cleanup performed.
