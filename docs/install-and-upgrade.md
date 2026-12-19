# Install, update, and remove Fleet

Fleet runs from a source checkout. There is no native installer or Windows package. The full install (`./fleet install all`) supports **Linux with systemd** and **macOS** (launchd, no sudo for the UI hub). Windows is unsupported.

## Before you start

- Install **Node.js 26.13.1 LTS and npm**. The backend pins 26.13.1 in `apps/fleet-backend/.nvmrc`; its compatibility minimum remains 22.19.
- Have `curl` and a writable checkout. Dependency installation needs network access.
- For a full install on Linux, have working system and user systemd managers; core installation may ask for your sudo password. On macOS, everything installs as the current user via launchd (no sudo); have Node.js on `PATH`.
- Remote devices need SSH access; Docker sandboxes need Docker Engine. exe.dev management uses `ssh exe.dev`, not a separate Fleet cloud account.

## Install a local core and clients

From the repository root:

```sh
./fleet install
```

This installs SDK/network and TUI dependencies, builds the Web UI, creates or updates one local core, then enables and starts the Web UI service. `./fleet install all` is the same command under its explicit spelling.

The default core ID is `workstation`. To choose it explicitly, use `./fleet install --name workstation` **instead of** the command above. An existing single local core is reused and **updated**, not merely attached. Multiple local cores, a conflicting ID, or a Web UI service owned by another checkout cause a refusal.

Open **http://127.0.0.1:14781/**. Check the hub and start the TUI:

```sh
./fleet status
./fleet tui workstation
```

Newly provisioned cores default to the test provider `faux` unless configured otherwise. Set up a real provider using [provider authentication](configuration.md#authenticate-providers).

Every install also builds the [core pack bundle](extensions.md#the-core-pack-bundle) and installs its packs **inactive**: nothing is enabled until you switch a pack on in the **Extend** panel. Re-run `./fleet setup packs` after pulling newer pack sources to rebuild the archives.

## Experimental: full single-binary distribution (Deno, PoC)

`scripts/build-deno-distribution.mjs` compiles three self-contained executables with `deno compile`; the target machine needs neither Node.js nor npm:

- `fleet-backend-deno` — the device backend **plus the embedded Web UI hub**: the prebuilt `apps/fleet-web` frontend (`vue-tsc` + `vite` dist) is bundled into the binary and served on `FLEET_HUB_HOST`/`FLEET_HUB_PORT` (launcher-compatible defaults and environment), including the REST/SSE hub API, device proxying and push registration. Packs are read from disk at runtime, so pack install/activate works as usual; the pack builder is not included, so build archives in a checkout (`npm run pack:build`) and install them over the API.
- `fleet-tui-deno` — the terminal UI (`apps/fleet-tui/src/main.ts`), same device selection behavior. `sharp` (image conversion for non-PNG artifacts) is a native addon: on host-platform builds it works; if it cannot load (possible in cross-compiled binaries) the TUI logs a notice and only small PNG previews render — image conversion for other formats is unavailable.
- `fleet-cli-deno` — the launcher-level commands a machine without a checkout needs: `service install|uninstall|start|stop|restart|status` (a systemd user unit on Linux, a LaunchAgent plist on macOS, rendered by pure code in `scripts/deno-cli/service-spec.mjs` with the same semantics as `./fleet service`), `install [--name ID]` (seeds `FLEET_HOME` with `backend.env` — generated token — and a starter `fleet-network.yaml`, then installs and starts the service), `uninstall` (keeps data), `status [--json]` (the same device summary `./fleet status` prints, from the hub `/api/network`), `setup` (no-op: dependencies are embedded), and `update` guidance. The unit's `ExecStart` runs `fleet-backend-deno`, so install the backend and CLI binaries in the same directory (or set `FLEET_BACKEND_BIN`). `service install --dry-run DIR` renders the unit/plist without touching the service manager.

```sh
# requires deno >= 2.9 (installed, e.g., via https://deno.land/install.sh)
node scripts/build-deno-distribution.mjs                 # host binaries -> dist/
node scripts/build-deno-distribution.mjs --target aarch64-unknown-linux-gnu
node scripts/test-backend-deno.mjs dist/fleet-backend-deno   # boot + /healthz + UI + pack round-trip
```

`scripts/build-backend-deno.mjs --no-web` still builds the API-only backend binary (`--rebuild-web` forces a frontend rebuild). Install to PATH: copy the binaries to e.g. `~/.local/bin` and run `fleet-cli-deno install`; nothing is extracted — the binary runs directly from its installed location with `FLEET_HOME` data dirs (`~/fleet-work` start dir, device config in `$FLEET_HOME/fleet-network.yaml`).

> **Building from source (monorepo prerequisite):** this repo has no npm workspace
> config — each app has its own `package.json`/lockfile. The bundle step resolves
> `@earendil-works/pi-durable` and other dependencies of `apps/fleet-sdk` from
> `apps/fleet-sdk/node_modules`, so **both** `apps/fleet-backend` and
> `apps/fleet-sdk` must be installed before building. `scripts/build-backend-deno.mjs`
> checks both and runs `npm ci` in each app dir if their `node_modules` is missing
> or incomplete; when offline it fails with a clear message instead of an opaque
> esbuild resolution error. A machine without Node/npm can still use the
> prebuilt CI binary — the install prerequisite applies only to building the
> binary from a source checkout.

The binaries are additive to checkout mode. `./fleet` and checkout installs keep working unchanged: the compiled backend only starts the embedded hub when it runs as a Deno binary — under Node/tsx (`./fleet`-driven `npm start`) the backend never serves the UI and `./fleet ui` keeps running the hub from the checkout dist. A binary-run install just needs its own `FLEET_HOME` (or port) to avoid clashing with a checkout-installed core on the same machine, and `fleet-cli-deno` refuses to replace a service unit installed from a checkout (same guard as `./fleet service`). Do not point a checkout-installed Web UI at a binary-run core directory concurrently. A CI workflow (`.github/workflows/backend-binary.yml`) builds linux-x64 and cross-target binaries for all three components and attaches them as artifacts.

Binary-install command coverage differs from the launcher by design (documented, not hidden): the checkout-only commands — `device`/`network`/`core` network tools, `pack build/validate`, `docs`, `browser`, `./fleet ui` foreground, `./fleet tui` — have no CLI-binary equivalent; use a checkout, or connect the `fleet-tui-deno` binary directly with `--url`/`--token`.

## Install only what you need

These commands are independent component setup steps:

```sh
./fleet setup network
./fleet setup ui
./fleet setup tui
./fleet setup packs
```

- `network` installs the SDK command dependencies.
- `ui` installs dependencies and builds the Web UI. If this checkout's UI service exists, it updates that service instead.
- `tui` installs terminal-client dependencies.
- `packs` installs pack source dependencies and builds every [core bundle](extensions.md#the-core-pack-bundle) archive into `dist/`.

Run `./fleet ui` in the foreground, or `./fleet tui` to choose a saved device. A client does not need to host a local core: [add a remote or URL device](devices-and-network.md).

For documentation, `./fleet setup docs` creates `.venv-docs` and installs the Zensical requirements. `./fleet docs` serves the site on `127.0.0.1:8000` and bootstraps that environment when needed. Python 3 with venv/pip support is required.

## Manage the Web UI service

On Linux, the hub uses the **user** unit `meall-fleet-ui.service` and the core uses the **system** unit `meall-fleet-backend.service`; these are different services.

On macOS, the hub installs a per-user LaunchAgent at `~/Library/LaunchAgents/meall-fleet-ui.plist` and the core installs a LaunchAgent at `~/Library/LaunchAgents/com.meall.fleet.backend.plist` (labels differ: the hub uses `meall-fleet-ui`, the core uses `com.meall.fleet.backend`). Neither requires sudo — launchd manages both in your user session, unlike the Linux core service which runs as a system unit and may prompt for sudo. Logs for both go to `$FLEET_HOME` (`backend.log`, `ui.log`).

```sh
./fleet service install
./fleet service start
./fleet service status
```

`service install` writes and enables the service; it does not build the UI or start it. `stop`, `restart`, and `uninstall` are also available. Service uninstall retains Fleet data.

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
