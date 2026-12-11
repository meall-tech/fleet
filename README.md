# MeAll Fleet

MeAll Fleet is a distributed harness for durable agents. Install a Fleet core where work should run, then connect independent Web and TUI clients to one or more cores. A core owns its sessions, SQLite state, provider credentials, tools, and workspace; clients are views and controllers, not the workload host.

```mermaid
flowchart LR
  Web[Web UI hub] -->|HTTP + SSE| CoreA[Fleet core · workstation]
  TUI[Fleet TUI] -->|HTTP + SSE| CoreA
  Web -->|HTTP + SSE| CoreB[Fleet core · Docker / remote host]
  CoreB -->|persistent storage| Workspace[Workspace and agent state]
```

The repository is source-available. It currently has a shell launcher rather than platform-native installers. Runtime support is Linux-first; SSH deployment supports systemd Linux and launchd macOS hosts. Windows packaging is not provided. Vendored Tuxee and other third-party license notices are retained in `vendor/tuxee/`; see [Licensing](#licensing).

## Components

- **Core** — Node.js backend hosting pi-durable sessions, agents, tasks, provider credentials, coding tools, App State, durable jobs, history search, and orchestration.
- **Web UI** — a local hub that presents a shared device registry and connects to multiple cores. It does not need a local core.
- **TUI** — a terminal client that connects directly to a selected core. Running it without a device opens the device picker.
- **Network CLI** — `./fleet device` provisions, attaches to, updates, and removes device entries; `./fleet network` exports and imports encrypted network bundles.
- **Docker sandbox** — a Fleet core inside the vendored, MeAll-branded Tuxee desktop image, with Chromium preinstalled. It publishes the API and desktop UI on separate local ports and keeps Fleet data, workspace, and desktop state in persistent volumes. Chromium adds substantial image size (about 725 MB installed on Debian Trixie).

Supported device kinds: `local`, `ssh`, `exe-dev`, `docker`, and `url`. New local, SSH, exe.dev, and Docker devices are provisioned and started by Fleet. A URL device attaches to an already-running core; Fleet does not install or update URL-only devices.

## Core capabilities and optional packs

State, jobs, history and orchestration are always core capabilities, not optional extensions. Run `/jobs` in the TUI or open **Tasks** in Fleet Web without activating a pack. Read-only filters and managed-agent restrictions still apply to the tools offered to a model.

**Extend** groups optional extensions inside their owning packs. Installed core packs activate device-wide; built-in agent packs affect only the selected agent. Optional **Fleet Agent Safety** contains independent prompt-guidance and Jev-review switches. Its group switch changes both members; all enabled is active, some enabled is partial, and none enabled is inactive. TUI `/packs` and `/extend` show the same grouped membership.

Packs are versioned ZIP archives with `fleet-pack.json`, optional backend code, UI code, and assets. Install stores an archive inactive; inspect the local ZIP/source first, then explicitly activate it. Activation executes the pack's backend module with the core's process privileges and loads its UI module in the Fleet Web UI origin with the user's browser privileges. This is a deliberate trust boundary: only activate code you reviewed and trust. Fleet never loads agent-generated code automatically.

The public, versioned Pack SDK adds routes, tools, durable definitions and runtime Web Components without rebuilding Fleet Web. Deactivation stops new work and retains recovery definitions/UI while admitted work drains. Already-loaded browser modules cannot be revoked; refresh after replacing a pack.

Build and install Proactive Ops:

```sh
(cd apps/fleet-backend && npm run pack:proactive)
./fleet core pack list sandbox
./fleet core pack install sandbox dist/fleet-proactive-ops.zip
# Review the archive and returned manifest before activation.
./fleet core pack activate sandbox fleet-proactive-ops
./fleet core pack deactivate sandbox fleet-proactive-ops
./fleet core pack uninstall sandbox fleet-proactive-ops
```

The archive includes its backend implementation, dynamic Web UI dashboard and incident-review/approval renderer, and mock repository template. Proactive Ops analyzes demo/mock logs and simulates rollout only.

Agents can read the shipped authoring guide, build and validate a ZIP, then post a hash-pinned review request in their conversation. The operator approves installation and exact per-agent extension selection; tools and paired instructions appear on the next turn. See [agent-authored packs](docs/agent-authored-packs.md) and [Pack SDK development](docs/pack-development.md).

Packs can orchestrate task-owned subagents, persistent named agents and independent sessions through the public SDK. Workers inherit the requesting agent's configuration; stable keys preserve child/session identity across retries and restarts. See the [orchestration cookbook](docs/pack-development.md#orchestrate-workers-and-independent-sessions) for messaging, cancellation, client navigation and external-write recovery.

The [Browser pack](docs/browser-pack.md) provides real Chromium tools, captures and explicit companion pairing. [Published files](docs/artifacts.md) travel from their core to Web/TUI clients through authenticated artifact streams instead of unusable local paths.
## Requirements

- Node.js 26.13.1 LTS and npm (backend compatibility minimum: Node.js 22.19; pinned in `apps/fleet-backend/.nvmrc`).
- Linux/macOS shell for `./fleet`; the launcher is a POSIX shell script.
- SSH access and a compatible service manager for SSH provisioning.
- Docker Engine for managed Docker sandboxes.
- `curl` for the local launcher and service utilities. Tailscale or another private network is recommended for remote cores.

## Install all local components

On Linux with systemd, `./fleet install` installs the shared SDK/network dependencies, Web UI, TUI, and one local core. It installs and starts the local core service and enables/starts the Web UI user service. The core is named `workstation` by default, reuses a single already-configured local core, or accepts an explicit name:

```sh
./fleet install
./fleet install --name workstation
```

`./fleet uninstall` removes the local core service/device entry, local Web UI service, installed component dependencies, and generated Web UI build. It preserves core data, provider credentials, Fleet network registry, and `fleet-network.yaml`; remote cores are not stopped or removed. `./fleet uninstall --purge` asks for explicit confirmation, then also deletes local Fleet data and this checkout's `fleet-network.yaml`. The source checkout and `.git` directory are retained. Exit any foreground UI or TUI process before uninstalling.

The local core service may request your sudo password during install or uninstall. Local component cleanup does not change services on SSH, Docker, exe.dev, or URL devices.

## Quick start

From this repository root:

```sh
./fleet setup network
./fleet setup ui
./fleet setup tui

# Add a core on this machine, or use `docker`, `ssh`, `exe-dev`, or `url`.
./fleet device add local workstation

# Start the local Web UI hub and clients.
./fleet ui
./fleet tui
```

The Web UI hub runs in the foreground. In another terminal, `./fleet tui` opens a device picker; `./fleet tui workstation` connects directly. The hub and TUI can be installed without a local core. `./fleet status` shows the hub's live view, and `./fleet status --json` returns machine-readable data. Start the hub before using those two status commands.

### Update a local core

`./fleet device add local workstation` installs a local core service that runs the backend directly from this checkout. After pulling or editing code, update it with:

```sh
./fleet device update workstation
```

This reinstalls backend dependencies, preserves the device token and core data, reinstalls/restarts the core service, and waits for it to become online. After any successful device update, Fleet also refreshes the Web UI if a service from this checkout is installed; it leaves a UI installed from a different checkout alone.


Install the hub as a user systemd service on Linux with `./fleet service install`, then start it with `./fleet service start`. `./fleet service update` reinstalls UI dependencies, rebuilds the app, and restarts it if active; an inactive service stays stopped. `./fleet service status|stop|restart` manages that service; `./fleet service uninstall` removes the unit without deleting Fleet data.

### Add a Docker sandbox

```sh
./fleet device add docker sandbox
```

The add command builds and starts the Tuxee-based image and reports the Fleet API and desktop URLs. The published ports bind to localhost by default. The first Tuxee root password is generated and printed in the container logs unless `ROOT_PASSWORD` or `ROOT_PASSWORD_FILE` is supplied. Change the password after first login. Browser processes run inside the container; do not publish the desktop or API ports to an untrusted network.

### Add a remote SSH core

```sh
./fleet device add ssh worker --ssh user@host
```

Fleet provisions Node, deploys the backend and SDK, writes a private backend environment file, and installs the host service. SSH targets need the privileges required for service installation. Existing responding cores are attached without redeploying or restarting by default; use Fleet's explicit update command to deploy this checkout. Details and options are in [`apps/fleet-sdk/README.md`](apps/fleet-sdk/README.md).

### Providers and credentials

Configure providers on each core, for example:

```sh
./fleet core login sandbox codex
./fleet core providers sandbox
```

Provider credentials are stored on their core, not in the clients or network registry. Encrypted network export/import transfers device definitions and bearer tokens; it does not transfer provider credentials, sessions, or workspace data. Keep `fleet-network.yaml`, backend environment files, auth databases, and exported bundles private.

## Local configuration and data

The client registry and hub state live under `${FLEET_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet}`. `fleet-network.yaml` is created locally by device commands and may contain hostnames, addresses, SSH targets, and token environment names; it is intentionally ignored by Git. Start with [`fleet-network.example.yaml`](fleet-network.example.yaml), then add devices with `./fleet device add ...`.

Core data and provider credentials remain on each core host. Docker sandboxes use named volumes so normal image updates preserve their data, workspace, Tuxee state, and root home. `./fleet device remove` detaches a device from this client's registry; use the explicit stop, uninstall, or destroy options when you intend to affect the remote core.

## Full documentation

The [Fleet manual](docs/index.md) covers setup, day-to-day use, device management, the API, and pack development. Serve it locally:

```sh
./fleet docs
```

Open **http://127.0.0.1:8000/**. First use installs Zensical in the checkout's `.venv-docs` environment. Python 3 with venv support is required.

```sh
./fleet docs --check
```

The check builds the site in strict mode, validates internal links and navigation, and syntax-checks shell examples without executing them. `./fleet setup docs` refreshes documentation dependencies. The site configuration is in [`mkdocs.yml`](mkdocs.yml); theme overrides are in `docs/stylesheets/fleet.css`.

## Development and verification

Each component is independently installable. Install its dependencies in the component directory, then use its scripts:

```sh
cd apps/fleet-backend && npm ci && npm test && npm run check
cd apps/fleet-sdk && npm ci && npm test && npm run check
cd apps/fleet-tui && npm ci && npm test && npm run check
cd apps/fleet-web && npm ci && npm test && npm run build
```

The Tuxee source is vendored under `vendor/tuxee/`; its upstream attribution, license, and third-party notices are retained. The Docker core build is `apps/fleet-backend/Dockerfile.tuxee`.

## Licensing

MeAll Fleet is **source-available, free for noncommercial use**. The product is licensed under the [PolyForm Noncommercial 1.0.0](LICENSE): free for personal, educational, research, and internal-noncommercial use. Commercial use requires a separate license from MeAll Technologies; contact mailto:mail@meall.tech.

The vendored Tuxee source under `vendor/tuxee/` keeps its upstream MIT license and third-party notices (`vendor/tuxee/LICENSE`, `vendor/tuxee/THIRD_PARTY_NOTICES.md`, `vendor/tuxee/web/dist/licenses/`).

## Repository layout

```text
apps/fleet-backend/   Fleet core API and durable harness
apps/fleet-sdk/       shared client, network registry, and device tooling
apps/fleet-tui/       terminal client
apps/fleet-web/       Web UI hub and client
vendor/tuxee/         branded Tuxee source and license notices
fleet                 product launcher
.agents/              agent worklog and work products
```
