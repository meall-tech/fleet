# MeAll Fleet

MeAll Fleet is a distributed harness for durable agents. Install a Fleet core where work should run, then connect independent Web and TUI clients to one or more cores. A core owns its sessions, SQLite state, provider credentials, tools, and workspace; clients are views and controllers, not the workload host.

```mermaid
flowchart LR
  Web[Web UI hub] -->|HTTP + SSE| CoreA[Fleet core · workstation]
  TUI[Fleet TUI] -->|HTTP + SSE| CoreA
  Web -->|HTTP + SSE| CoreB[Fleet core · Docker / remote host]
  CoreB -->|persistent storage| Workspace[Workspace and agent state]
```

Fleet ships as a self-contained Linux/macOS executable with embedded Web UI, TUI, core packs, and deployment tools. Source development uses the separate `./fleet` POSIX launcher.

## Contents

- [What Fleet is](#what-fleet-is)
- [Licensing](#licensing)
- [Requirements](#requirements)
- [Install](#install)
- [Quick start](#quick-start)
- [Command reference](#command-reference)
- [Configuration reference](#configuration-reference)
- [Example topologies](#example-topologies)
- [Packs](#packs)
- [Development and verification](#development-and-verification)
- [Repository layout](#repository-layout)

## What Fleet is

- **Core** — a Node.js backend hosting pi-durable sessions, agents, tasks, provider credentials, coding tools, App State, durable jobs, history search, and orchestration. State, jobs, history, and orchestration are core capabilities, not optional extensions.
- **Web UI** — a local hub that presents a shared device registry and connects to multiple cores. It does not need a local core.
- **TUI** — a terminal client that connects directly to a selected core; without a device it opens the device picker.
- **Network CLI** — `./fleet device` provisions, attaches to, updates, and removes device entries; `./fleet network` exports and imports encrypted network bundles.
- **Docker sandbox** — a Fleet core inside the vendored, MeAll-branded Tuxee desktop image with Chromium preinstalled, publishing the API and desktop UI on separate local ports with persistent volumes.

Supported device kinds: `local`, `ssh`, `exe-dev`, `docker`, and `url`. New local, SSH, exe.dev, and Docker devices are provisioned and started by Fleet. A URL device attaches to an already-running core; Fleet does not install or update URL-only devices.

## Licensing

MeAll Fleet is **source-available, free for noncommercial use**. The product is licensed under the [PolyForm Noncommercial 1.0.0](LICENSE): free for personal, educational, research, and internal-noncommercial use. Commercial use requires a separate license from MeAll Technologies; contact mailto:mail@meall.tech.

The vendored Tuxee source under `vendor/tuxee/` keeps its upstream MIT license and third-party notices (`vendor/tuxee/LICENSE`, `vendor/tuxee/THIRD_PARTY_NOTICES.md`, `vendor/tuxee/web/dist/licenses/`).

## Requirements

- **Release binary:** no Node.js, npm, or checkout required. Docker sandboxes need Docker Engine; SSH/exe.dev provisioning needs SSH/rsync and installs Node on the remote target. Agent jobs may need separately installed tools.
- **Source development: Node.js 26.13.1 LTS and npm**. The backend pins 26.13.1 in `apps/fleet-backend/.nvmrc`; its compatibility minimum remains Node.js 22.19.
- **Operating systems:**

| Platform | Full install (`./fleet install all`) | Component install | Managed SSH core targets |
| --- | --- | --- | --- |
| Linux with systemd | ✅ | ✅ | ✅ (systemd) |
| macOS | ✅ (launchd, per-user, no sudo) | ✅ | ✅ (launchd) |
| Linux without systemd | ❌ (clear error) | ✅ | ❌ |
| Windows | ❌ unsupported | ❌ | ❌ |

- `curl` for launcher and service utilities.
- SSH access for SSH provisioning; Docker Engine for managed Docker sandboxes.
- A private network such as Tailscale is recommended for remote cores.

## Install

No checkout, one command (user mode, single binary): the `get-fleet.sh` release
asset detects your OS/arch, verifies the checksum **before** running anything,
installs `~/.local/bin/fleet`, and hands off to `fleet install` (which sets
Fleet itself up — token, pack bundle, services):

```sh
curl -fsSL https://github.com/meall-tech/fleet/releases/latest/download/get-fleet.sh | sh
```

Flags: `--core-only` (skip the Web UI service), `--no-setup` (binary only),
`--help`. See [install-and-upgrade](docs/install-and-upgrade.md) for the manual
alternative and what `get-fleet.sh` bootstraps vs what `fleet install` does.

From a source checkout (developer mode), one command installs everything on
Linux with systemd or on macOS:

```sh
./fleet install all
./fleet install --name workstation   # explicit local core ID
```

This installs the shared SDK/network, Web UI, and TUI dependencies, builds the Web UI from source, creates or updates one local core, and installs and starts the Web UI service. The default core ID is `workstation`; a single existing local core is reused and **updated**, not duplicated. Conflicting IDs, multiple local cores, or a Web UI service owned by another checkout cause a refusal.

- **Linux:** both install as per-user systemd units (`meall-fleet-backend.service`, `meall-fleet-ui.service`) — no sudo.
- **macOS:** both install as per-user launchd agents (`~/Library/LaunchAgents/`), without sudo. See [install-and-upgrade](docs/install-and-upgrade.md), including `fleet migrate` to adopt a checkout-era install.

`./fleet install` is the same command; `all` is the explicit spelling.

Component-only setup:

```sh
./fleet install network # SDK command dependencies
./fleet install ui      # Web UI dependencies + build (updates an installed UI service instead)
./fleet install tui     # terminal client dependencies
./fleet install docs    # Zensical environment in .venv-docs (Python 3 + venv required)
./fleet install browser # optional browser companion bridge dependencies
```

`./fleet uninstall` removes the local core service/device entry, local Web UI service, installed component dependencies, and generated Web UI build. It preserves core data, provider credentials, Fleet network registry, and `fleet-network.yaml`; remote cores are not stopped or removed. `./fleet uninstall --purge` asks for explicit confirmation, then also deletes local Fleet data and this checkout's `fleet-network.yaml`. The source checkout and `.git` directory are retained. Exit any foreground UI or TUI process before uninstalling.

## Quick start

For a release-binary install:

```sh
fleet install
fleet provider login openrouter api_key
fleet service core restart
fleet tui local
```

`fleet install` registers the local core without overwriting conflicting registry identities or credentials. Device/network/core commands, pack building/validation and the browser companion are also available directly from the binary. See [CLI reference](docs/cli-reference.md) for external tool requirements.

For source-checkout development, from this repository root:

```sh
./fleet install all           # Linux with systemd, or macOS
# — or, component by component:
./fleet install network && ./fleet install ui && ./fleet install tui
./fleet device add local workstation

./fleet ui                    # hub in the foreground (skip if installed as a service)
./fleet status                # hub's live device view
./fleet tui                   # device picker; ./fleet tui workstation connects directly
```

Newly provisioned cores default to the test provider `faux`. Configure a real provider per core:

```sh
./fleet core login workstation anthropic   # provider login runs on the target core
./fleet core providers workstation
```

After pulling or editing code, update the core (this also refreshes this checkout's installed Web UI):

```sh
./fleet device update workstation
```

Serve the full manual at `http://127.0.0.1:8000/` with `./fleet docs`; validate it with `./fleet docs --check`.

## Command reference

Run `./fleet` from the repository root; `./fleet --help` prints the summary. [`docs/cli-reference.md`](docs/cli-reference.md) stays the exhaustive reference, including add/edit options, remove safety semantics, low-level SDK verbs, and per-kind behavior. File arguments are relative to your invocation directory.

| Command | Action |
|---|---|
| `install [all] [--name CORE]` | Full install: clients, one local core, Web UI service; Linux+systemd or macOS |
| `uninstall [--name CORE] [--purge]` | Remove local components; retain data unless confirmed purge |
| `setup ui\|tui\|network\|docs\|browser` | Install component dependencies; UI also builds; docs uses `.venv-docs` |
| `ui` | Run the Web UI hub in the foreground |
| `tui [device...]` | Open a device or chooser |
| `docs [OPTIONS]` / `docs --check` | Serve Zensical at `127.0.0.1:8000`; `--check` strict-builds and validates |
| `status [--json]` | Query the running hub, not cores directly |
| `device add local\|ssh\|exe-dev\|docker\|url NAME [options]` | Add a device (auto-provisions local/SSH/exe-dev/Docker) |
| `device update NAME` | Deploy this checkout to the device and restart the core |
| `device start NAME` | Run the kind's setup/start flow (not a read-only check) |
| `device edit NAME [options]` | Change `--url`, `--name`, `--ssh`, `--service`, `--docker-bind`, `--port`, `--desktop-port`, URL `--token-file` |
| `device remove NAME [--stop\|--uninstall\|--destroy] [--purge] [--yes]` | Detach, or stop/uninstall/destroy first; see remove-safety table in the CLI reference |
| `device ensure-local [--name NAME]` / `device remove-local [--name NAME] [--purge]` | Local-core helpers used by install/uninstall |
| `network export [FILE] [--passphrase-file FILE] [--force]` | Export an encrypted network bundle |
| `network import FILE [--passphrase-file FILE] [--keep-existing]` | Import and merge definitions/tokens |
| `core login TARGET PROVIDER [oauth\|api_key]` | Save credentials on the target core, set default, restart |
| `core providers TARGET [--json]` | List supported providers/methods and saved credentials |
| `core status TARGET` | Check a core's authenticated API |
| `core pack install\|list\|activate\|deactivate\|uninstall TARGET [FILE\|PACK_ID]` | Manage packs on a core |
| `core pack requests\|review\|approve\|decline TARGET [REQUEST_ID] [--sha256 HASH]` | Durable pack review/approval flow |
| `pack build DIR [--out ZIP] [--json]` | Bundle a pack archive |
| `pack validate ZIP [--runtime] [--json]` | Inspect an archive; optionally run the isolated Docker validator |
| `pack validator [--image NAME]` | Build the trusted validator image |
| `browser [OPTIONS]` | Run the opt-in authenticated browser companion bridge |
| `service install\|update\|start\|stop\|restart\|status\|uninstall` | Manage the local Web UI service (systemd user unit or launchd agent) |

Common flags: `--name` (core/device display name), `--purge` (also erase data), `--json` (machine-readable output), `--ssh user@host`, `--url`, `--token-file`, `--port`, and exe-dev sizing via `--cpu`, `--memory`, `--disk`.

## Configuration reference

Environment variables (hub/client):

| Variable | Meaning | Default |
| --- | --- | --- |
| `FLEET_HOME` | Client registry root; also the default home of a manually run backend | `${XDG_DATA_HOME:-~/.local/share}/meall-fleet` |
| `FLEET_NETWORK_FILE` | Explicit network YAML file | searched upward from the invocation dir |
| `FLEET_HUB_HOST` / `FLEET_HUB_PORT` | Hub bind address | `127.0.0.1:14781` (a bare npm-run Web app uses 4781) |
| `FLEET_URL`, `FLEET_TOKEN` | TUI direct endpoint and bearer token | — |
| `FLEET_DEVICE` | TUI default saved device | — |

`FLEET_HOME` contains the client registry (`network.sqlite`), and on macOS the hub LaunchAgent log (`ui.log`). Core data and provider credentials live on each core host under the device's `home_dir` (default `~/.local/share/meall-fleet`), holding `backend.env` (mode 600, with `FLEET_TOKEN`, `FLEET_PROVIDER`), `backend.log`, sessions, and packs. Docker sandboxes use named volumes instead.

`fleet-network.yaml` is created by device commands and kept private (Git-ignored): device definitions with kinds, URLs, SSH targets, service managers, `home_dir`, optional `icon` descriptors, `env`/`env_keys` backend environment merging, and defaults (`port: 4780`, `start_dirs`). Start from [`fleet-network.example.yaml`](fleet-network.example.yaml). Editing the file alone does not update a running core — use `./fleet device update`. Full field list: [`docs/configuration.md`](docs/configuration.md).

Backend runtime configuration lives in the core's environment file; `apps/fleet-backend/deploy/backend.env.example` documents its shape. The bundle produced by `network export` contains raw YAML and bearer tokens — keep it private; it is not a core backup.

## Example topologies

### Single workstation

Everything on one machine; the simplest setup.

```mermaid
flowchart LR
  Hub[Web UI hub<br/>127.0.0.1:14781] -->|HTTP + SSE| Core[Fleet core<br/>127.0.0.1:4780]
  TUI[Fleet TUI] -->|HTTP + SSE| Core
  Core --> State[(FLEET_HOME<br/>sessions · packs · credentials)]
```

`./fleet install all` sets this up end to end.

### Workstation + SSH worker + Docker sandbox

One client machine coordinating a remote Linux worker and a desktop-capable sandbox.

```mermaid
flowchart LR
  Hub[Web UI hub] -->|HTTP + SSE| Local[Fleet core<br/>workstation]
  Hub -->|HTTP + SSE| SSH[Fleet core<br/>worker · via SSH deploy<br/>systemd/launchd]
  Hub -->|HTTP + SSE| Docker[Tuxee sandbox<br/>Fleet core + Chromium]
  SSH -->|persistent storage| WS2[Worker workspace]
  Docker -->|named volumes| WS3[Sandbox workspace · desktop state]
```

```sh
./fleet device add local workstation
./fleet device add ssh worker --ssh user@host
./fleet device add docker sandbox
```

### Hub-only Web UI over a private network

Clients without a local core reach cores running on remote machines. Publish nothing publicly; keep cores on a private network such as Tailscale.

```mermaid
flowchart LR
  Hub[Web UI hub<br/>client machine · no core] -->|HTTP + SSE over<br/>Tailscale| A[Fleet core<br/>remote host A]
  Hub -->|HTTP + SSE over<br/>Tailscale| B[Fleet core<br/>remote host B]
  TUI[Fleet TUI] -->|HTTP + SSE| B
```

```sh
./fleet install network && ./fleet install ui && ./fleet install tui
./fleet device add ssh hostA --ssh user@hostA
./fleet device add ssh hostB --ssh user@hostB
```

### Attaching an already-running core by URL

A core you installed or run yourself, attached without Fleet managing it.

```mermaid
flowchart LR
  Hub[Web UI hub] -->|HTTP + SSE| Core[Running Fleet core<br/>https://fleet.internal:4780]
```

```sh
./fleet device add url staging --url https://fleet.internal:4780 --token-file staging-token
```

Fleet does not install, update, stop, or destroy URL devices. More workflows: [`docs/devices-and-network.md`](docs/devices-and-network.md).

## Packs

Packs are versioned ZIP archives with a `fleet-pack.json` manifest, optional backend code, UI code, and assets. Install stores an archive inactive; inspect it first, then explicitly activate it. Activation executes the pack's backend module with the core's process privileges and loads its UI module in the Fleet Web UI origin — a deliberate trust boundary: only activate code you reviewed and trust. Fleet never loads agent-generated code automatically. Activation is durable: install/activate/deactivate/uninstall survive core restarts, and deactivation stops new work while admitted work drains.

Core packs activate device-wide; built-in agent packs affect only the selected agent. Optional extensions live in **Extend** groups (for example **Fleet Agent Safety**); TUI `/packs` and `/extend` show the same grouped membership.

Build and validate without touching a daily-use core:

```sh
./fleet pack build DIR --out dist/fleet-my-pack.zip
./fleet pack validate dist/fleet-my-pack.zip --runtime   # optional isolated Docker validator
```

Install through the review/approval flow on a core:

```sh
./fleet core pack install sandbox dist/fleet-my-pack.zip
./fleet core pack review sandbox REQUEST_ID              # full archive hash, access, validation
./fleet core pack approve sandbox REQUEST_ID --sha256 HASH
./fleet core pack activate sandbox fleet-my-pack
```

The public, versioned Pack SDK adds routes, tools, durable definitions, and runtime Web Components without rebuilding Fleet Web, and can orchestrate task-owned subagents, persistent named agents, and independent sessions through the public orchestration SDK. The [Browser pack](docs/browser-pack.md) provides real Chromium tools with explicit companion pairing. Fleet Watcher (built with `(cd apps/fleet-backend && npm run pack:watcher)`) is the shipped example. See [`docs/packs.md`](docs/packs.md), [`docs/pack-development.md`](docs/pack-development.md), and [`docs/agent-authored-packs.md`](docs/agent-authored-packs.md).

## Development and verification

Each component is independently installable and testable. Install dependencies in the component directory, then use its scripts:

```sh
cd apps/fleet-backend && npm ci && npm test && npm run check
cd apps/fleet-sdk && npm ci && npm test && npm run check
cd apps/fleet-tui && npm ci && npm test && npm run check
cd apps/fleet-web && npm ci && npm test && npm run build
```

Repository-wide checks:

```sh
node scripts/check-repo-hygiene.mjs   # release-prep regression checks
./fleet docs --check                  # strict docs build + link/navigation/example checks
```

The Tuxee source is vendored under `vendor/tuxee/` with its upstream attribution, license, and third-party notices. The Docker core build is `apps/fleet-backend/Dockerfile.tuxee`. Docs development notes: [`docs/development.md`](docs/development.md); agent-oriented runbooks live in [`.agents/`](.agents/README.md).

## Repository layout

```text
apps/fleet-backend/   Fleet core API and durable harness
apps/fleet-sdk/       shared client, network registry, and device tooling
apps/fleet-tui/       terminal client
apps/fleet-web/       Web UI hub and client
packs/                shipped extension packs
docs/                 Fleet manual (built with Zensical)
scripts/              repository checks and tooling
vendor/tuxee/         branded Tuxee source and license notices
fleet                 product launcher
.agents/              AI-agent guides and worklog
.fleet/               Fleet-owned local runtime/workflow state (not product data)
```
