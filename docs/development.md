# Development and contribution

Install the components you change, run their checks, and exercise the affected client/core boundary. The SDK is consumed directly from source; it is not a published npm package.

## Prerequisites and platform boundaries

Use Node.js **26.13.1 LTS** and npm. The pin is `apps/fleet-backend/.nvmrc`, not a root `.nvmrc`; backend compatibility starts at 22.19.

The launcher is POSIX shell. Full local installation supports Linux (systemd) and macOS (launchd, without sudo). Docker workflows need Docker Engine. SSH deployment needs rsync and host access appropriate for the service manager. See [installation](install-and-upgrade.md) rather than treating a component build as a platform installer.

## Repository map

| Path | Responsibility |
|---|---|
| `fleet` | Product launcher and local hub lifecycle |
| `apps/fleet-backend/` | Core API, durable state, tools, providers/auth |
| `apps/fleet-sdk/src/` | Shared wire types, client and browser-safe helpers |
| `apps/fleet-sdk/src/node/` | Registry, config, deployment drivers, subprocess/transfer tools |
| `apps/fleet-sdk/scripts/` | Device, core, and network command entrypoints |
| `apps/fleet-web/apps/fleet-web-hub/` | Express hub, monitoring, proxy, stream multiplexing |
| `apps/fleet-web/apps/fleet-web-fe/` | Vue/Vite frontend and pack UI runtime |
| `apps/fleet-tui/` | Terminal client and smoke harness |
| `packs/` | Shipped pack sources |
| `vendor/tuxee/` | Vendored desktop source, licenses, notices |

## Install dependencies and run checks

Run from the repository root. Install the SDK and pack-source dependencies before checking their backend consumers:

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

Backend/SDK/TUI checks use TypeScript; tests use Node's test runner through `tsx`. The Web build type-checks both Vue and hub code before building Vite assets. Web also has `npm --prefix apps/fleet-web run lint` and `run fmt`; formatting rewrites files.

There is no root test script. Choose checks for changed components and their shared consumers.

### TypeScript 7 and Vue tooling

Plain TypeScript checks use the native TypeScript 7 compiler. Vue's checker still needs the JavaScript compiler API, which TypeScript 7.0 does not provide.

The Web UI and reference demo therefore use Microsoft's supported side-by-side setup: `@typescript/native` aliases the stable TypeScript 7 package and provides `tsc`; `typescript` aliases `@typescript/typescript6` and supplies the API used by `vue-tsc`. Both are pinned in their lockfiles. Do not remove the compatibility package or bypass peer checks with `--force`.

See [TypeScript's side-by-side installation guidance](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6-0).

### Pi 1.6 integration

Fleet keeps its v1 HTTP/SSE API while using Pi 1.6 internally:

| Upstream capability | Fleet integration |
|---|---|
| Conversation turn limits and continuation | Configure `maxTurns`; continue an unanswered run without inserting another user message. Web and TUI controls require the core's advertised capability. |
| Live run and compaction failures | Clients show the recorded failure instead of treating every stopped run as a successful answer. |
| Parked and nested tools | Tool progress distinguishes running, sleeping, waiting and completed calls; nested calls retain their parent and result summary. |
| Immutable conversation watches | An initial active transcript is followed by incremental events. A lost window or context-head change resynchronizes the transcript. |
| Durable task and document versions | Task identities and checkpoints survive host restarts. New document definitions declare `checkpointWhen`; waits must persist their next phase before yielding. |
| Extension hooks and tool execution | Packs contribute Pi `Extension` objects and task definitions through the existing reviewed-pack boundary. Upstream hooks do not bypass Fleet's activation, read-only or drain policies. |

This is the storage engine Fleet v1 ships on; there is no legacy Pi storage migration step in installs or upgrades.

## GitHub issue and PR workflow pack

The repo-local [GitHub workflow pack README](https://github.com/meall-tech/fleet/blob/main/packs/github-issues/README.md)
covers both jobs, credential-free build and validation checks, and manual review
before installation and explicit activation.

## Run a core locally

After backend dependencies are installed:

```sh
npm --prefix apps/fleet-backend run token
npm --prefix apps/fleet-backend start
```

The token command creates/reuses the configured env-file token and **prints it**. Do not publish its output. A manual backend defaults to OpenRouter; use `FLEET_PROVIDER=faux npm --prefix apps/fleet-backend start` for a no-provider test core instead of the second command above.

An installed core may already occupy port 4780 or own the same data directory. Use a separate `FLEET_HOME` and port for an independent development instance; do not run two backends over one core's state. See [configuration](configuration.md) and [core/API](core-api.md).

## Disposable local core for end-to-end checks

`scripts/e2e-local-core.mjs` runs a throwaway core on a free port with its own temporary `FLEET_HOME`, data directory and workspace, then deletes that state. It needs no Docker, no provider credentials and no GitHub access:

```sh
node scripts/e2e-local-core.mjs --pack packs/github-issues/dist/fleet-project-github-issues-1.1.1.zip
node scripts/e2e-local-core.mjs --pack <zip> --job github-issue-create --fixture receipt
node scripts/e2e-local-core.mjs --pack <zip> --job github-issue-implement --git-fixture --issue 5
```

A run installs the exact archive (asserting its SHA256), activates it, creates sessions before and after activation, executes the requested job, restarts the core to check session and activation recovery, deactivates it, restarts again while drained, and shuts down cleanly. `gh` is replaced by a fixture stub and `git` transfers are redirected to a local bare repository, so no external write can leave the machine. Add `--keep` to inspect the temporary state or `--debug` to print job and worker entries.

This complements rather than replaces the Docker-isolated validator: it exercises real job bodies, phases and restart behaviour, while candidate code still runs with the developer's privileges. The browser pack, Docker devices, the Tuxee desktop and the validator's separate identity remain Docker-only checks.

## Run clients during development

In separate terminals from the repository root:

```sh
# Hub with Vite middleware, default port 4781 when started directly
npm --prefix apps/fleet-web run dev
```

```sh
# Terminal client options
npm --prefix apps/fleet-tui start -- --help
```

The launcher `./fleet ui` uses port 14781 by default, unlike the direct npm Web commands. The browser hub can attach existing cores and perform supported Docker/exe.dev provisioning when the source build inputs are available; local/SSH source deployments use network YAML/SDK tools.

### TUI integration smoke

With backend and TUI dependencies installed, plus `tmux`, `curl`, and OpenSSL:

```sh
apps/fleet-tui/tests/smoke.sh faux
```

This launches an isolated faux backend, drives the TUI in tmux, and builds/installs the Fleet Watcher pack. It writes generated pack output under `dist/`.

The alternative `tests/smoke.sh DEVICE` uses a real registered core/model, creates a session, sends prompts, and runs a shell tool. It is not read-only and may incur provider costs. Its cleanup attempts an archive through a hub hardcoded at `localhost:4781`; do not assume it cleans up a launcher-port or remote-hub session.

## Documentation

The site uses **Zensical** with `mkdocs.yml`. No global MkDocs install is needed.

```sh
./fleet install docs
./fleet docs --check
```

`--check` performs a strict Zensical build, then checks generated links/fragments/assets, navigation coverage, and shell example syntax. It does not execute examples or prove remote provisioning works.

Preview with `./fleet docs`; options such as `--dev-addr 127.0.0.1:8001` pass to `zensical serve`. Generated `.venv-docs/`, `site/`, and `.cache/` are local artifacts, not documentation sources.

## Local integration workflow

1. Read the component implementation, nearby tests, and shared SDK types before changing a contract.
2. Update behavior, affected callers, tests, and docs together.
3. Run narrow checks first, then affected component checks before handoff.
4. For API changes, exercise backend plus Web/TUI/SDK consumers. Use the [v1 API](api-reference.md) rather than a second client-specific contract.
5. For deployment changes, use an explicitly selected test device. `device add` safe attach must not become a deployment; URL devices must remain externally managed.

Keep core ownership of credentials, workspace, and durable execution. Preserve request-id/idempotency behavior and state compatibility. Packs require review and explicit activation; never auto-load agent-generated code. See [pack trust boundaries](packs.md).

## Docker and Tuxee image development

`apps/fleet-backend/Dockerfile.tuxee` builds Fleet core/SDK, vendored Tuxee frontend/backend/native keeper, and Chromium. It also overlays the GUI and audio binaries built by the vendored, checksum-pinned scripts; changing a source version must change the resulting runtime, not just an unused Docker stage. Inspect that file, `apps/fleet-backend/docker/fleet-init.sh`, SDK Docker driver, and vendored initialization code together when changing startup.

Keep the two published services distinct: core API on container 4780, desktop HTTP on 80. Preserve loopback publication and the five named volumes across normal recreation. Test image/lifecycle changes only against an intended sandbox; a successful TypeScript check does not prove the Docker image boots.

Run desktop Go tests in the build environment, which includes the embedded native keeper and PAM headers:

```sh
docker build -f apps/fleet-backend/Dockerfile.tuxee --target tuxee-backend -t fleet-desktop-build:test .
docker run --rm -e USER=root -e LC_ALL=C.UTF-8 --entrypoint /usr/local/go/bin/go fleet-desktop-build:test test ./...
```

This container is disposable and mounts no core data. `USER` supplies the keeper fixture's account; the UTF-8 locale keeps Unicode prompt tests independent of the host shell environment.

## AI agent guides

Orientation and runbooks written for AI agents operating on this repository
live in `.agents/`: a directory purpose note (`README.md`), the install,
configuration, and debugging runbook (`install-configure-debug.md`), and the
dated work products under `.agents/worklog/` (indexed in that directory's
README). These are plain repository files (`install-configure-debug.md` is
the install/configure/debug runbook, e.g. `.agents/install-configure-debug.md`), not part of the built docs site;
keep them consistent with `docs/`, which stays authoritative.

## Release and distribution limits

Fleet distributes compiled Linux/macOS x64/arm64 binaries and `get-fleet.sh` through GitHub releases. The operator path needs no Node/npm or checkout; see [installation](install-and-upgrade.md). Source deployment remains a separate developer workflow: `./fleet device update` deploys the selected checkout, not a release download. Windows packaging and a published SDK package are not provided. Network bundles move connection definitions/tokens, not core data.

Preserve vendored Tuxee license/attribution/third-party notices. Do not commit network YAML, credential databases, backend env files, tokens, or secret-bearing exports. See [security](security.md) for operational boundaries.
