# Fleet SDK

The shared contract, client, models, and device registry used by Fleet backend, Fleet web, Fleet TUI, and network tooling. Source under `src/` has no runtime dependencies; code outside `src/node/` also runs in browsers. `src/node/` uses `yaml`, `node:sqlite`, and child processes, so it needs Node 22.19 or newer (the repository pins 26.13.1 LTS).

Applications import this code by relative path (`../../fleet-sdk/src/client.ts`) or through `@sdk/*` in the Vite client. It is not published to npm.

Run `./fleet setup network` once to install the network command dependencies. From the repository root, `./fleet device ...` manages device cores and `./fleet network ...` exports/imports the shared network. The underlying CLI remains available as `npm --prefix apps/fleet-sdk run net -- <verb> [args...]`. Configuration lives in `fleet-network.yaml` (override with `FLEET_NETWORK_FILE`); the registry is `${FLEET_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet}/network.sqlite`.

The wire API remains `/v1`, with the existing Durable Pi event and configuration contracts retained for compatibility.

## Pack authoring contracts

- `src/node/pack-host.ts`: backend lifecycle, documents, jobs, tools and host services.
- `src/packs.ts`: manifest components and the browser-safe `PackUiModule` contract.
- A custom Web UI panel is declared in `runtime.uiEntry`/`components.ui`, defines a custom element, and exports a `panels` map. It is not a `PackHost` method. The client loads the module from the core after activation; no Web UI rebuild is needed.
- Custom conversation elements use `transcriptRenderers`. The TUI does not execute browser code; provide standard jobs/tools, text and artifacts there.

The shipped `pack_authoring_guide` includes a complete browser module and durable-document read example.

## Managing devices

Install the SDK command dependencies once with `npm --prefix apps/fleet-sdk ci`. From the repository root:

```sh
./fleet device add local workstation
./fleet device add ssh worker --ssh user@host --url http://100.64.0.10:4780
./fleet device add exe-dev build-vm --cpu 4 --memory 8G --disk 60G
./fleet device add docker sandbox --port 4782
./fleet device add url existing-core --url https://core.example.net:4780 --token-file ./core-token
./fleet device edit sandbox --url http://100.64.0.10:4782
./fleet device remove sandbox
```

`local`, `ssh`, `exe-dev`, and `docker` add operations check the configured API health endpoint first. A responding core is attached without deploying, rewriting its environment, or restarting it; use `--attach` to force that path. An unreachable target follows the install path. URL devices always attach only. If attaching an SSH/exe.dev core, its Fleet backend env file must be at the configured `home_dir/backend.env`.

`./fleet device update <name>` deliberately deploys the local Fleet version, installs or refreshes the service, and restarts the core once. SSH/local targets may prompt for sudo during that step. It preserves the current Fleet token and backend env keys not managed by the network config. Docker updates rebuild/recreate the container while retaining its data and workspace volumes. URL devices cannot be updated through Fleet.

`exe-dev` uses `ssh exe.dev` to create a VM when needed, installs Node and the backend over SSH, configures systemd, and exposes its API port. New Docker cores use a restartable container with separate persistent data/workspace volumes; the published port binds to `127.0.0.1` by default. `--bind 0.0.0.0` exposes it on other interfaces, so use an appropriate firewall/Tailscale boundary.
Docker sandboxes use the vendored Tuxee base (`vendor/tuxee`, MIT with upstream license and third-party notices retained) plus the Fleet backend and preinstalled Chromium for browser-based desktop work. Fleet publishes its API and Tuxee's HTTP desktop UI on separate automatically selected localhost ports; the add command prints both URLs. Workspace, Fleet data, Tuxee state, root home and init hooks use persistent Docker volumes. Tuxee initializes a root password on first boot and prints its generated password in container logs unless you provide `ROOT_PASSWORD` or `ROOT_PASSWORD_FILE`.

`device remove` only detaches a device from this client network and leaves its core/data running. `--stop` stops a managed service/container. `--uninstall` removes the local/SSH/exe.dev service and deployed code while retaining its core data; add `--purge` only to permanently erase that data. `--destroy` explicitly destroys a managed exe.dev VM or Docker container; Docker volumes remain unless `--purge` is also supplied. exe.dev VM destruction removes its disk. Each uninstall/destruction prompts for the device ID; `--yes` skips confirmation. Docker does not support `--uninstall`; use `--destroy`.

## Portable network transfer

```sh
./fleet network export ./my-fleet.fleetbundle
./fleet network import ./my-fleet.fleetbundle
./fleet device edit sandbox --url https://sandbox.tailnet.example:4782
./fleet status
```

Export prompts twice for a passphrase (12 or more bytes) and writes an AES-GCM encrypted bundle with restrictive file permissions. `--passphrase-file FILE` supports automation; keep that file private. `--force` overwrites an existing export. Import merges devices, imported definitions win ID conflicts by default, and `--keep-existing` preserves the receiving network's matching device definitions. Imported URL edits are saved to `fleet-network.yaml`. The bundle carries core bearer tokens but never copies provider OAuth/API credentials, sessions, or workspace data; those remain on the core hosts. `fleet device edit <name> --url URL` changes an endpoint after import.
