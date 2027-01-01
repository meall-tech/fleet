# Troubleshooting

## Release binary: start here

- `fleet --version` identifies the installed release; `fleet help` lists supported commands. If `fleet` is not found after installation, add `export PATH="$HOME/.local/bin:$PATH"` to your shell profile and open a new shell.
- `fleet service status` checks the **hub**; `fleet service core status` checks the **core**. Both are user services, without sudo.
- Without a Linux systemd user bus, installation cannot finish service setup. Run `fleet serve` and `fleet ui` in separate terminals instead, keeping their data/environment consistent. Do not start a second core against an already-running core's `FLEET_HOME`.
- A successful `fleet install` registers the local core without replacing conflicting identities or credentials. If the device list is empty, check install output or attach through **Network → Manage devices**. Authenticate with `fleet provider login PROVIDER`, then `fleet service core restart`.
- The binary supports `device`, `core`, `network`, `pack`, and `browser`; docs building and component dependency installs remain checkout-only. Reinstall npm dependencies only for checkout tooling, not to repair the standalone executable.

Keep tokens, environment files, and network bundles out of diagnostics you share.

Start with read-only diagnostics. `device start`, `device update`, rotation, and removal can change a core; they are not health checks.

## The launcher will not start

### Network tools are not installed

```sh
./fleet install network
```

This runs SDK `npm ci`. Use Node 26.13.1 LTS and ensure npm can reach its registry. The backend pins 26.13.1 and requires at least 22.19; there is no root `.nvmrc`.

### macOS full install was unsupported in earlier versions

`./fleet install all` now supports macOS: the core installs via the existing
launchd driver (`com.meall.fleet.backend`) and the Web UI hub installs as a
per-user LaunchAgent (`meall-fleet-ui`), both without sudo. Linux behavior is
unchanged. See [install-and-upgrade](install-and-upgrade.md) and the agent
runbook `.agents/install-configure-debug.md`.

### Documentation setup fails

`./fleet install docs` needs Python 3 with venv/pip support and network access to install `docs/requirements.txt`. The documentation tool is **Zensical**, not a global MkDocs installation.

```sh
./fleet install docs
./fleet docs --check
```

The check builds and validates the site; it does not execute the deployment examples. Use `./fleet docs` to preview on port 8000.

## `fleet status` cannot connect

`fleet status` queries the **hub**, defaulting to `127.0.0.1:14781`. It does not query a core directly.

1. Start `fleet ui` in another terminal, or `fleet service start` if installed.
2. Check the same `FLEET_HUB_HOST` / `FLEET_HUB_PORT` used by the running service.
3. Retry `fleet status --json` for the full browser-safe network response.

A Web app started directly with npm defaults to port **4781**, not the launcher's 14781.

## A device is offline

For a configured device:

```sh
./fleet core status worker
FLEET_INVOKE_DIR="$PWD" npm --prefix apps/fleet-sdk run net -- logs worker 80
FLEET_INVOKE_DIR="$PWD" npm --prefix apps/fleet-sdk run net -- probe-unauth worker
```

These are low-level SDK verbs; `./fleet device logs` and `./fleet device rotate` are **not** implemented forms. URL entries have no managed service/logs.

- Logs for local/SSH cores come from `<home_dir>/backend.log`; Docker uses container logs.
- The unauthenticated probe expects `/healthz` 200 and `/v1/device` 401. Check proxy routing if either differs.
- Provisioning waits about 90 seconds for authenticated `/v1/device`, with a five-second request timeout and two-second retry delays. A final timeout does not identify whether the cause is service, network, or token mismatch.

Check the configured URL, port, firewall, backend log, and token source before retrying a mutating command. Never paste real tokens into a support report.

## Add or attach failed

### ID already exists

Add is not update. Edit the definition, explicitly deploy with `device update`, or detach it with `device remove` before adding again.

### Definition saved, operation failed

The YAML entry normally remains. Correct it first, then use `./fleet device start worker` to retry setup/start. For local/SSH cores this repeats environment/dependency/service setup; use it deliberately.

### Existing core was not detected

Local/SSH/exe.dev add selects attachment only if `/healthz` returns 200 within 2.5 seconds. A failed health probe selects installation unless `--attach` is given.

For a core you must not redeploy, force attach. This still requires a reachable authenticated API and host access to read `<home_dir>/backend.env`. It cannot fix a wrong endpoint or start a stopped core.

### Token cannot be read

SSH/exe.dev attach reads `FLEET_TOKEN` from the configured home, not from your client environment. Check the SSH account, `home_dir`, and file permissions. URL entries need a hidden token prompt, `--token-file`, `token_env`, or an imported token.

## SSH, sudo, or service failure

1. Verify the exact configured SSH target works with noninteractive authentication. SSH aliases need not match HTTP hostnames; set `--url` accordingly.
2. Confirm remote shell access, `curl`, `bash`, rsync, and writable code/home directories. Provisioning installs nvm and the configured Node version; arbitrary SSH hosts must supply other system prerequisites.
3. Check the configured service manager. Linux uses the user unit `meall-fleet-backend.service`; macOS uses `com.meall.fleet.backend` in the user's launchd domain.

Current managed core services run in user scope (`systemctl --user` on Linux, launchd on macOS), without sudo. A legacy system-level unit is a migration conflict, not a reason to run the installer as root; use `fleet migrate` and review the explicit cleanup instructions it prints.

If Node is missing during service installation, provision that device's configured version and inspect the reported path before installing the service again.

A hub service owned by another checkout is not replaced by full install or removed by full uninstall. Manage it from its owning checkout. An untracked `/etc/systemd/system/meall-fleet-backend.service` also blocks full uninstall's dependency cleanup.

## Provider login succeeded, but models fail

- `core providers` shows a saved credential, not a successful live provider request. Check expiration, account access, and the provider's supported authentication method.
- Login runs on the target core. Authenticating a provider on your laptop does not authenticate an SSH/Docker core.
- `core login` also changes the default provider and restarts. The lower-level `provider:login` only saves credentials; restart the core to refresh its model list.
- Use the model list advertised by that core. Multiple authenticated providers can coexist; see [configuration](configuration.md#authenticate-providers).

## A pack fails to activate or recover

Activation and recovery failures are isolated per pack. A pack that fails to load is marked inactive due to error — the reason appears in `./fleet core pack list TARGET`, the Web UI pack list and the TUI `/packs` output — while other packs recover normally and unaffected sessions keep working. Sessions that need the failed pack's definitions are not resumed (fail closed); the device no longer shows a device-wide "Recovery paused" stall for an isolated pack failure. Only a required dependency failure (an activated core pack that requires the failed pack) holds device recovery until the dependency is fixed.

To recover: re-run `./fleet core pack activate TARGET PACK_ID` and read the recorded reason from the pack list. Fixing the archive itself takes the reviewed-upgrade path ([packs](packs.md#upgrading-an-installed-pack)); installing a different archive over the failed pack without it is refused.

## Docker or desktop problems

### Build/daemon error

Confirm Docker Engine is running and your account can access it. The Tuxee/Chromium image builds from `apps/fleet-backend/Dockerfile.tuxee` and downloads/builds multiple components; first setup needs network access and disk space.

### Wrong port or inaccessible desktop

Use the add output/YAML to distinguish Fleet API (container 4780) from desktop HTTP (container 80). Both publish to loopback by default. Explicit host ports can collide; automatic selection is not a reservation against other processes starting afterward.

Edit `--port`, `--desktop-port`, or `--docker-bind` to recreate the managed container while retaining volumes. If using a proxy endpoint, pass the intended `--url` too.

### Existing container cannot attach

Its name must be `meall-fleet-ID` and label `meall.fleet.device` must match the ID. Attach refuses a stopped container; `device start ID` explicitly starts it once its definition is saved. Do not remove an unrelated container just to bypass the identity check.

### Password or old state persists

Tuxee may print its generated initial root password in trusted local container logs. Change it after login. Ordinary updates/restarts retain named volumes; they do not reset the desktop or Fleet data.

Destroy without purge intentionally retains volumes. `remove --destroy --purge` is the destructive form. See [remove semantics](devices-and-network.md#detach-stop-uninstall-destroy).

## Update, remove, or transfer surprises

- **Core updated, UI refresh failed:** fix the UI issue and run `./fleet service update`. The successful core deployment is not rolled back.
- **Old token stopped working:** rotation invalidates old copies after restart. Re-register other clients; old bundles do not contain the new token.
- **Device disappeared but core runs:** bare `device remove` detaches only. Re-add/attach with the correct endpoint.
- **Passphrase rejected:** use the exact 12–1024-byte UTF-8 value. One trailing newline is removed from passphrase files; other whitespace matters. Corrupted ciphertext also fails authentication.
- **Export refuses an existing file:** choose another destination, or use `--force` only when replacement is intended.
- **Import overwrote a definition:** incoming IDs win by default. `--keep-existing` retains matching local definitions/tokens, but incoming defaults still merge.
- **Core data is missing after purge/destruction:** restore host-level backups. Network bundles do not contain sessions, workspace, or the provider credential database.
