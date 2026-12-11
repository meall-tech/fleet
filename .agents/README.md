# AI agent guides

This directory holds orientation and runbook material written for AI agents
operating on this repository — instructions and work products that assume a
terminal, a source checkout, and the `./fleet` launcher rather than a web
browser.

## Contents

- [`worklog/`](worklog/README.md) — dated implementation work products and
  verification records from agent runs, indexed in its README.
- [`install-configure-debug.md`](install-configure-debug.md) — one-stop runbook
  for installing, configuring, and debugging Fleet: failure modes, log
  locations, health checks, provider authentication, device attach, Docker
  sandbox debugging, and systemd/launchd service troubleshooting.

## Conventions

- Guides here summarize and link to the operator documentation under `docs/`;
  when a guide and `docs/` disagree, `docs/` wins and the guide should be
  updated.
- Never record secrets, tokens, or private host details in this directory.
  Redact local paths in anything archived into `worklog/`.
- Keep `worklog/README.md`'s index current when adding worklog entries.
