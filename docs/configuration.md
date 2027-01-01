# Configuration and state

!!! note "Operator and source configuration"
    Release-binary users can use `fleet device` or **Network → Manage devices**. `./fleet` and `npm` examples retain the source workflow. `node` and `code_dir` configure source deployments, not the binary service; `env_keys` copies explicitly selected values from the network directory’s `.env` or the operator environment. See [installation](install-and-upgrade.md).

Use the Web UI or network CLI to manage connections. Configure provider credentials and runtime settings **on each core**, not in the browser or TUI.

## Local home and network registry

The client data root is:

```text
${FLEET_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet}
```

Its `network.sqlite` stores device definitions, bearer tokens, last-known device/tree state, and hub UI preferences. Web, TUI, and SDK tools share this registry on one machine.

Network tooling searches upward from the invocation directory for `fleet-network.yaml`. `FLEET_NETWORK_FILE` selects another file. The hub searches from its app directory at startup; TUI startup also syncs a found file. Restart the hub after YAML changes to reseed its definitions.

Config sync upserts YAML devices and removes registry entries previously sourced from YAML when their IDs disappear. TUI-saved URL entries are retained separately. The Web UI can attach existing cores and provision Docker or exe.dev devices.

## Network YAML

For example, an SSH core with a non-default data home and default provider:

```yaml
defaults:
  node: 26.13.1  # matches the built-in default; override explicitly when a core must pin a different Node version
  port: 4780
  start_dirs: ["~/fleet-work"]
devices:
  worker:
    kind: ssh
    ssh: operator@worker.example
    service: systemd
    url: http://worker.example:4780
    code_dir: ~/fleet
    home_dir: ~/.local/share/fleet-worker
    env:
      FLEET_PROVIDER: openrouter
```

Deploying this definition writes the core environment and service. Editing the file alone does not update the running core; use `./fleet device update worker` intentionally.

| Field | Meaning/default |
|---|---|
| `kind` | `local`, `ssh`, `exe-dev`, `docker`, or `url` |
| `name` | Client display name; defaults to ID |
| `url` | Client API endpoint; local/Docker/exe.dev have derived defaults |
| `port`, `host` | Core listener; 4780, loopback for local and `0.0.0.0` otherwise |
| `node` | nvm Node version; 26.13.1 by default |
| `code_dir` | Remote source deployment directory; `~/fleet` |
| `home_dir` | Managed core `FLEET_HOME`; `~/.local/share/meall-fleet` |
| `service` | `systemd` or `launchd`; required for SSH, default systemd for exe.dev |
| `start_dirs` | Session start directories; `["~/fleet-work"]` |
| `env` | Literal backend environment; device values merge over `defaults.env` |
| `env_keys` | Explicit environment names to copy from checkout `.env`, then caller environment |
| `token_env` | URL device token environment-variable name |
| `docker_bind`, `desktop_port` | Docker host publication address/desktop port |
| `vm`, `create` | exe.dev VM name and creation CPU/memory/disk settings |
| `icon` | Optional machine icon descriptor rendered in the Web UI; see below |

### Machine icon descriptors

Every machine can carry an `icon` descriptor in `fleet-network.yaml`, chosen when attaching or provisioning a device from the Web UI, or changed later from the management dialog's “Change a device's icon” form. The descriptor is one lucide icon name (the same set the Web UI uses) plus two special marks:

| Descriptor | Suits |
|---|---|
| `laptop` | The machine you work on directly (the default for `local` devices) |
| `server` | A headless rack or VPS box (the default heuristic for remote devices) |
| `apple` | Apple Mac or macOS machines |
| `exe` | exe.dev virtual machines |
| `container` | Docker or other container sandboxes |
| `monitor` | Workstations with a display |
| `smartphone` | Mobile devices |
| `tablet` | Tablet devices |
| `database` | Machines that mostly run data stores |
| `router` | Routers, gateways and edge boxes |
| `hard-drive` | NAS or dedicated storage boxes |
| `cpu` | GPU or high-compute workers |
| `globe` | Public internet-facing endpoints |
| `box` | Generic or miscellaneous machines |
| `terminal` | CLI-first build or tooling boxes |
| `cloud` | Cloud-hosted instances |
| `network` | Groups or clusters of machines |
| `bot` | Self-running automation devices |

A device with no icon, or with an unrecognized (legacy) value, renders with the existing kind/platform heuristic; unknown values never break rendering. The catalog lives in `apps/fleet-sdk/src/icons.ts` and is validated at the management endpoints, so Web and future clients agree on the accepted set.

`FLEET_TOKEN`, device name, listener host/port, and start directories have dedicated fields; do not duplicate them in `env`. Literal environment values must be single-line strings, numbers, or booleans. A name cannot appear in both `env` and `env_keys`.

For CLI deployment commands, the deployment source root is the directory containing the network file. Keep an alternate network file beside the source tree's `apps/` and launcher.

The Web hub finds deployment sources in ancestors of its invocation/app directory and network file, or uses `FLEET_CHECKOUT_ROOT` explicitly. The release executable falls back to its curated embedded deployment inputs, extracted to a private per-process temporary directory. Network YAML and `.env` stay relative to the network file; they are not read from that temporary source directory. Docker provisioning needs Docker Engine; SSH/exe.dev source deployments install Node on the target. Attaching an existing core needs no build inputs.

For local/SSH/exe.dev, the environment writer retains an existing token and unrelated environment entries; absent provider configuration gets `FLEET_PROVIDER=faux`. Docker uses its fixed container paths and a volume-backed environment file; it does not apply the generic YAML `env`/`env_keys` writer.

New YAML writes are private and existing files get timestamped `.backup-*` copies. Backups may contain old secrets too.

### Commands available to agents and packs

Managed Linux/macOS services capture the installing user's command `PATH`, with Fleet's pinned Node directory first for checkout-managed cores. Binary services do not install Node; tools used by jobs must be installed separately. This keeps user-installed tools and version-manager shims available to both agent shell tools and pack processes. Empty and relative PATH entries are excluded so project files cannot impersonate installed commands.

A system service does not otherwise run your interactive shell startup files or inherit aliases/functions. Changing your shell's PATH later requires refreshing the core service with `npm --prefix apps/fleet-sdk run net -- service DEVICE` (from the checkout root) or `./fleet device update DEVICE`. Installing another executable into an already-captured directory needs no service update. Provider credentials stay core-local; this does not copy your shell's secrets into agent subprocesses.

## Authenticate providers

For a binary-installed local core:

```sh
fleet provider status
fleet provider login openrouter api_key
fleet service core restart
```

Login saves credentials privately on this core and selects `FLEET_PROVIDER` in its `backend.env`. OAuth providers use `fleet provider login anthropic oauth` (or another supported provider). Restart refreshes available models; existing session model choices are unchanged. `fleet core login TARGET PROVIDER [oauth|api_key]` targets a YAML-configured core and restarts its managed service. Use the same `FLEET_HOME` as the core.

For a checkout-managed local core:

```sh
./fleet core providers workstation
./fleet core login workstation openrouter api_key
./fleet core providers workstation --json
```

Login prompts on the target core, saves credentials in its data directory, sets `FLEET_PROVIDER`, and restarts the managed core. Use `openai-codex oauth` for Codex; `codex` is a launcher alias. Available providers/auth methods come from the bundled provider library, not a fixed Fleet allowlist. Not every provider offers both OAuth and API-key login.

`providers` reports saved credential type, **not** whether a token is still valid or a provider currently accepts it. Follow provider prompts for browser/device-code steps. API keys use hidden input.

### Use more than one provider

A core registers all bundled providers, and its model list includes available models across them. `FLEET_PROVIDER` selects the default for new sessions; it is not a single-provider restriction. Existing sessions retain their selected model/provider.

To add credentials **without changing the default**, run the backend script in that core's environment. For the default local core home:

```sh
npm --prefix apps/fleet-backend run provider:login -- openai-codex oauth
npm --prefix apps/fleet-backend run provider:status
```

Set `FLEET_HOME` to the configured core home when it differs from your shell default. On SSH/Docker cores, run these scripts on that host/container with its backend directory and environment. Restart after manual login to refresh the available-model catalog; select a model advertised by the core. The lower-level login script saves credentials but does not switch `FLEET_PROVIDER` or restart a service.

Provider tools load backend configuration too, so they need an existing valid Fleet bearer token. They are not a substitute for first creating the core environment.

## Confirmed environment variables

### Client and hub

| Variable | Meaning |
|---|---|
| `FLEET_HOME` | Client registry root; also the default home for a manually run backend |
| `XDG_DATA_HOME` | Base data directory when `FLEET_HOME` is unset |
| `FLEET_NETWORK_FILE` | Explicit network YAML file |
| `FLEET_CHECKOUT_ROOT` | Web hub deployment source checkout root; overrides launch/config ancestor discovery |
| `FLEET_HUB_HOST` | Hub bind host; default `127.0.0.1` |
| `FLEET_HUB_PORT` | Hub port: launcher 14781; direct Web app 4781 |
| `FLEET_URL`, `FLEET_TOKEN` | TUI direct endpoint and bearer token |
| `FLEET_DEVICE` | TUI default saved device when no positional target/direct URL is supplied |

### Backend

| Variable | Default / purpose |
|---|---|
| `FLEET_ENV_FILE` | `$FLEET_HOME/backend.env` |
| `FLEET_DATA_DIR` | Core home; stores durable state and provider credentials |
| `FLEET_TOKEN` | Required API bearer token, at least 32 characters |
| `FLEET_DEVICE_NAME` | Hostname without trailing `.local` |
| `FLEET_HOST`, `FLEET_PORT` | `127.0.0.1`, 4780 for a manually started backend |
| `FLEET_START_DIRS` | Colon-separated paths; `~/fleet-work` |
| `FLEET_PROVIDER` | `openrouter` for a manual backend; provisioning normally writes `faux` |
| `FLEET_PACK_VALIDATOR_IMAGE` | Operator-selected trusted runtime validator image; `fleet-pack-validator:local` |
| `FLEET_PACK_UPGRADE_DRAIN_TIMEOUT_MS` | Bounded window for live work to settle before a pack upgrade replaces installed bytes; default 600000 (see docs/packs.md, "Upgrading an installed pack") |

Backend flags `--env-file`, `--data-dir`, `--name`, `--host`, `--port`, and `--start-dirs` override their corresponding settings. Existing process environment takes precedence over values loaded from the env file. Changing `FLEET_HOME` on the client does not override a managed device's YAML `home_dir`.

`ROOT_PASSWORD` and `ROOT_PASSWORD_FILE` belong to Tuxee initialization, not Fleet API authentication. They are image/runtime settings, not `device add` options.

## Core data and credentials

Each core's `FLEET_DATA_DIR` holds its catalog, app state, sessions, archive, executable packs, `pack-data/`, `pack-reviews/` and `auth/credentials.sqlite`. Published blobs live with their session; review archives and decisions are separate durable state. Back up all of these together. Provider credentials remain core-local, directory mode 0700 and database mode 0600, and are not encrypted at rest by Fleet.

The registry stores **core bearer tokens**, not provider credentials. Browser-facing device data omits those tokens. Network export does not transfer the credential database or core data, but it does include raw YAML: literal secrets placed in YAML travel with it.

See [security](security.md) for exposure and backup boundaries; [Web UI](web-ui.md) and [TUI](tui.md) describe client preferences.
