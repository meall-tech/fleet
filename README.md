# MeAll Fleet

MeAll Fleet is a distributed harness for durable agents. Install a Fleet core where work should run, then connect independent Web and TUI clients to one or more cores. A core owns its sessions, SQLite state, provider credentials, tools, and workspace; clients are views and controllers, not the workload host.

```mermaid
flowchart LR
  Web[Web UI hub] -->|HTTP + SSE| CoreA[Fleet core · workstation]
  TUI[Fleet TUI] -->|HTTP + SSE| CoreA
  Web -->|HTTP + SSE| CoreB[Fleet core · Docker / remote host]
  CoreB -->|persistent storage| Workspace[Workspace and agent state]
```

The repository is private and source-distributed. It currently has a shell launcher rather than platform-native installers. Runtime support is Linux-first; SSH deployment supports systemd Linux and launchd macOS hosts. Windows packaging is not provided. The repository has no root product license yet; vendored Tuxee and other third-party license notices are retained in `vendor/tuxee/`.

## Components

- **Core** — Node.js backend hosting pi-durable sessions, agents, tasks, provider credentials, and workspace tools.
- **Web UI** — a local hub that presents a shared device registry and connects to multiple cores. It does not need a local core.
- **TUI** — a terminal client that connects directly to a selected core. Running it without a device opens the device picker.
- **Network CLI** — `./fleet device` provisions, attaches to, updates, and removes device entries; `./fleet network` exports and imports encrypted network bundles.
- **Docker sandbox** — a Fleet core inside the vendored, MeAll-branded Tuxee desktop image, with Chromium preinstalled. It publishes the API and desktop UI on separate local ports and keeps Fleet data, workspace, and desktop state in persistent volumes. Chromium adds substantial image size (about 725 MB installed on Debian Trixie).

Supported device kinds: `local`, `ssh`, `exe-dev`, `docker`, and `url`. New local, SSH, exe.dev, and Docker devices are provisioned and started by Fleet. A URL device attaches to an already-running core; Fleet does not install or update URL-only devices.

## Reviewed extension packs

Packs are versioned ZIP archives with `fleet-pack.json`, optional backend code, UI code, and assets. Install stores an archive inactive; inspect the local ZIP/source first, then explicitly activate it. Activation executes the pack's backend module with the core's process privileges and loads its UI module in the Fleet Web UI origin with the user's browser privileges. This is a deliberate trust boundary: only activate code you reviewed and trust. Fleet never loads agent-generated code automatically.

Active packs can add backend routes and dynamically loaded Web Components or transcript renderers. The Web UI does not need rebuilding when a pack is installed. Deactivation stops backend services and removes their UI panels on refresh; already-loaded browser modules cannot be revoked from an open tab, so refresh after deactivation.

Build and install Proactive Ops:

```sh
(cd apps/fleet-backend && npm run pack:proactive)
./fleet core pack list trashcan
./fleet core pack install trashcan dist/fleet-proactive-ops.zip
# Review the archive and returned manifest before activation.
./fleet core pack activate trashcan fleet-proactive-ops
./fleet core pack deactivate trashcan fleet-proactive-ops
./fleet core pack uninstall trashcan fleet-proactive-ops
```

The archive includes its backend implementation, dynamic Web UI dashboard and incident-review/approval renderer, and mock repository template. Proactive Ops analyzes demo/mock logs and simulates rollout only.
## Requirements

- Node.js 24 (backend requires Node.js 22.19 or newer) and npm.
- Linux/macOS shell for `./fleet`; the launcher is a POSIX shell script.
- SSH access and a compatible service manager for SSH provisioning.
- Docker Engine for managed Docker sandboxes.
- `curl` for the local launcher and service utilities. Tailscale or another private network is recommended for remote cores.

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

Install the hub as a user systemd service on Linux with `./fleet service install`, then start it with `./fleet service start`. `./fleet service status|stop|restart` manages that service; `./fleet service uninstall` removes the unit without deleting Fleet data.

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

## Development and verification

Each component is independently installable. Install its dependencies in the component directory, then use its scripts:

```sh
cd apps/fleet-backend && npm ci && npm test && npm run check
cd apps/fleet-sdk && npm ci && npm test && npm run check
cd apps/fleet-tui && npm ci && npm test && npm run check
cd apps/fleet-web && npm ci && npm test && npm run build
```

The Tuxee source is vendored under `vendor/tuxee/`; its upstream attribution, license, and third-party notices are retained. The Docker core build is `apps/fleet-backend/Dockerfile.tuxee`.

## Repository layout

```text
apps/fleet-backend/   Fleet core API and durable harness
apps/fleet-sdk/       shared client, network registry, and device tooling
apps/fleet-tui/       terminal client
apps/fleet-web/       Web UI hub and client
vendor/tuxee/         branded Tuxee source and license notices
fleet                 product launcher
```
