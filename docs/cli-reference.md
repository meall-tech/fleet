# CLI reference

## Release binary (operator commands)

Install the [release binary](install-and-upgrade.md), then run `fleet help` or `fleet --version` from any directory. No Node.js, npm, or checkout is required for these commands.

| Command | Action |
|---|---|
| `fleet install [--core]` | Create token, extract bundled packs, install/start user services; `--core` skips the hub |
| `fleet migrate [--core]` | Explicitly adopt checkout-owned services; never runs sudo |
| `fleet serve` (alias `backend`) | Run a core in the foreground |
| `fleet ui` | Run the embedded Web UI hub in the foreground |
| `fleet tui [device...]` | Open the terminal client; see [TUI](tui.md) |
| `fleet status [--json]` | Query devices through the running local hub |
| `fleet service [ui\|core] install\|update\|start\|stop\|restart\|status\|uninstall` | Manage user services; omitted component means **UI**, not core |
| `fleet uninstall [--purge]` | Remove services; preserve data unless confirmed purge |
| `fleet help`, `fleet version`, `fleet --version` | Usage and embedded release version |
| `fleet provider login PROVIDER [oauth|api_key]` | Save core-local credentials and select the default provider |
| `fleet provider status [--json]` | Show provider/credential types, never secrets |
| `fleet device …`, `fleet network …`, `fleet core …` | Device provisioning, network transfer, and configured-core commands |
| `fleet pack build DIR [--out ZIP] [--json]` | Build an archive without Node/npm |
| `fleet pack validate ZIP [--runtime] [--json]` | Static validation; optional isolated Docker runtime probe |
| `fleet pack validator [--image NAME]` | Build the trusted Docker validator image |
| `fleet pack …`, `fleet core pack …` | Install/manage packs and inspect exact-hash human review requests |
| `fleet browser bridge …` | Chromium companion with explicit profile consent |

Service `update` accepts `--if-installed`. Binary updates use embedded assets, not npm builds. `install` and `migrate` accept only `--core`; use top-level `fleet help`, not `fleet install --help`.

**Checkout-only:** docs serving/building, component dependency installs (`install ui`, `install packs`), and `install all`. The release binary embeds deployment/validator inputs: Docker builds require Docker Engine; SSH/exe.dev deployments require SSH/rsync and install Node/npm **on the target**, not the operator's machine. Local binary provisioning uses the executable. Network YAML and secrets remain relative to the network file, separate from embedded sources. Explicit `FLEET_CHECKOUT_ROOT` selects checkout deployment inputs instead.

## Shared commands and checkout launcher

Device, network, core, browser and pack commands below also work with the binary by using `fleet` in place of `./fleet`. Checkout install/build commands remain source-specific.

Run `./fleet` from the repository root. Install command dependencies once with `./fleet install network`. Use `./fleet --help` for the top-level summary; it is not exhaustive subcommand help.

File arguments to launcher-dispatched commands are relative to your invocation directory. Low-level SDK commands run in the SDK package directory unless you set `FLEET_INVOKE_DIR`.

## Launcher commands

| Command | Action |
|---|---|
| `install [all] [--name CORE]` | Install clients (`install network`/`ui`/`tui`), create/update one local core via `device ensure-local`, and install+start the Web UI hub. `all` is accepted and identical. Supported on Linux with systemd and on macOS (launchd, no sudo); other platforms are refused with a clear error |
| `uninstall [--name CORE] [--purge]` | Remove local components; retain data unless confirmed purge |
| `install ui\|tui\|network\|docs\|browser\|packs` | Install one component's dependencies; UI also builds, docs uses `.venv-docs`; browser installs the optional companion |
| `ui` | Run the Web hub in the foreground |
| `tui [DEVICE[:SESSION[:AGENT]]] [OPTIONS]` | Open a device or chooser; see [TUI](tui.md) |
| `docs [OPTIONS]` | Serve Zensical at `127.0.0.1:8000`; options go to `zensical serve` |
| `docs --check` | Strict documentation build plus internal-link, fragment, asset, navigation, and shell-example syntax checks |
| `status [--json]` | Query the running hub, not cores directly |
| `pack build DIR [--out ZIP] [--json]` | Bundle a pack's backend and declared browser/assets files into one archive |
| `pack validate ZIP [--runtime] [--json]` | Inspect an archive; optionally run the isolated Docker validator |
| `pack validator [--image NAME]` | Build the trusted disposable-core validator image |
| `browser [OPTIONS]` | Run the opt-in authenticated browser companion; see [Browser capability](browser-pack.md) |

`docs --check` checks example syntax; it does **not** execute deployment or destructive examples. See [development](development.md#documentation).

### Web UI user service

```text
./fleet service install
./fleet service start|stop|restart|status|uninstall
./fleet service update [--if-installed]
```

`install` writes/enables the service: a systemd user unit on Linux, a LaunchAgent plist under `~/Library/LaunchAgents` on macOS (no sudo in either case). Start it separately with `service start`. `update` installs UI dependencies, rebuilds, and restarts only if previously active. `--if-installed` skips a missing service or one belonging to another checkout. Uninstall keeps data. See [installation](install-and-upgrade.md).

## Device commands

```text
./fleet device add local|ssh|exe-dev|docker|url NAME [options]
./fleet device update NAME
./fleet device start NAME
./fleet device edit NAME [options]
./fleet device remove NAME [--stop|--uninstall|--destroy] [--purge] [--yes]
```

IDs contain 1–32 lowercase letters, digits or hyphens and start with a letter/digit. Add refuses duplicate IDs. Options accept `--key value` or `--key=value`.

### Add options

All kinds accept `--name DISPLAY_NAME`, `--port PORT`, and `--url URL`. The API port defaults to 4780 except Docker, which selects free host ports when omitted.

| Kind | Additional options |
|---|---|
| `local` | `--service systemd\|launchd`; defaults to the local platform's manager |
| `ssh` | Required `--ssh user@host-or-alias`; optional `--service systemd\|launchd`, otherwise discovered with `uname -s` |
| `exe-dev` | `--vm VM --cpu N --memory SIZE --disk SIZE`; VM name defaults to ID |
| `docker` | `--desktop-port PORT --bind IPV4`; bind defaults to `127.0.0.1` |
| `url` | Required `--url http(s)://HOST[:PORT]`; `--token-env NAME` or `--token-file FILE`, otherwise hidden prompt |

Local/SSH/exe.dev add attaches without deployment when `/healthz` returns 200. `--attach` forces attachment without installing or repairing the core. Docker attaches only to a running, matching Fleet-labelled container. URL always attaches. See [device workflows](devices-and-network.md).

A failed install/attach can leave the definition saved. `device start NAME` retries the kind's `up` flow; for local/SSH this installs dependencies/environment/service again. It is not a health-only check.

### Edit and update

Edit accepts `--url`, `--name`, `--ssh`, `--service`, `--docker-bind`, `--port`, `--desktop-port`, and URL-device `--token-file`. Advanced fields belong in [network YAML](configuration.md#network-yaml).

Docker bind/API/desktop-port edits recreate its container and retain volumes. An API-port edit updates a matching direct endpoint's port unless `--url` explicitly overrides it; a separately ported proxy URL is retained. Other device edits change configuration only; apply managed runtime changes with an explicit update.

`device update NAME` deploys the selected binary/source snapshot and restarts the core. It retains token/data, then refreshes a matching local UI service. URL devices cannot be updated.

Core deployment installs both backend and public Node SDK dependencies. SSH/local updates and Docker image builds include the SDK runtime required by pack jobs and artifacts; credentials and persistent session data are retained.

### Remove safety semantics

| Form | Result |
|---|---|
| `remove NAME` | Detach from YAML/registry; leave the core running |
| `remove NAME --stop` | Stop managed service/container, then detach; retain code/data |
| `remove NAME --uninstall` | Remove local/SSH/exe.dev service; remove remote deployed code, retain data and local source |
| `remove NAME --uninstall --purge` | Also erase that core's configured home |
| `remove NAME --destroy` | Remove Docker container (retain volumes) or exe.dev VM (erase disk) |
| `remove NAME --destroy --purge` | Docker only: also remove named volumes and image |

Stop/uninstall/destroy are mutually exclusive. Purge requires uninstall/destroy. Uninstall/destroy prompt for the ID; `--yes` bypasses Fleet confirmation. exe.dev also asks for the VM name unless `--yes` is used. URL devices cannot be stopped/uninstalled/destroyed.

## Core commands

```text
./fleet core login TARGET PROVIDER [oauth|api_key]
./fleet core providers TARGET [--json]
./fleet core status TARGET
./fleet core pack install|list|activate|deactivate|uninstall TARGET [FILE|PACK_ID] [--json]
./fleet core pack bundle-install TARGET [--bundle-dir DIR] [--refresh] [--json]
./fleet core pack requests TARGET [--json]
./fleet core pack review TARGET REQUEST_ID [--json]
./fleet core pack approve TARGET REQUEST_ID --sha256 HASH [--note NOTE] [--json]
./fleet core pack decline TARGET REQUEST_ID [--note NOTE] [--json]
```

`TARGET` is a configured device ID. `local` aliases the only configured local core; ambiguity is an error. Login/providers/status use configured kind, SSH target, code/home paths, and service manager. URL entries have no managed host; run those commands on the host yourself. Pack commands use the API and work with URL devices too.

Login saves credentials **on the core**, changes `FLEET_PROVIDER`, and restarts it. `codex` aliases `openai-codex`. Provider status lists supported login methods and locally saved credentials; it does not validate them with the provider. See [multi-provider setup](configuration.md#authenticate-providers) and [packs](packs.md).

`requests` lists the core's durable pack review requests. `review` shows the complete archive hash, version, target agent, declared access, and validation results. Approval requires that exact SHA-256, not just a pack name or mutable filesystem path. The Web UI and TUI operate on the same requests. See [Agent-authored packs](agent-authored-packs.md).

`bundle-install` installs every archive shipped in the core pack bundle, inactive. It never replaces an already-installed archive with different bytes; add `--refresh` to replace installed bundle-pack archives with the bundled bytes after a drain-then-validate-then-swap upgrade (see [packs](packs.md#upgrading-an-installed-pack)). `--bundle-dir` points at an alternative bundle directory; `--json` prints the machine-readable result.

## Network transfer

```text
./fleet network export [FILE] [--passphrase-file FILE] [--force]
./fleet network import FILE [--passphrase-file FILE] [--keep-existing]
```

Export defaults to `fleet-network.fleetbundle`. It prompts twice for a hidden passphrase unless a file is supplied; overwrite requires `--force`. Import authenticates/decrypts and merges definitions/tokens. Incoming matching IDs win unless `--keep-existing`; incoming defaults are merged even with that flag.

The bundle includes raw network YAML, including any literal `env` values, and bearer tokens. It is not a core backup. See [security](security.md#credentials-and-transfer).

## Low-level SDK verbs

Run `npm --prefix apps/fleet-sdk run net -- help` for the SDK entrypoint. To operate on a checkout-relative network file, run from the repository root with `FLEET_INVOKE_DIR="$PWD"` and, where needed, an absolute `FLEET_NETWORK_FILE`.

```text
ls | status [device]       probe configured/registered devices
ids                       list YAML device IDs
up DEVICE                 run the kind's setup/start flow
create|provision|deploy|env|service|expose|register DEVICE
attach|update|restart|down|logs DEVICE [lines]
rotate DEVICE             replace token and re-register
probe-unauth DEVICE        expect /healthz 200 and anonymous /v1/device 401
destroy DEVICE [--yes]     Docker or exe.dev; direct driver operation
```

Only supported verbs are available for a given kind. Direct driver `destroy` **does not detach** YAML/registry entries and lacks the higher-level device-ID confirmation; prefer `device remove --destroy`. Local token rotation restarts managed services; a manually run service-less core must be restarted manually. URL and Docker do not implement `rotate`.
