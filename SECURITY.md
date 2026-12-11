# Security Policy

## Reporting a vulnerability

Do **not** open a public GitHub issue for security problems.

Email **mailto:mail@meall.tech** with:

- A description of the issue and its impact.
- Steps to reproduce, including affected versions/commits.
- Any proof-of-concept code (as an attachment, not pasted into email bodies).

You will receive an acknowledgment within 5 business days. We ask for a
coordinated disclosure window of up to 90 days before public disclosure;
we will credit reporters by name in release notes unless you prefer to
remain anonymous.

## Scope

- The Fleet core backend, SDK, Web UI hub, TUI, and network tooling in `apps/`.
- The pack system, including pack installation, validation, and the review
  workflow.
- `./fleet` provisioning, SSH deployment, and Docker sandbox handling.

Out of scope: the vendored Tuxee source (report upstream issues to the
upstream project unless the bug is introduced by Fleet's vendoring), issues
requiring a compromised host, and social engineering of users.

## Supported versions

Only the latest release line receives security fixes.

## Licensing note

MeAll Fleet is source-available, free for noncommercial use under the
[PolyForm Noncommercial 1.0.0](LICENSE). Commercial licensing contact:
mailto:mail@meall.tech.
