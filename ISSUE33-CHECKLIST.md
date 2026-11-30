# Issue 33 checklist

- [x] Verify clean starting status, origin and exact branch.
- [x] Inspect current sidebar polling, flattening, keyboard and shared row styles.
- [x] Move polling upstream with lifecycle-safe target tracking.
- [x] Flatten jobs alongside agent children; expansion and keyboard hierarchy include jobs.
- [x] Match tree row sizing/icons and running attention animation; retain secure reveal navigation.
- [x] Add regression tests and run relevant test/build/lint suites.
- [x] Investigate and run available browser/Docker coverage.
- [x] Commit focused changes and push feat/33-sidebar-job-attention (no PR/merge/deploy).

Implementation update:
- Pollers are mounted independently of owner expansion; removed owners are pruned.
- Jobs now participate in the flattened row model and parent/child keyboard navigation.
- Kept target-scoped secure reveal and stop; aligned sizing and reduced-motion animation.
- Unit suite: 40 passed, 1 skipped. Build passed. Lint: 0 errors, 975 existing dist warnings.
- Real backend/hub Playwright run passed durable-job, archived-owner and private-input coverage;
  later unrelated send loop timed out at network-ui.mjs:761 (disabled send button).
- Browser keyboard expectations updated for unified tree Home/End rather than job-only navigation.

Follow-up verification:
- Moved hidden owner pollers outside the sidebar visibility branch so collapsing the whole sidebar no longer interrupts tracking. Added a regression guard.
- Unit suite rerun: 41 passed, 1 skipped; production build passed.
- Browser coverage was investigated and partially passed, not a complete green end-to-end run (timeout noted above).

Final follow-up verification:
- Running phase indicators now use the shared green dpi-pulse (1.1s ease-in-out), including reduced-motion suppression.
- Job rows match tree height, typography, spacing, rounded hover and focus treatment.
- Full real-backend/hub/Docker browser suite passed after these styling changes (`/tmp/issue33-browser-final.log`), including private input, archived owner and real subagent coverage.
- Unit tests: 41 passed, 1 skipped. Production build and lint passed.
- An additional mixed-owner keyboard experiment was inconclusive and removed; no claim of new browser coverage for that interaction.
