# GitHub issue and PR workflow pack

## Build and test from a fresh clone

Use the Node.js version in `apps/fleet-backend/.nvmrc`. Run these commands
from the repository root:

```sh
npm --prefix apps/fleet-backend ci
node --test packs/github-issues/backend/*.test.mjs
(
  cd apps/fleet-backend
  node --import tsx scripts/build-pack.ts ../../packs/github-issues
  node --import tsx scripts/validate-pack.ts ../../packs/github-issues/dist/fleet-project-github-issues-1.4.4.zip --runtime --json
)
```

No GitHub credentials, existing workflow state, or live Fleet core are needed.
The ZIP is generated under the ignored pack-local `dist/` directory. Runtime
validation requires Docker and the trusted validator image (build it with
`node --import tsx scripts/build-pack-validator.ts` from `apps/fleet-backend`
if needed). Check the JSON runtime status: `not-run` is not a runtime pass.
The disposable smoke check does not run either job against GitHub.

## Review and run on a Fleet core

Building and validating do not install or activate the pack on a live core.
Review the exact ZIP and its access before manually approving installation.
Explicitly activate `fleet-project-github-issues` on the target core only after
review and installation. See [Fleet's pack installation and activation guide](../../docs/packs.md#install-review-then-activate).
The pack uses filesystem and subprocess access and can write to GitHub using
the core's credentials. Review does not sandbox the pack.

### Create an issue

Install and authenticate `gh` **on that core**, with access to read and create issues and apply labels. Run `github-issue-create` with `theme`; `repository` defaults to `meall-tech/fleet`. Use an agent whose workspace is the target checkout. Starting this job authorizes publication if no overlap is found. Do not include secrets in the request.

The job scans open and closed issues, ranks candidates by shared terms, and asks a worker to assess the shortlist. A match ends the job with links and a question for the coordinator to relay. No match is not proof that there are no duplicates. A task-owned worker inspects the workspace and drafts the issue. Its read-only scope is an instruction, not a sandbox; workers inherit available agent tools. Only existing labels are passed to GitHub. No commits, pushes, comments, or PRs are part of this workflow.

An issue marker helps reconcile interrupted writes. Ambiguous writes are not automatically repeated. Concurrent independent runs can still race; do not start the same request twice at once. After an ambiguous result, check GitHub before starting a new run.

### Implement an issue

Run `github-issue-implement` with `issue`, optional `repository`, and optional `instructions`. The selected workspace's `origin` must match the GitHub repository, and Git push credentials are required separately from the core’s authenticated `gh`, which needs issue/PR read and draft PR creation access. Starting the job authorizes focused commits, pushes to the issue branch, and a draft PR when no matching PR exists. The job looks for open PRs linked by branch, issue reference, or GitHub timeline. It stops on multiple matches or a fork PR rather than opening a replacement. If the branch is already checked out, continue in the existing worker instead of starting another run.

Implementation takes place in a separate worktree under the checkout parent's `.fleet-worktrees/`. The worker makes and pushes focused commits; the job rechecks GitHub before opening a draft PR and never merges. Worktrees and worker conversations are retained for follow-up. Do not start concurrent runs for the same issue. Both jobs report open questions and expose the worker thread; task-owned conversations use Fleet's default subagent titles.

PRs targeting the default branch include `Closes #<issue>` so merging closes the issue. PRs targeting other branches get a reference only. Closing a PR without merging does not close the issue.

### Completion gate (1.3.0)
New implementation runs require full scope and relevant passing checks before PR reporting.
An independent read-only verification worker inspects code and executes checks. Incomplete
or malformed verification automatically launches a continuation worker in the same worktree.
Eight verification/continuation cycles are bounded to prevent runaway cost; exhausting this
budget fails the job, never reports success. Serious external blockers require evidence
and the specific operator action needed, and also fail rather than complete the job.
This is model-assisted verification, not a formal proof of completeness. Existing admitted
runs retain their original prompt/signatures and behavior for replay compatibility.

### Duplicate review policy
Only open issues can block creation for genuine duplicate/unresolved overlap.
Closed matches remain historical context for investigation: scope regressions and
follow-ups explicitly rather than stopping on shared vocabulary. Receipt recovery
still searches all states to prevent recreating an already published request.

### Isolated dependency setup (1.4.2)
New runs discover nested package/lockfile roots and install npm dependencies with
`npm ci` in each private worktree before workers start. Workspace roots own their
nested installs. Caches are keyed by absolute worktree path in the OS temporary
directory; node_modules is never shared or symlinked. Install scripts execute
repository code and may access the network. Unsupported managers, ambiguous locks,
linked dependencies and failed installs stop with remediation rather than skipping
checks. Non-npm frozen installs require explicit operator setup/resumption.
Existing admitted checkpoints retain original worker prompts and setup behavior.

### Main synchronization (1.4.3)
New implementation and continuation workers must first fetch and merge origin/main
into the issue branch, resolve conflicts without discarding either side, refresh
affected dependencies and verify ancestry. Ambiguous conflicts require an explicit
operator question and cannot complete. Verification checks ancestry and pending
merges. This does not authorize PR merging or changes to main. Already admitted
runs retain their original prompts. Repositories without main stop for clarification.

### Transient install recovery (1.4.4)
Private npm installs prefer cached content and limit connections to four each.
Network fetches have a 60-second timeout and one npm fetch retry. An install
retries once only for network timeout/reset/DNS or executable-busy errors; all
other errors stop immediately. Each install attempt remains bounded to ten minutes.
Persistent failures still fail the job, never skip checks or launch continuation loops.

### Hang prevention, progress checkpoints and stalled-worker watchdog (1.4.22)
Implementation and verification workers must run every test/build command under a
bounded wrapper: 600 seconds per focused test command, 900 seconds for the full
non-browser suite, and 300 seconds for build/typecheck. A command parked at 0% CPU
for more than two minutes is killed and narrowed to a smaller failing scope instead
of waited on. The `apps/fleet-web` npm test script runs with `--test-timeout=300000`
and `--test-force-exit`, so a leaked open handle fails its file instead of hanging
the suite; the known offender files (spawned hub servers, MessageChannel TTL waits,
pwa-share real waits) were audited and already use fake timers or bounded waits.
Workers append a short progress line to the gitignored worktree-local
`.impl-progress.md` after every significant step; recovery surfaces it so a successor
reads it first and resumes cheaply after restarts. If an implementation worker shows
no history progress for about ten minutes while its phase is running, the job kills
its parked 0-CPU test/build processes in the worktree, aborts the worker and restarts
it under a fresh subagent key, recording every intervention in the run result either
way. Post-install smoke imports (dynamic import first, require fallback, type-only
packages excluded) run after each `npm ci`, so a missing transitive dependency fails
in Prepare with a precise package/cwd error instead of surfacing at the first test
run. The runs that observed mid-implementation `ERR_MODULE_NOT_FOUND` failures
predate the per-package discovery introduced with 1.4.2; discovery covers every
nested package root and the smoke import closes the remaining gap.

### Release from main (1.5.0)
Run `github-release` with optional `repository`, `version`, `bump` and `instructions`.
The selected workspace must be a checkout of the target repository; the job fetches
tags and the default branch (typically main), finds the previous release via
`releases/latest` (falling back to the newest local tag), and collects commits and
merged PRs on the default branch since it. No new commits means nothing to release.
The version comes from `version` if given, otherwise `bump` (`auto` derives patch,
or minor from `feat:` subjects, or major from breaking changes). An existing tag,
local or remote, stops the job before any write; the tag and default-branch head SHA
are the publication receipt. A read-only worker drafts the release notes as Markdown
sections from the collected commits and PR titles, never inventing content; the job
publishes with `gh release create --target <main-head-sha>` and confirms via the API,
including the target SHA. Publication ambiguity is never blind-retried; check GitHub
first. Do not run concurrent release jobs for the same repository.

### Inspector panel and panel jobs (1.9.0)
The pack now contributes a **GitHub** tab to the Fleet Web inspector
(`components.ui`, `runtime.uiEntry: ui/index.js`, custom element
`fleet-github-overview`). The browser module renders only from two exposed
session documents and never runs `gh` or imports Node modules:

- `fleet-project-github-issues.github-overview` — repository title/description
  and URL, at-a-glance counts (issues open/closed, PRs draft/ready/closed), the
  last 5 commit titles with links, and compact issue/PR list rows. Counts cover
  the most recently updated 500 items per list; list rows are capped at 100.
- `fleet-project-github-issues.github-detail` — one issue/PR at a time: state,
  truncated body, up to 50 comments (bodies truncated), and whether the item is
  open (commentable).

New durable jobs feed and act on these documents:

- `github-refresh` — collects the overview with `gh` on the core. The default
  repository is resolved from the selected agent's checkout `origin`
  (GitHub HTTPS/SSH remotes), falling back to `meall-tech/fleet`; a repository
  input overrides it.
- `github-detail` — on-demand fetch per opened item (issue vs pull request is
  detected from the GitHub API).
- `github-comment` — posts a comment to an **open** issue or pull request. The
  panel supplies a fresh random `idempotencyKey` per click; the job verifies the
  target, checks for an existing `fleet-panel-comment:<key>` marker before
  posting, and recovers the receipt from the comment list when the POST response
  fails. This is a non-idempotent external write, guarded by the marker.
- `github-issue-create-implement` — chains the existing workflows: it reuses the
  `github-issue-create` flow verbatim (overlap scan, read-only investigation,
  publish with the same receipt marker and memo/recovery semantics) and, once
  the issue receipt is confirmed as freshly published, atomically admits a
  `github-issue-implement` run for the new issue number (recorded in the chain
  document and result). Duplicate receipts and possible-overlap outcomes stop
  and report without implementing. Restarts reuse the memoized create steps, so
  a replay never re-publishes or double-implements.

The panel polls the two documents every ~3 seconds while mounted and starts jobs
through the standard authenticated jobs endpoint with an `Idempotency-Key`.
External GitHub links are restricted to HTTPS `github.com` URLs and always use
`rel="noopener noreferrer"`. Out of scope: TUI panel rendering, editing issues,
merging PRs, and any GitHub write other than comments.
