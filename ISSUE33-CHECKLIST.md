# Issue 33 checklist

- [x] Verify clean starting status, origin and exact branch.
- [x] Inspect current sidebar polling, flattening, keyboard and shared row styles.
- [ ] Move polling upstream with lifecycle-safe target tracking.
- [ ] Flatten jobs alongside agent children; expansion and keyboard hierarchy include jobs.
- [ ] Match tree row sizing/icons and running attention animation; retain secure reveal navigation.
- [ ] Add regression tests and run relevant test/build/lint suites.
- [ ] Investigate and run available browser/Docker coverage.
- [ ] Commit focused changes and push feat/33-sidebar-job-attention (no PR/merge/deploy).

Implementation update:
- Pollers are mounted independently of owner expansion; removed owners are pruned.
- Jobs now participate in the flattened row model and parent/child keyboard navigation.
- Kept target-scoped secure reveal and stop; aligned sizing and reduced-motion animation.
- Unit suite: 40 passed, 1 skipped. Build passed. Lint: 0 errors, 975 existing dist warnings.
- Real backend/hub Playwright run passed durable-job, archived-owner and private-input coverage;
  later unrelated send loop timed out at network-ui.mjs:761 (disabled send button).
- Browser keyboard expectations updated for unified tree Home/End rather than job-only navigation.
