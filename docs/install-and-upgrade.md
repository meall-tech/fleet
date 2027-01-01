# Install, update, and remove Fleet

Fleet ships in two modes. **User mode** is the single compiled `fleet` binary attached to [GitHub releases](https://github.com/meall-tech/fleet/releases) — no Node.js, npm, or source checkout on the target machine. **Developer/checkout mode** is a source checkout with the `./fleet` launcher — the primary path for development, pack-bundle/docs builds, and as an escape hatch.

A full checkout install (`./fleet install all`) supports **Linux with systemd** and **macOS** (launchd, no sudo for the UI hub). Windows is unsupported.

## Before you start (checkout mode)

- Install **Node.js 26.13.1 LTS and npm**. The backend pins 26.13.1 in `apps/fleet-backend/.nvmrc`; its compatibility minimum remains 22.19.
- Have `curl` and a writable checkout. Dependency installation needs network access.
- For a full install on Linux, have a working user systemd manager; current core and hub services need no sudo. On macOS, everything installs as the current user via launchd (no sudo); have Node.js on `PATH`.
- Remote devices need SSH access; Docker sandboxes need Docker Engine. exe.dev management uses `ssh exe.dev`, not a separate Fleet cloud account.

## Install the single binary (user mode)

Download the binary for your platform from a GitHub release — assets are named
`fleet-<os>-<arch>` (`fleet-linux-x64`, `fleet-linux-arm64`, `fleet-darwin-x64`,
`fleet-darwin-arm64`) — verify it against the release's single combined
`SHA256SUMS`, and put it on your `PATH`:

The canonical one-liner is the `get-fleet.sh` release asset:

```sh
curl -fsSL https://github.com/meall-tech/fleet/releases/latest/download/get-fleet.sh | sh
```

`get-fleet.sh` only **bootstraps the binary**: it detects your OS/arch, downloads
`fleet-<os>-<arch>` plus the release's combined `SHA256SUMS` into a temp dir,
verifies the checksum **before** anything it downloaded is executed or
installed, then installs to `~/.local/bin/fleet` (warns if that dir is not on
`PATH`; `FLEET_INSTALL_DIR` overrides) — backing up a previously installed
binary to `fleet.bak-<timestamp>` and, when a service is already installed,
running `fleet service update`/`fleet service core update` so the replacement is
picked up. It then hands off to `fleet install`, which sets Fleet itself up
(token, pack bundle, core + Web UI services).

Flags: `--core-only` maps to `fleet install --core` (skip the Web UI service),
`--no-setup` installs the binary only and skips the handoff, `--help` prints
usage. `FLEET_INSTALL_VERSION`, a version argument, or `--version VERSION` pins a release; explicit arguments override the environment. Flags and a version can be combined. For piped installation use `sh -s -- --core-only --version vX.Y.Z`.

Manual alternative (no script): download the binary for your platform from a
release — assets are named `fleet-<os>-<arch>` — verify it against the release's
single combined `SHA256SUMS`, and put it on your `PATH`:

```sh
curl -fsSLO https://github.com/meall-tech/fleet/releases/latest/download/fleet-darwin-arm64
curl -fsSLO https://github.com/meall-tech/fleet/releases/latest/download/SHA256SUMS
grep ' fleet-darwin-arm64$' SHA256SUMS > selected-checksum
shasum -a 256 -c selected-checksum  # macOS; Linux: sha256sum -c selected-checksum
mkdir -p "$HOME/.local/bin"
install -m 0755 fleet-darwin-arm64 "$HOME/.local/bin/fleet"
```

(The checksum file lists all four targets; grep for your platform's asset name.
There is exactly one installer: `scripts/get-fleet.sh` — it works both from the
`curl | sh` one-liner and run directly out of a checkout.)

Then, on a machine with **nothing installed**:

```sh
fleet install
```

This first-run install is idempotent (re-running reports the current state and repairs what is missing instead of erroring):

- Creates `$FLEET_HOME` (`${XDG_DATA_HOME:-~/.local/share}/meall-fleet`) and mints a backend token in `$FLEET_HOME/backend.env` (owner-only file; an existing token is kept — rotate with `npm run token -- --rotate` from a checkout).
- Extracts the core pack bundle embedded in the binary into `$FLEET_HOME/pack-bundle`; the core installs its packs **inactive** — enable them in the Extend panel.
- Installs and starts the core as this binary's **user-level** service: systemd user unit `meall-fleet-backend.service` on Linux (no sudo) or launchd agent `com.meall.fleet.backend` on macOS. If a checkout's *system* unit already manages a core, the binary install refuses to duplicate it and tells you so; a unit owned by another instance is never clobbered. On Linux without a systemd user bus, install prints foreground-run instructions (`fleet serve`) instead of failing with a stack trace.
- Installs and starts the Web UI hub service (`meall-fleet-ui.service` / `meall-fleet-ui` plist).
- Registers the local core in the shared registry after successful service installation; refuses conflicting IDs or credentials instead of overwriting them.
- Warns when machine-level tools Fleet jobs need (`npm`, `git`, `gh`) are missing from the system PATH.

The binary core service captures absolute directories from your installation shell's `PATH`. After adding a tool directory, run `fleet service core update` from a shell where the tool is available, then `fleet service core restart` to refresh the running core. Empty, relative and control-character-containing PATH entries are excluded.
- Prints a ready summary: data dir, Web UI URL (`http://127.0.0.1:14781/` by default — set `FLEET_HUB_HOST`/`FLEET_HUB_PORT` before installing), how to attach devices, and `fleet tui`.

Authenticate a provider on this core, then restart it to refresh available models (existing sessions keep their chosen models):

```sh
fleet provider login openrouter api_key
fleet provider status
fleet service core restart
```

The binary also provides device/network/core management, local pack build/validate, isolated Docker validator builds, and the explicit-consent browser companion. Deployment and validator inputs are embedded; Docker Engine and SSH/rsync are external tools, and SSH/exe.dev deployments install Node on the target. See [CLI reference](cli-reference.md).

Core-only machines (headless server, no Web UI needed):

```sh
fleet install --core
```

That sets up the token, the core service, and the pack bundle only. Run `fleet service install && fleet service start` later if you add the hub. `fleet serve` alone (no install) keeps working for ad-hoc/headless use.

### Adopt a checkout-era install (`fleet migrate`)

A machine can end up with a *checkout-era* install (services running from a
source checkout, historically including a system-level core unit) alongside a
binary install. `fleet migrate` (run from the installed binary) makes that
transition explicit and safe:

```sh
fleet migrate
```

- It reports every checkout-owned service artifact it detects (user units
  owned by a checkout, checkout-pointing launchd plists, and the old
  system-level core unit).
- If a checkout-era **system** core unit exists, migrate prints the exact
  sudo commands to remove it and stops — Fleet never runs sudo itself, and
  the running checkout core must be stopped before the binary core can take
  over. Re-run `fleet migrate` after removing it.
- Otherwise it removes the checkout-owned user units, then runs the normal
  binary first-run install (token, data, and pack bundle are kept).
- `fleet migrate --core` adopts the core only (no Web UI service).

### Upgrade the binary

Replace the binary on `PATH` (or point the services at the new path), then:

```sh
fleet service update          # Web UI hub
fleet service core update     # core
fleet service restart && fleet service core restart
```

`fleet --version` reports the release the binary was built from. `fleet uninstall [--purge]` removes both services; data is kept unless `--purge` (type `PURGE` to confirm).

### Release flow (maintainers)

Publishing a release (or pushing a `v*` tag) triggers `.github/workflows/release-assets.yml`. The matrix builds all four compile targets (linux-x64, linux-arm64, darwin-x64, darwin-arm64) with `bun build --compile` as `fleet-<os>-<arch>` binaries, smoke-tests the linux-x64 binary (boot, `/healthz`, embedded UI, TUI), and then a dependent `sha256sums` job downloads all four, computes one combined `SHA256SUMS`, and uploads the five assets to the release:

```text
fleet-linux-x64  fleet-linux-arm64  fleet-darwin-x64  fleet-darwin-arm64  SHA256SUMS
```

`SHA256SUMS` lists all four binaries; there is exactly one checksum file per release (no per-job filename collisions). Re-running the workflow on an existing release re-uploads with `--clobber`. The linux-x64 runtime behavior is proven in CI; the other targets compile there but need a matching machine (especially macOS launchd) before a release is cut.

Required branch-protection status checks for `main` (CI guard set): `CI / SDK check and tests`, `CI / Kanban pack tests`, `CI / Backend check and tests`, `CI / TUI check and tests`, `CI / Web test and build`, and `CI / Full binary smoke (build:full + boot, /healthz, embedded UI, TUI, --version)`. Draft PRs do not run the heavy jobs.

## Install a local core and clients (checkout mode)

From the repository root:

```sh
./fleet install
```

This installs SDK/network and TUI dependencies, builds the Web UI, creates or updates one local core, then enables and starts the Web UI service. `./fleet install all` is the same command under its explicit spelling.

Both doors are now symmetric: the checkout core installs as a systemd **user** unit (`~/.config/systemd/user/meall-fleet-backend.service`) — no sudo — mirroring the binary install's user-level services, with the same unit name and ownership rules. A legacy system-level unit from an older install is never touched by provisioning; remove it with `fleet migrate` (from the installed binary) or the sudo commands it prints.

The default core ID is `workstation`. To choose it explicitly, use `./fleet install --name workstation` **instead of** the command above. An existing single local core is reused and **updated**, not merely attached. Multiple local cores, a conflicting ID, or a Web UI service owned by another checkout cause a refusal.

Open **http://127.0.0.1:14781/**. Check the hub and start the TUI:

```sh
./fleet status
./fleet tui workstation
```

Newly provisioned cores default to the test provider `faux` unless configured otherwise. Set up a real provider using [provider authentication](configuration.md#authenticate-providers).

Every install also builds the [core pack bundle](extensions.md#the-core-pack-bundle) and installs its packs **inactive**: nothing is enabled until you switch a pack on in the **Extend** panel. Re-run `./fleet install packs` after pulling newer pack sources to rebuild the archives.

## Install only what you need

These commands are independent component setup steps:

```sh
./fleet install network
./fleet install ui
./fleet install tui
./fleet install packs
```

- `network` installs the SDK command dependencies.
- `ui` installs dependencies and builds the Web UI. If this checkout's UI service exists, it updates that service instead.
- `tui` installs terminal-client dependencies.
- `packs` installs pack source dependencies and builds every [core bundle](extensions.md#the-core-pack-bundle) archive into `dist/`.

Run `./fleet ui` in the foreground, or `./fleet tui` to choose a saved device. A client does not need to host a local core: [add a remote or URL device](devices-and-network.md).

For documentation, `./fleet install docs` creates `.venv-docs` and installs the Zensical requirements. `./fleet docs` serves the site on `127.0.0.1:8000` and bootstraps that environment when needed. Python 3 with venv/pip support is required.

## Manage the Web UI service

On Linux, the hub uses the **user** unit `meall-fleet-ui.service` and the core uses the **system** unit `meall-fleet-backend.service`; these are different services.

On macOS, the hub installs a per-user LaunchAgent at `~/Library/LaunchAgents/meall-fleet-ui.plist` and the core installs a LaunchAgent at `~/Library/LaunchAgents/com.meall.fleet.backend.plist` (labels differ: the hub uses `meall-fleet-ui`, the core uses `com.meall.fleet.backend`). Neither requires sudo — launchd manages both in your user session, unlike the Linux core service which runs as a system unit and may prompt for sudo. Logs for both go to `$FLEET_HOME` (`backend.log`, `ui.log`).

```sh
./fleet service install
./fleet service start
./fleet service status
```

`service install` writes and enables the service; it does not build the UI or start it. `stop`, `restart`, and `uninstall` are also available. Service uninstall retains Fleet data.

Beyond the per-file refuse-to-clobber guard (an installed unit/plist pointing at another program is never replaced), install and update also scan the user agent directories (`~/Library/LaunchAgents` on macOS, the systemd user unit dir on Linux) for **any other Fleet service of the same kind** — any fleet-named unit/plist whose program points at a Fleet binary or a checkout's `src/main.ts`. One is found → installation is refused and the found agent is named (this catches installs deployed under different labels, e.g. a rollout-managed `com.meall.fleet.ui` hub next to a binary install's `meall-fleet-ui`). As a backstop, `fleet service install` also refuses while the hub port is already served by another process; pick another port with `FLEET_HUB_PORT` or stop the other process first. Logout/login survival of launchd agents must be verified by a human at the machine — it cannot be exercised over ssh.

On macOS you can inspect the hub with `launchctl print gui/$(id -u)/meall-fleet-ui` and the core with `launchctl print gui/$(id -u)/com.meall.fleet.backend`. To apply plist edits, run `launchctl bootout gui/$(id -u)/<label>` then `./fleet service start` (hub) or `./fleet device start <core>`.

Set `FLEET_HUB_HOST` / `FLEET_HUB_PORT` before installation to change the hub's default `127.0.0.1:14781` address. The installed unit captures these values. See [security](security.md#network-exposure) before changing the bind address.

## Update from your checkout

Obtain the source version you intend to deploy, then:

```sh
./fleet device update workstation
```

This refreshes backend dependencies and service, restarts the core, and waits for its authenticated API. It keeps the token, provider selection, custom data-directory setting, and unrelated backend environment values. Local and SSH service installation can require sudo.

A successful device update also refreshes this checkout's installed Web UI service. To rebuild only the hub:

```sh
./fleet service update
```

The hub restarts only if it was active. A service from another checkout is not refreshed. If core deployment succeeds but the hub refresh fails, the command reports that split outcome; the core is not rolled back.

Docker updates rebuild/recreate the container while retaining volumes. URL devices cannot be updated by Fleet. `device start` is **not** a read-only check: for local/SSH devices it runs installation steps again.


## Uninstall without deleting data

```sh
./fleet uninstall
```

The launcher removes the selected local core's service and device entry, this checkout's Web UI service, component `node_modules`, the generated Web UI build, and documentation artifacts (`.venv-docs`, `site`, `.cache`). The source/docs, core data/provider credentials, client registry, and network YAML remain.

It does not stop or remove remote, Docker, exe.dev, or URL cores. Exit foreground clients first. Use `--name workstation` to select the configured local core explicitly. An untracked local systemd core blocks dependency cleanup (Linux only; on macOS the core is a launchd agent owned by the device entry).

## Erase local data too

```sh
./fleet uninstall --purge
```

Type `PURGE` when prompted. In addition to uninstalling, this deletes the selected local core home, `$FLEET_HOME`, and the checkout's `fleet-network.yaml`. The source checkout and Git history remain; remote cores are untouched.

This is not the same as a device's `remove --purge`. Read the [remove comparison](devices-and-network.md#detach-stop-uninstall-destroy) before deleting a core.

## Where data lives

The client registry defaults to `${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet/network.sqlite`; `FLEET_HOME` overrides its root. Managed cores use their YAML `home_dir`, which defaults independently to `~/.local/share/meall-fleet` on the core host.

Network tooling searches upward from the invocation directory for `fleet-network.yaml`; `FLEET_NETWORK_FILE` overrides it. Full install/uninstall operate from the checkout root. See [configuration](configuration.md) for the separate client, core, and credential locations.
