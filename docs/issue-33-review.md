# Issue 33 review checklist

- [x] Inspect existing branch and preserve existing work (initial worktree clean).
- [x] Fix sidebar polling restart caused by inline target object identity.
- [x] Clear operator replies when switching agents within a session; gate forms by device and session too.
- [x] Show global attention pills when selected device lacks operator-input support.
- [ ] Verify ownership across devices, sessions, subagents and archived conversations.
- [ ] Improve polling lifecycle and scalability.
- [ ] Eliminate stale transcript scroll races.
- [ ] Verify accessible phase statuses and keyboard navigation.
- [ ] Add focused regression coverage for the above fixes and complete remaining scope.

## Validation so far

- Web build passed.
- Web unit tests: 31 passed, 1 skipped, 0 failed.
- Web lint: 0 errors, 970 warnings (includes generated assets).
- Docker-backed network browser suite passed, including keyboard navigation, reconnect, narrow layouts and reduced motion.

This is an interim checklist, not a completion report.
