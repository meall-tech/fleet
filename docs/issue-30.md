# Issue 30 verification checklist

- [x] Mobile-only explicit density overrides; unchanged root sizing avoids rem double scaling.
- [x] Keep 16px composer text and 32px navigation hit targets as usability exceptions.
- [x] Mobile-only hamburger and conversation-panel icons; desktop icons retained.
- [x] Full-workspace mobile panels, retaining existing dismissal and safe areas.
- [x] Conversation width containment and local code/table scrolling.
- [x] Verify adversarial message content, panel selection/dismissal and composer focus at 320/390/430.
- [x] Verify 760/761 boundary and 1280/1440 desktop behavior in browser.
- [x] Frontend/hub build and lint (generated bundle warnings only).
- [x] Full test suite and browser suite.
- [x] Push reviewed implementation to origin/fleet/issue-30; no PR permitted.

Distribution is tracked and regenerated with the normal frontend build.

Chromium network UI suite passes, including synthetic unbroken URL, wide code/table, oversized image, local horizontal scrolling, full panel bounds, Escape focus restoration and 16px composer focus at 320/390/430. Boundary matrix covers 760/761 and desktop 1280/1440. Existing suite also verifies conversation selection and keyboard panel navigation. Native iOS keyboard/zoom and physical-device rendering were not tested. Full tests pass (one skipped); lint has no errors and generated-bundle warnings.

Follow-up verification: explicit computed spacing contracts now cover conversation scroll/composer padding, network heading/list padding and inspector tabs at 320/390/430/760, alongside half-typography assertions. Build (frontend and hub type checks), npm test (31 pass, one existing skip), lint (955 warnings, zero errors), and the complete Docker-backed Chromium network UI suite passed again. Build left tracked distribution unchanged. No PR opened per the current operator instruction.
