# Issue 123 verification: @earendil-works/* family 1.6.0 → 1.9.0

Followed the impact analysis in `artifacts/pi-durable-1.6.0-to-1.9.0-dependency-update-report.md`. Work done on `main` (not pushed). Commit references issue #123.

## Conversation store backups (taken before any code touched)

No conversation SQLite/JSONL stores exist under `apps/` in the repository (the only ones found were stale copies under `.git/disk-recovery/20261130T230253Z/...`, left untouched). The live device data dir (`FLEET_HOME=<local-device-data-dir>/.local/share/meall-fleet`, default `dataDir` per `apps/fleet-backend/src/config.ts`) holds the real stores, so those were backed up consistently with `sqlite3 .backup` (backend service was live at the time):

- Location: `<local-device-backup-dir>/issue123-store-backup-20261210T142859` (also recorded in `ISSUE-123-BACKUP-LOCATION.txt`)
- Contents: `app-state.sqlite`, `catalog.sqlite`, `operator-inputs.sqlite`, `network.sqlite`, `proactive-ops-agent.sqlite`, pack-data durable DBs (`packdata__fleet-proactive-ops__proactive-ops.sqlite`, `packdata__fleet-project-github-issues__durable__implementer-job-slots.sqlite`), plus full copies of `sessions/` and `archive/` JSONL stores (~179 MB).

Note: this session upgraded the repository source only; the running backend service was not restarted, so the live stores were not migrated by 1.9.0 during this work. Migration (SQLite schema v3, pi.live v4, etc.) happens automatically and one-way at first open by a 1.9.0 backend; the backups above are the rollback point for the next deploy/restart.

## Version bumps

- `apps/fleet-backend`: `@earendil-works/chord`, `pi-ai`, `pi-durable`, `pi-schema` 1.6.0 → 1.9.0 (package.json + lockfile)
- `apps/fleet-sdk`: `chord`, `pi-ai`, `pi-durable` 1.6.0 → 1.9.0 (package.json + lockfile)
- `apps/fleet-tui`: `pi-tui` 1.6.0 → 1.9.0 (package.json + lockfile)
- `packs/proactive-ops`, `packs/browser`: same four packages 1.6.0 → 1.9.0 (embedded `node_modules` reinstalled), and both `fleet-pack.json` manifests' `piDurable` compatibility updated `">=1.6.0 <1.7.0"` → `">=1.9.0 <1.10.0"`
- `engines` untouched: node `>=22.19.0` everywhere (as required; the 1.9.0 family keeps the same engines)

## 1.6.1 / 1.8.0 / 1.9.0 breaking-change migration

- `apps/fleet-backend/src/completion-follow-up.ts:38`: `parent.submit(tx, {...})` → `parent.admit(tx, {...})` (the only repo-wide call site; non-transactional `submit(draft, context)` uses unaffected).
- `apps/fleet-backend/src/pack-contributions.ts` `adaptToolResult`: now passes tagged parks (`{ kind: "sleep" | "wait" }`) through explicitly, keeping the legacy untagged `{ sleep }`/`{ wait }` passthrough for archived SDK-1 packs.
- Repo-wide grep (apps/, packs/, scripts/) found **no** other `submit(tx, …)` callers, no hand-rolled `storage.commit(writes, adopt, ctx)` seeding, no `Wrap`/`onYield`/`beforeCompact`/`SignalState`/`CommitResult` consumers beyond the park adaptation above, and no custom `FileSystem` implementations (Fleet uses `NodeExecutionEnv`), so `flushDir` and `CommitResult` tagging needed no direct migration.
- `apps/fleet-backend/src/packs.ts`: the two hardcoded pack-manifest compatibility gates (`piDurable: "1.6.0"`) updated to `"1.9.0"` so install/runtime validation accepts the new range.
- Prompt diffing (1.9.0), prompt-section `pi.` reservation changes, and `pi.live` v4 backoff required no code changes: `streams.ts`/`agent-events.ts` derive from the conversation view, which prompt diffing does not alter (confirmed by the SSE stream tests passing).

## Pack rebuilds and validation

- `npm run pack:proactive` → `dist/fleet-proactive-ops.zip` (rebuilt from 1.9.0 node_modules)
- `npm run pack:browser` → `dist/fleet-browser.zip`
- `npm run pack:validate -- <zip> --runtime` for **both** packs: Static passed and Runtime passed (full real-core lifecycle checklist against the disposable backend child in `fleet-pack-validator:local`).
- The trusted validator image `fleet-pack-validator:local` was rebuilt via `npm run pack:validator` from the upgraded backend (its previous image pinned pi-durable 1.6.0 and rejected the new compatibility range; `src/packs.ts` fix was included in the rebuild).

## Test results (Linux, Node v24.22.3)

| Suite | Result |
|---|---|
| `apps/fleet-backend` `npm run check` (tsc --noEmit) | clean |
| `apps/fleet-backend` `npm test` | 122 pass, 0 fail, 3 skipped (2 consecutive runs) |
| `apps/fleet-sdk` check + tests | clean; 52 pass, 0 fail |
| `apps/fleet-tui` check + tests | clean; 43 pass, 0 fail |
| `apps/fleet-web` tsc (vue-tsc + tsc, as in its `build` script; no `check` script exists) | clean |
| `apps/fleet-web` `npm test` | 311 pass, 0 fail, 1 skipped |
| `packs/browser` tests | pass (real-Chromium test is flaky: one run hit `ENOTEMPTY` in the profile-teardown `rm -rf`; clean on rerun — environmental, unrelated to the API change) |
| `packs/proactive-ops` | no test suite exists in the pack source (covered by pack runtime validation and backend suite) |

## Pre-existing failure found and fixed (not caused by this upgrade)

`tests/store.test.ts` "job retention preserves all live runs and evicts terminal records first" was already failing on `main` before the upgrade (introduced by commit 7d636b6 / issue #117, which changed terminal-run eviction to tombstoned retention but did not update this test's expectation). Updated the test to assert the #117 contract: the terminal run beyond the 30-run full window becomes a `tombstone` record and remains alongside the live runs. Backend suite is green with the fix.

## Left open / follow-ups

- The running `meall-fleet-backend.service` was not restarted or redeployed; the live data dir migrates one-way at next restart by the 1.9.0 backend (older Harness versions then refuse the DB). Backups taken as above.
- One-off flake: `packs/browser` real-Chromium test profile-teardown `ENOTEMPTY` (passes on rerun).
- No tests exercise pi-durable 1.9.0's new optional capabilities (signals/gates, `discoveryCatalog`, prompt diffing benefits, `onAbort: "keep"`); adoption is future work per the report's recommendations.
- Work not pushed; commit on `main` only.

## Changed files

- `apps/fleet-backend/package.json` + lockfile; `apps/fleet-sdk/package.json` + lockfile; `apps/fleet-tui/package.json` + lockfile
- `apps/fleet-backend/src/completion-follow-up.ts` (admit rename)
- `apps/fleet-backend/src/pack-contributions.ts` (tagged-park passthrough)
- `apps/fleet-backend/src/packs.ts` (piDurable compatibility gate → 1.9.0)
- `apps/fleet-backend/tests/store.test.ts` (#117 tombstone expectation, pre-existing failure)
- `packs/proactive-ops`, `packs/browser`: package.json + lockfile, `fleet-pack.json` compatibility
- `dist/fleet-proactive-ops/{backend/index.mjs,ui/index.js,fleet-pack.json}` (rebuilt bundle; `dist/fleet-browser*` untracked)
- `ISSUE-123-BACKUP-LOCATION.txt`, this file
