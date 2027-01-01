# Contributing to MeAll Fleet

Operator installation uses the release binary and [one-command installer](docs/install-and-upgrade.md). This guide is for **source-checkout development**; its `./fleet`, Node/npm, and docs-build requirements are not base-runtime prerequisites.

Thanks for your interest in contributing. MeAll Fleet is source-available,
free for noncommercial use under the [PolyForm Noncommercial 1.0.0](LICENSE).
Contributions are accepted on the same terms; by opening a pull request you
agree that your contribution is licensed to MeAll Technologies and all users
under the project license.

## Getting started

Fleet runs from a source checkout. You need **Node.js 26.13.1 LTS** (pinned in
`apps/fleet-backend/.nvmrc`; the backend compatibility minimum is 22.19),
npm, a Linux/macOS shell, and `curl`. See [docs/install-and-upgrade.md](docs/install-and-upgrade.md)
for the full install.

## Install dependencies and run checks

Run from the repository root. Install the SDK and pack-source dependencies
before checking their backend consumers:

```sh
npm --prefix apps/fleet-sdk ci
npm --prefix apps/fleet-backend ci
npm --prefix packs/browser ci
npm --prefix packs/watcher ci
npm --prefix apps/fleet-browser-bridge ci
npm --prefix apps/fleet-tui ci
npm --prefix apps/fleet-web ci

npm --prefix apps/fleet-sdk run check
npm --prefix apps/fleet-sdk test
npm --prefix apps/fleet-backend run check
npm --prefix apps/fleet-backend test
npm --prefix apps/fleet-browser-bridge run check
npm --prefix apps/fleet-browser-bridge test
npm --prefix apps/fleet-tui run check
npm --prefix apps/fleet-tui test
npm --prefix apps/fleet-web test
npm --prefix apps/fleet-web run build
```

There is no root test script: choose checks for the components you changed and
their shared consumers. Backend/SDK/TUI checks use TypeScript; tests use Node's
test runner through `tsx`. The Web build type-checks Vue and hub code before
building Vite assets. Web also has `npm --prefix apps/fleet-web run lint` and
`run fmt` (formatting rewrites files).

## Documentation

Serve the docs site locally (Zensical) with:

```sh
./fleet docs            # serve at http://127.0.0.1:8000
./fleet docs --check    # strict build plus docs consistency checks
```

Add new pages to the `nav` in `mkdocs.yml`; `scripts/check-docs.py` enforces
link and shell-example consistency.

## Pull requests

- Keep each PR focused on one change; keep the repo green at every commit.
- Add or update tests that exercise the behavior you changed. Prefer
  production code via non-browser harnesses; browser suites are not required
  for review, and existing browser tests must stay intact.
- Use the exact terminology for licensing: Fleet is **source-available, free
  for noncommercial use** — not open source.
- Do not commit built output (root `dist/` is ignored and rebuilt from
  source), credentials, or machine-local paths.

## Reporting bugs and security issues

Open a GitHub issue for bugs and feature requests. For security issues follow
[SECURITY.md](SECURITY.md) — please do not open public issues for them.
Commercial licensing questions: mailto:mail@meall.tech.
