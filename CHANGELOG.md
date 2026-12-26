# Changelog

All notable changes to MeAll Fleet are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- `fleet-watcher` pack v2.0.0 (evolved from `fleet-proactive-ops`): the Jev log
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

### Removed

- The standalone `apps/proactive-dpi-demo` demo and every reference to it
  (family-pin whitelist, deployment-source inputs, provisioning paths,
  Dockerfiles, README/docs tables).

### Added

- Core pack bundle (#154): `packs/bundle.json` defines the five core packs
  (`fleet-agent-safety`, `fleet-project-github-issues`, `fleet-kanban`,
  `fleet-browser`, `fleet-proactive-ops`). `./fleet setup packs` builds every
  bundle archive into `dist/`; `./fleet install all` and device provisioning
  install them **inactive**, and `./fleet core pack bundle-install TARGET`
  installs a rebuilt bundle on an existing core without replacing operator
  installs. The Extend panel marks bundled packs and keeps enabling a
  deliberate per-device/agent choice.
- New `fleet-kanban` pack: shared Kanban board panel and optional agent
  extension (`kanban_list/add/move/update/remove`) over a pack-private board.
- The repo-local GitHub issues workflow pack moved from `.fleet/github-issues`
  to `packs/github-issues` and now ships as part of the core bundle.

### Changed

- `fleet-agent-safety` is a real installable pack (`packs/agent-safety`, built with
  `npm run pack:agent-safety`) instead of a compiled core special case: the hardcoded
  `PACKS` entry, `ADDON_INFO` metadata and the `builtIn` merges/guards are gone, and
  agent-scope packs load their backend runtime on installation with per-agent selection.
  It is now a normal bundled archive pack, installed inactive like the other four
  bundle members.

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
