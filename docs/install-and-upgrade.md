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

### Pi 1.0.3 to 1.6: back up before the first start

This upgrade changes the durable engine's stored task and live-state versions. Pi migrates earlier records forward when it reads them. **An older Fleet/Pi installation must not reopen a data directory after Pi 1.6 has written to it.** Checking out an old commit is not a database rollback.

Before upgrading an existing core:

1. Wait for active model requests to finish, then stop that core through its service manager. For a Linux system service, use `sudo systemctl stop meall-fleet-backend.service`; for a managed Docker sandbox, stop its container. Stopping the Web UI does not stop a core.
2. While the core is stopped, back up its complete data directory and any separately configured provider-auth directory. Include SQLite databases and their sidecars, installed packs, pack data, artifact blobs, environment settings and credentials. Store backups privately; they contain secrets. Docker installations need snapshots of their persistent volumes, not just an image tag.
3. Record the old source revision, dependency lockfiles, Docker image ID where applicable, service configuration and workspace changes that jobs could modify.
4. Deploy the upgraded code and dependencies using the normal device update, then verify the core, client connections, provider catalog, existing conversations and a representative durable job.

For rollback, stop the upgraded core first. Restore both the old installation **and its matching pre-upgrade data snapshot**, then start it. Do not merge old and new database files, restore only the catalog while leaving newer session databases, or run two versions over one data directory. Workspaces are separate from core state: restore their changes separately when required.

The client registry/network export is not a substitute for this backup. See the [stable upstream durable changelog](https://github.com/earendil-works/pi/blob/v1.6.0/packages/durable/CHANGELOG.md) for stored-version changes and restart semantics.

Pack compatibility ranges are enforced after upgrading. An archive that excludes Pi 1.6 cannot be activated by overriding its manifest in place: obtain or rebuild a compatible archive, review it, then install and activate it. The updated Proactive Ops example preserves its existing managed-agent identities and incident data during this cutover. SDK-1 archives whose declared ranges include Pi 1.6 retain the former default document checkpoint policy and legacy tool-result format.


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
