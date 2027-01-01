# Devices and network

## Release-binary workflow

Install Fleet on each core host with the [release installer](install-and-upgrade.md). On your client, open **Network → Manage devices** in the local hub and attach the running core by URL and bearer token. This saves a connection; it does not provision or update that host. Keep tokens private and use HTTPS or a trusted encrypted tunnel for remote connections.

The release binary supports `fleet device`, `fleet core`, and `fleet network`, including encrypted connection export/import. Use `fleet` in place of `./fleet` in the shared command examples. Local provisioning runs the binary; remote SSH/exe.dev deployment uses embedded source inputs and installs Node on the remote host. Docker builds use embedded sandbox inputs and your Docker Engine. A selected `FLEET_CHECKOUT_ROOT` overrides those embedded sources. Upgrade binary-installed cores by replacing their binary; updating remote source deployments deploys the client's selected source snapshot.

Add a core once, then use its device ID in the Web UI, TUI, and CLI. Definitions live in `fleet-network.yaml`; this client's bearer tokens and cached state live in `network.sqlite`. See [configuration](configuration.md) for paths.

Click a device name in the network sidebar to open its overview. The chevron
still expands its sessions. Device pages show core identity, connection,
runtime paths, available models and sessions. Docker pages also offer desktop
access, the `root` login, password reveal/copy/hide and pause/resume. Controls
operate on matching containers on the hub's machine; a remote connection alone
does not grant control of that machine's Docker daemon.

Docker pages show **Pause** while running and **Resume** while paused.
**Delete device permanently** is different from Detach: after you type the exact
device ID, Fleet stops and removes the verified container, deletes its five
persistent volumes and stored desktop password, then removes the connection.
This includes workspace files, conversations, provider credentials and desktop
data. Unrelated containers, external backups and shared image caches are not
deleted. If cleanup fails, the connection stays available for recovery rather
than reporting successful deletion.

## Add a device

For the checkout launcher, first run `./fleet install network`; the release binary needs no dependency-install step. Choose **one** example below and replace its host/path as needed.

### This machine

```sh
./fleet device add local workstation
```

Linux uses a per-user systemd core service (no sudo); macOS uses a per-user launchd agent. The full `./fleet install` also installs clients and the hub, and supports Linux (systemd) and macOS (launchd, without sudo).

A manually written local YAML entry can omit `service`. Its `up` flow prepares dependencies/environment; you must start the backend yourself. It has no managed restart/uninstall lifecycle.

### SSH host

```sh
./fleet device add ssh worker --ssh operator@worker.example --url http://worker.example:4780
```

SSH config aliases also work. Fleet detects Linux/systemd or macOS/launchd unless `--service` is specified. Provisioning installs Node through nvm, transfers backend/SDK files with rsync, and installs/starts the service.

The SSH account needs noninteractive SSH access, a writable home, and tools such as `curl`, `bash`, and `rsync` on the relevant hosts. Service install, restart and stop run entirely in user scope (systemd --user / launchd); no sudo is needed. A legacy system-level core unit on a device is reported with the exact sudo commands to remove it (or use `fleet migrate` from the installed binary).

If your SSH alias is not a resolvable HTTP hostname, supply `--url` explicitly. Fleet does not open SSH tunnels for API traffic.

### exe.dev VM

```sh
./fleet device add exe-dev build-vm --cpu 4 --memory 8G --disk 60G
```

You need working `ssh exe.dev` account access. Fleet creates/checks the VM, provisions over SSH, then configures exe.dev port sharing. CPU/memory/disk options apply only at creation.

**The API port is shared publicly.** Bearer authentication is its API gate; see [network exposure](security.md#network-exposure).

### Docker desktop sandbox

```sh
./fleet device add docker sandbox
```

Fleet builds the Tuxee-based image with Chromium. The add output reports two different host ports:

- **Fleet API:** mapped to container port 4780.
- **Tuxee desktop:** mapped to container HTTP port 80.

Both bind to `127.0.0.1` by default. Set explicit ports with `--port 4782 --desktop-port 4783`. `--bind` takes an IPv4 address; do not expose the desktop to an untrusted network.

Five named volumes retain core data, workspace, Tuxee state, `/root`, and `/init` across normal updates. On initial boot, Tuxee may print its generated root password in container logs. Retrieve it from trusted local logs and change it after login. The image supports `ROOT_PASSWORD`/`ROOT_PASSWORD_FILE`, but `device add` does not expose a pass-through option for them.

#### Fleet CLI inside the desktop

The sandbox image includes a small `fleet` launcher at `/usr/local/bin/fleet`
(`/opt/meall-fleet/fleet` is an equivalent path). Open a Tuxee terminal and
sign in as **root**. For a WebUI-provisioned sandbox, select its device page and
use **Reveal password**. Attached containers may not have a recoverable password;
use their existing desktop credentials. The desktop account is separate from
Fleet provider credentials.

Use these commands in that terminal:

```sh
fleet core providers local
fleet core status local
fleet core login local openai-codex oauth
fleet core login local openai api_key
fleet core restart local
fleet pack list local
fleet pack install local /workspace/my-pack.zip
```

`fleet core login local PROVIDER [oauth|api_key]` runs the backend's interactive
provider login; omit the method to choose from the provider's supported login
methods. Complete the provider's OAuth browser/device-code flow or enter the
API key when prompted. Credentials are stored in
`/var/lib/meall-fleet/auth/credentials.sqlite`, shared with the core and
retained in the core data volume. After login, the launcher updates
`FLEET_PROVIDER` in `/var/lib/meall-fleet/backend.env` and asks the container's
core supervisor to gracefully restart the backend, then waits for health.
`fleet core restart local` uses that same signal/health-checked lifecycle.
Neither operation requires systemd or access to the Docker socket.

Provider and status commands use the backend and SDK shipped inside the image;
`fleet pack` dispatches to the SDK network CLI against the sandbox core using
the same token, registry, and `/var/lib/meall-fleet` home as the backend.
Workspace pack files are accessible under `/workspace`.

### An existing API endpoint

```sh
./fleet device add url existing --url https://core.example --token-file ./core-token
```

Alternatively use `--token-env CORE_TOKEN` with that environment variable set, or omit both options for a hidden prompt. HTTP and HTTPS URLs are accepted; standard default ports are valid. Queries/fragments are rejected.

A URL entry only registers/checks an external core. Fleet cannot install, start, stop, update, or uninstall it. `device start` for URL entries only retries registration and authenticated availability.

## Attach without changing a core

For local/SSH/exe.dev add, a `/healthz` 200 response within 2.5 seconds selects attachment rather than deployment. Attach reads the bearer token from the configured core home and checks authenticated `/v1/device`.

For a known existing core, force that path:

```sh
./fleet device add ssh worker --ssh operator@worker.example --url http://worker.example:4780 --attach
```

`--attach` does not repair an unreachable core. SSH/exe.dev attachment still needs host access to read `<home_dir>/backend.env`.

Docker attachment requires a running `meall-fleet-ID` container with a matching `meall.fleet.device` label. It does not start a stopped container. Once a definition is saved, `./fleet device start ID` explicitly starts an existing managed Docker container.

If add fails after saving YAML, do not add the same ID again. Correct its configuration, then retry `device start ID`—noting that local/SSH start performs setup again. Use `device remove ID` to abandon only the local definition.

## Attach versus update

Use `device update ID` when you intend to deploy the selected binary/source snapshot and restart the core. Ordinary updates preserve its token and data; Docker updates rebuild/recreate the container with existing volumes.

`device edit` changes configuration. Docker port/bind edits also recreate its container. Advanced paths, backend environment, and session start directories are configured in [network YAML](configuration.md#network-yaml).

## Detach, stop, uninstall, destroy

| Command suffix after `device remove ID` | Core/service | Data |
|---|---|---|
| none | Left running; detach client definition only | Retained |
| `--stop` | Stop, then detach | Code/data retained |
| `--uninstall` | Remove local/SSH/exe.dev service and remote deployed code | Retained; local source retained |
| `--uninstall --purge` | Uninstall, then erase configured core home | Erased from that home |
| `--destroy` | Remove Docker container or exe.dev VM | Docker volumes retained; exe.dev disk erased |
| `--destroy --purge` | Docker only: remove container, volumes, image | Erased |

Stop/uninstall/destroy are mutually exclusive. Uninstall/destroy ask for the device ID; `--yes` skips confirmation. exe.dev additionally asks for its VM name without `--yes`. URL entries support detach only. Docker uses destroy, not uninstall.

The separate `./fleet uninstall --purge` removes local installation data, not remote cores. See [installation](install-and-upgrade.md#erase-local-data-too).

## Move a network to another client

1. On the source client, export and choose a long passphrase:

   ```sh
   ./fleet network export ./team.fleetbundle
   ```

2. Transfer the encrypted file securely; convey its passphrase separately.
3. On the destination client, import (checkout users first run `./fleet install network`):

   ```sh
   ./fleet network import ./team.fleetbundle
   ```

4. Inspect definitions before managing anything. Imported `local` and `docker` definitions now refer to the destination machine; paths may need changes. For a core that remains elsewhere, use a URL entry rather than provisioning a new local core accidentally.
5. If only an external endpoint changed:

   ```sh
   ./fleet device edit existing --url https://new-core.example
   ```

Import merges matching IDs from the bundle over local entries; `--keep-existing` keeps matching local definitions/tokens, but incoming YAML defaults still merge. Bundles transfer raw YAML and device tokens—not sessions, workspaces, or the core credential database. Read [transfer security](security.md#credentials-and-transfer).

## Client and core compatibility

Different Pi engine releases do not by themselves make devices incompatible. Fleet clients negotiate the Fleet API version and use advertised capabilities to expose optional features.

A core with an unsupported API version stays in the network list with an `incompatible` status. The Web UI explains that compatible client/core versions are required, and blocks operations against that device. `fleet status` shows the same status and diagnostic. Other compatible devices remain usable.

For a managed local, SSH, or Docker device, update its core with `./fleet device update DEVICE`. A URL-only core must be upgraded at its installation. If the core is newer than the client, upgrade the client binary too (or rebuild the client checkout when using source mode).

### Attach a URL device from the Web UI

For a hub bound to a loopback address (such as `127.0.0.1` or `::1`), the
Web UI automatically receives a cryptographically random operator key from
the running hub. It is private to that process and is not persisted; restarting
the hub creates a new key. `FLEET_HUB_OPERATOR_KEY` can optionally provide a
private random 64-character lowercase hexadecimal key instead. A malformed
explicit key disables management rather than being replaced. Management stays
disabled when the hub binds to a non-loopback address; do not expose the hub
port through a shared reverse proxy.

From **Network → Manage devices**, enter a device ID, the core's HTTPS or HTTP
origin, its Fleet token, and (when prompted) the operator key. HTTP sends the
Fleet token in plaintext: use HTTPS or a trusted encrypted/private tunnel for
non-loopback endpoints. The hub checks the token against the core before
writing a definition. No service is installed or started. The core token goes
in the local registry, not in YAML. If registration fails after saving, use
the CLI to register the existing ID instead of adding it again. A failed
verification does not save anything.


The same **Manage devices** panel can detach a device. This removes its
network definition and registration without stopping or deleting the core
or its data. Retrying detach is safe.

The device CLI and hub reject concurrent writes against the same configuration
file. If a crashed process leaves a `.mutation-lock` beside the network file,
verify that no device change is running before removing that marker and retrying.

**Attach existing local Docker core** requires the Fleet device ID and both
published ports. The hub checks the Fleet container label, loopback bindings,
and authenticated core identity. It does not start a stopped container or
replace a mismatched container. Existing desktop passwords are not imported.

Matching registered Docker devices can be **Paused** and **Resumed** with
Docker's native operations. These actions preserve the registration and data;
other device kinds are not stopped or detached as a fallback.

**Provision new device** supports local Docker and exe.dev. Docker requires
access to the local Docker daemon, two distinct free loopback ports, and Fleet
storage outside the image build context. exe.dev requires a working account,
trusted SSH host keys, non-interactive SSH, and passwordless sudo on the VM.

The hub also needs the complete sandbox build inputs: `.dockerignore`, backend
and SDK sources, the mock workspace template, and `vendor/tuxee`. SSH core updates
include these inputs when that installation has a Web UI; core-only installations
do not need the vendored desktop. Missing build files are reported before a new
device definition or desktop password is created. Docker updates check them
before removing an existing container.

Port fields are optional. Blank Docker ports are chosen from available loopback
ports when provisioning starts, avoiding configured device ports and each other.
Blank exe.dev API ports default to `4780` on the new VM; no desktop port is needed.
The operation status shows the chosen ports. Explicit values are overrides, and
Docker ports are checked again before creating the container. Another program
can still claim a port between checking it and Docker binding it.

The Web UI does not prompt for SSH or sudo credentials. Local-service and SSH
provisioning and destructive removal of those device kinds are not exposed in the Web UI.

Provisioning continues when you close the page. Reopen **Manage devices** to
use **Check last provisioning operation**; the local Web UI supplies the
process-private operator key automatically. For failures before saving, correct
the problem and submit a
new operation. For failures after saving, check for partially created resources
before using `./fleet device start <id>` or CLI cleanup. Docker recovery
reuses the protected first-boot password file when the hub already created it. Repeating an operation ID does not create a
second device. A hub restart interrupts the background worker; it does not
blindly replay a provider operation.

**Check desktop** verifies the configured loopback desktop port before showing
**Open Tuxee UI**. For remote access, use SSH local forwarding for both the hub
and desktop ports, preserving the desktop port number on the client. For
example, with hub port 4781 and desktop port 4790:

```sh
ssh -N -L 127.0.0.1:4781:127.0.0.1:4781 -L 127.0.0.1:4790:127.0.0.1:4790 fleet-host
```

Visit the forwarded hub at `http://127.0.0.1:4781`. Do not publish the
loopback ports. For new Docker devices, Fleet supplies a random first-boot
password using a read-only file backed by private host storage. Use **Reveal
password** and then **Copy** deliberately; passwords changed in Tuxee are not
tracked. Attach does not recover an unmanaged password. Detach leaves the
desktop and the private password file intact.

To run the real Docker hub regression test, install the repository dependencies
and run `FLEET_TEST_DOCKER=1 npm --prefix apps/fleet-web test`. The test creates
and cleans up its own container, named volumes, and image.
