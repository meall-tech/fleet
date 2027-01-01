# Changelog

All notable changes to MeAll Fleet are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.3.1] - 2027-01-01

### Added

- Standalone binary commands for provider login/status, local pack build and
  validation, validator image builds, and core/device/network workflows.
- Allowlisted embedded deployment sources for remote and Docker provisioning,
  plus offline binary command and embedded bundle regression checks.

### Fixed

- Binary core service installation and updates use the installed executable
  without requiring a source checkout or Node/npm for the local core.
- Embedded frontend assets are isolated from bundled deployment sources;
  validator images include canonical bundled-pack catalog metadata.
- Bootstrap installer accepts combined flags and explicit release versions.
- Tagged binaries report their exact release version; build-time latest-release
  discovery no longer downgrades a prepared release version.

### Changed

- Documentation distinguishes standalone binary workflows from source development
  and describes external prerequisites for remote, Docker and browser operations.

## [1.3.0] - 2027-01-01

### Added

- Opt-in desktop Dock layout (beta), with draggable/splittable conversations,
  persisted layouts, and independently owned session, job, device and pack panels.
- Persistent flat conversation tabs on mobile, preserving independent drafts and
  background feeds without exposing desktop grids or panel menus.
- Compact conversation navigation, responsive panel shortcuts, a collapsible and
  resizable Network sidebar, exclusive Everything/Active/Archive filters, and a
  dedicated Hub operations dialog.

### Changed

- Context usage now shows progress toward compaction, with the reserve boundary
  and automatic-compaction marker; model, prompt-mode and send/stop controls use
  minimal styling with distinct red stop feedback.
- Tool calls share compact expanded/collapsed headers, readable three-line bash
  commands, useful argument/error previews, smaller expanded content, filter-style
  JSON views, and reduced-motion-aware Pending/Running shimmer.

### Fixed

- Width-resize reflow of off-screen transcript history while retaining reader
  position, latest-response following, drafts and background streams.
- Optional push discovery and stalled control requests no longer block stream
  setup; replay bounds and subscription pressure recovery keep streams responsive.
- Inactive pack UI modules no longer load eagerly, and contextual panels do not
  retarget when another conversation becomes selected.

## [1.2.5] - 2026-12-29

### Changed

- Updated the @earendil-works dependency family to 1.12.0 in lockstep, refreshed
  low-risk secondary dependencies, and aligned shipped pack compatibility (#211).

## [1.2.4] - 2026-12-28

### Added

- `fleet-swarm` pack (#209/#210): a durable researcher swarm with a board panel —
  no GitHub dependency, closes the swarm-board request end to end.
- Agent auto-continue retry (#202/#203): run failures (quota/billing, TLS/EPROTO,
  unknown errors) retry with exponential backoff starting at 10s, the retry
  attempt plus a countdown are surfaced in the SDK state, the Web UI and the
  TUI status line (spinner sourced from motion tokens), and the attempt cap
  stays reachable across failed continue cycles.
- `github-issues` pack polish (v1.10.x, #204/#205 follow-ups): safe Markdown
  rendering for issue/PR bodies and comments, single-line rows with an
  unbreakable `#number` and wrapping titles, border-color-only state pills,
  one flat panel container that stretches to the bottom, right-aligned
  date/label pills (2 per line, max 4), visible Cleanup phase reporting, and
  the row-layout fix over the shared `.fleet-pack button` tokens.
- The core `pack_authoring_guide` tool is split into independently fetchable
  named sections with a compact index (#207).

### Fixed

- `github-issues` packaging regression: a dangling `commitGraph` import broke
  the panel module load after the graph experiment was reverted (v1.10.6/1.10.7).

## [1.2.3] - 2026-12-28

### Added

- `fleet-watcher` pack v2.0.0 (evolved from `fleet-proactive-ops`, #197): the Jev log
  watcher now reviews any configured external line stream (`streamCommand`
  setting, spawned and judged line by line with bounded restart backoff) instead
  of only its built-in mock stream. Jev questions, provider/model selection,
  thresholds (`incidentThreshold`, `suspiciousThreshold`, `windowMs`,
  `backlogMs`, `jevConcurrency`), the incident playbook and a hard incident-agent
  tool allowlist are agent-editable pack settings, validated before they apply.
  A changed stream command is stored as a pending edit that only a human
  decision (`POST /v1/watcher/settings/pending/decision`) can take effect and
  re-arm the stream. Threshold crossings open a durable ownerless incident agent
  together with the incident record, deduplicated by fingerprint.
- `github-issues` pack inspector panel (#201, pack v1.9.x): a GitHub tab in the
  Fleet inspector with repository title/description, at-a-glance counts
  (issues open/closed, PRs draft/ready-to-review/closed), the last five commits
  with links, browsable issues and pull requests with detail views and
  commenting directly from Fleet. Backed by exposed session documents refreshed
  by new pack jobs (`github-refresh`, `github-detail`, `github-comment`), with
  `github-issue-create-implement` chaining the issue-creation flow into the
  issue implementer automatically once the issue receipt is confirmed. The
  panel auto-loads on open, shows spinner loading states, and resolves the
  repository from the agent checkout origin (`auto` default) with a
  meall-tech/fleet fallback.

### Removed

- The standalone `apps/proactive-dpi-demo` demo and every reference to it
  (family-pin whitelist, deployment-source inputs, provisioning paths,
  Dockerfiles, README/docs tables) (#197).

### Changed

- `fleet-proactive-ops` is renamed to `fleet-watcher` (pack id, bundle,
  scripts, tests, docs, #197); watcher file tools are unblocked under the
  allowlist gate and identical stream lines are counted per occurrence.
- Watcher pack CI (#198/#197): the watcher pack test job installs fleet-sdk
  dependencies so the backend-entry import test resolves.

### Untracked-in-changelog 1.2-train items

The core pack bundle (`packs/bundle.json`, #154), the installable
`fleet-agent-safety` pack and the `github-issues` pack move from
`.fleet/github-issues` to `packs/github-issues` shipped with the 1.2.0–1.2.2
releases; they were documented in those releases' notes instead of here.

## [1.2.0] - 2026-12-20

Covered by the curated GitHub release notes for v1.2.0, v1.2.1 and v1.2.2
(single-binary distribution, installer and release pipeline, service
semantics, Web UI/TUI fixes, pack upgrade drain/rollback and hot-refresh
semantics); not separately cut in this file.

## [1.0.0] - 2026-12-11

First source-available release: **free for noncommercial use** under the
[PolyForm Noncommercial 1.0.0](LICENSE). Fleet is distributed as
source-available, not open source.

### Added

- Root `LICENSE` (PolyForm Noncommercial 1.0.0, licensor MeAll Technologies).
- `CONTRIBUTING.md`, `SECURITY.md`, and a GitHub Actions CI workflow
  (`.github/workflows/ci.yml`) running the per-component checks.
- `.agents/worklog/` archive of historical agent work products with an index.
- `.agents/README.md` and `.agents/install-configure-debug.md`: AI-agent
  guides and an install/configure/debug runbook.
- macOS full install: `./fleet install all` now works on macOS via launchd
  (per-user LaunchAgents, no sudo), alongside Linux with systemd; the Web UI
  hub uses the new `apps/fleet-web/deploy/fleet-ui.plist` template.
- `scripts/check-launcher-services.mjs`: non-browser regression checks for
  both service-manager paths of the launcher.

### Changed

- Repository hygiene: untracked the built root `dist/` pack output (rebuild
  from source), removed stale issue verification documents from `docs/`, and
  relocated root `ISSUE-*` work products to `.agents/worklog/`.
- Also untracked `apps/fleet-web/apps/fleet-web-fe/dist/` (ignored;
  `apps/fleet-web/apps/fleet-web-fe/public/` remains the tracked source).
- README overhauled for the public 1.0: table of contents, requirements and
  OS matrix, `install all`, command/configuration reference, four example
  topologies, pack-system section, and an updated repository layout.
- Node.js target unified to **26.13.1 LTS** across `.nvmrc`,
  `apps/fleet-backend/package.json`, `README.md`,
  `docs/install-and-upgrade.md`, and `apps/fleet-sdk/README.md`
  (compatibility minimum remains 22.19).
- `.fleet/github-issues` pack tests resolve package paths relative to the
  repository instead of a hardcoded local path.

### Security

- Added a responsible-disclosure policy in `SECURITY.md`
  (contact: mailto:mail@meall.tech).
