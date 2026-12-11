# Changelog

All notable changes to MeAll Fleet are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.0.0] - 2026-12-11

First source-available release: **free for noncommercial use** under the
[PolyForm Noncommercial 1.0.0](LICENSE). Fleet is distributed as
source-available, not open source.

### Added

- Root `LICENSE` (PolyForm Noncommercial 1.0.0, licensor MeAll Technologies).
- `CONTRIBUTING.md`, `SECURITY.md`, and a GitHub Actions CI workflow
  (`.github/workflows/ci.yml`) running the per-component checks.
- `.agents/worklog/` archive of historical agent work products with an index.

### Changed

- Repository hygiene: untracked the built root `dist/` pack output (rebuild
  from source), removed stale issue verification documents from `docs/`, and
  relocated root `ISSUE-*` work products to `.agents/worklog/`.
- Node.js target unified to **26.13.1 LTS** across `.nvmrc`,
  `apps/fleet-backend/package.json`, `README.md`,
  `docs/install-and-upgrade.md`, and `apps/fleet-sdk/README.md`
  (compatibility minimum remains 22.19).
- `.fleet/github-issues` pack tests resolve package paths relative to the
  repository instead of a hardcoded local path.

### Security

- Added a responsible-disclosure policy in `SECURITY.md`
  (contact: mailto:mail@meall.tech).
