# Issue 33 review

- [x] Preserve existing branch work; no merge, deployment or new PR.
- [x] Stable sidebar polling identity, teardown and stale-response generation checks.
- [x] Bound sidebar document requests to four concurrent reads; queued stale rows skip network reads. Global attention scanning also uses four workers and aborts on teardown.
- [x] Ownership includes device, session and conversation. Tree placement applies to subagents and archived tree rows; Stop addresses the owning session/task.
- [x] Forms require matching device/session/agent; replies clear on navigation and resolution. Answer/cancel completions cannot refresh or attach errors to a newly selected conversation.
- [x] Global pills remain visible even when the selected device lacks input support. Global attention contains only agent IDs, not request prompts or answers.
- [x] Navigation captures owner, waits for Vue rendering, retries transcript arrival and abandons navigation after selection changes.
- [x] SDK phase statuses mapped to accessible labels, with explicit image roles. Native buttons support keyboard activation and focus exposes Stop.
- [x] Added regression tests for bounded polling, failure recovery, all SDK phase labels, navigation/stop boundaries and private form/mutation guards.

## Final validation

- Web build: passed (including TypeScript checks and tracked production assets).
- Unit tests: 37 passed, 1 skipped, no failures.
- Lint: no errors; existing warning-heavy repository/generated assets remain.
- Full Docker-backed network browser suite: passed twice after the inherited edits, including once after the shared polling gate. Covers real job execution/approval/stop, subagents, archive/unarchive, reconnect, keyboard navigation, narrow breakpoints, reduced motion and no browser runtime errors.

## Review limits

The component boundary regression assertions are source guards, not a replacement for browser behavior tests. The existing full browser suite does not exhaustively simulate simultaneous private inputs across multiple physical devices. Device/session/agent isolation and late reply/cancel handling were additionally reviewed directly in the component. Polling is concurrency-bounded, not a subscription: total reads still scale with expanded conversation rows and online sessions.

## Follow-up regression verification

- Fixed away/back navigation invalidation synchronously, including the Vue nextTick boundary.
- Reply submission removes only its own draft; other pending secret drafts survive.
- Full Docker-backed network browser suite passed after adding real sidebar row phase/count, completed-stop absence, click-to-reveal and sidebar Stop assertions.
- Browser network fixtures additionally verify selected-agent-only private forms, hidden other-agent prompts, attention pills, independent secret drafts, reply resolution and cancellation. These fixtures test frontend behavior, not pack-runtime delivery or cross-physical-device transport.

## Delayed transcript follow-up

- Removed the fixed reveal retry cutoff: selected navigation can wait beyond seven seconds for transcript cards. Unmount invalidates pending nextTick work as well as timers.
- Docker browser regression hides card attributes for 7.1 seconds and verifies the eventual scroll, rather than relying on source assertions.
- Private-input fixtures now route by device/session ownership instead of returning the selected session's secrets to every route. Foreign owners return a distinct private prompt; it must never appear in the selected form.
- Re-ran the full Docker browser suite successfully after this routing change. Unit tests (37 pass, 1 skip), lint and build passed for the reveal implementation. Tracked distribution assets are included consistently with the existing repository policy.
- Remaining coverage limits: no dedicated behavioral unmount/late-reveal race or simultaneous multi-session switching test has been added; those boundaries still rely on implementation review and existing guards.
