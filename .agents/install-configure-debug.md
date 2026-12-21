# Install, configure, and debug Fleet — agent runbook

A condensed operational runbook for AI agents. It summarizes
[install-and-upgrade](../docs/install-and-upgrade.md),
[configuration](../docs/configuration.md),
[devices-and-network](../docs/devices-and-network.md), and
[troubleshooting](../docs/troubleshooting.md); those documents are
authoritative.

## Golden rules

- Use the launcher (`./fleet`) from the checkout root. Do not hand-craft
  systemd units, launchd plists, or environment files.
- Read-only diagnostics first: `./fleet status --json`,
  `./fleet core status <id>`, service `status`. Commands such as
  `device start`/`device update` **mutate** a core; never use them as health
  checks.
- Never paste real tokens or `backend.env` contents into reports or logs.

## Install

```sh
./fleet install all          # full install: deps, UI build, local core, UI service
./fleet install --name core  # explicit local core ID
```

- Requires **Node.js 26.13.1 LTS** (backend minimum 22.19), `curl`, and
  network access. Linux needs systemd user+system managers; the core service
  may ask for a sudo password. macOS needs nothing privileged: everything
  installs per-user under launchd.
- Other platforms (Windows, non-systemd Linux): `./fleet install` refuses
  with a clear error; install components individually with
  `./fleet install network|ui|tui`.
- Default local core ID is `workstation`; an existing single local core is
  updated, not duplicated. Conflicting IDs, multiple local cores, or a UI
  service owned by another checkout cause a refusal — resolve, don't force.

Component-only setup: `./fleet install network` (SDK deps), `./fleet install ui`
(hub deps + build, or service update if this checkout's hub service is
installed), `./fleet install tui`. Foreground run without a service:
`./fleet ui` (hub) and `./fleet tui [device]`.

New cores default to provider `faux`. Configure a real provider before real
use — see "Provider authentication" below.

## Verify a healthy install

```sh
./fleet status                 # hub reachable, devices listed with session/agent counts
./fleet status --json          # full machine-readable network state
curl -s http://127.0.0.1:14781/healthz   # hub health (implicit in status)
./fleet core status local      # target core authenticated API
```

Defaults: hub `127.0.0.1:14781`, core API port `4780`. A Web app started
bare via npm uses port **4781** — do not confuse it with the launcher hub.

## Configuration map

| What | Where |
| --- | --- |
| Checkout network definitions | `fleet-network.yaml` at/above the invoke dir; `FLEET_NETWORK_FILE` overrides |
| Client registry | `${XDG_DATA_HOME:-~/.local/share}/meall-fleet/network.sqlite`; `FLEET_HOME` overrides root |
| Core home (env, token, logs, data) | `home_dir` per device, default `~/.local/share/meall-fleet` on the core host |
| Core environment file | `<home_dir>/backend.env` (mode 600; contains `FLEET_TOKEN`, `FLEET_PROVIDER`) |
| Hub address captured at install | `FLEET_HUB_HOST` / `FLEET_HUB_PORT` |
| Services | Linux: `~/.config/systemd/user/meall-fleet-ui.service`, `/etc/systemd/system/meall-fleet-backend.service`; macOS: `~/Library/LaunchAgents/meall-fleet-ui.plist`, `~/Library/LaunchAgents/com.meall.fleet.backend.plist` |

Template references: `apps/fleet-backend/deploy/` (core unit/plist,
`backend.env.example`) and `apps/fleet-web/deploy/fleet-ui.plist` (hub).

## Provider authentication

```sh
./fleet core login <target>    # interactive; runs on the target core, restarts it, sets default provider
./fleet core providers <target>  # shows saved credentials, NOT a live provider check
```

- Login is per core: authenticating on the workstation does not authenticate
  an SSH or Docker core.
- Saved credential + failing models usually means expiry, account access, or
  wrong auth method — re-login on that core.
- `provider:login` (lower level) saves credentials only; restart the core to
  refresh its model list.

## Device lifecycle

```sh
./fleet device add local|ssh|exe-dev|docker|url <id> [options]
./fleet device update <id>     # redeploy deps+service; also refreshes the hub if this checkout owns it
./fleet device start <id>      # repeatable setup/start for local/SSH; explicit start for saved definitions
./fleet device remove <id> [--stop|--uninstall|--destroy] [--purge]
```

Failure modes to remember:

- Add refuses an existing ID (edit or remove first).
- Add attaches an already-running core only if `/healthz` answers 200 within
  2.5 s; otherwise it installs. Use `--attach` to force attach of a core you
  must not redeploy (still needs a reachable API and readable
  `backend.env` on the host).
- Provisioning waits ~90 s for authenticated `/v1/device`; a timeout does
  not say whether the cause was service, network, or token. Check URL, port,
  firewall, `backend.log`, token source before retrying a mutating command.
- Bare `device remove` detaches only; the core keeps running.

## Docker sandbox debugging

- Fleet API inside the container is port **4780**; desktop HTTP is port
  **80**; both publish to loopback by default. Host port collisions are not
  reserved — recreate with edited `--port` / `--desktop-port` /
  `--docker-bind`.
- Identity: container name `meall-fleet-<id>`, label
  `meall.fleet.device=<id>`. Attach refuses stopped or mislabeled containers;
  do not delete unrelated containers to bypass the check.
- Logs: `docker logs meall-fleet-<id>`. Tuxee may print its initial root
  password in container logs — change it after login.
- Ordinary restart/update keeps named volumes; only
  `remove --destroy --purge` erases them.

## Service troubleshooting

### Hub (`meall-fleet-ui`)

```sh
./fleet service status        # systemd: is-active; macOS: launchctl print state
./fleet service start|stop|restart
```

- "status cannot connect" → hub not running, or a different
  `FLEET_HUB_HOST`/`FLEET_HUB_PORT` than the service was installed with.
- A hub service owned by **another checkout** is never replaced or removed
  from this one; manage it from its owning checkout.
- After editing source, `./fleet service update` rebuilds deps + UI and
  restarts only if it was active. `--if-installed` skips the no-service case.

### Core (`meall-fleet-backend`)

- Linux: system unit `meall-fleet-backend.service` —
  `sudo systemctl status meall-fleet-backend`. Restart/stop/rotation use
  noninteractive sudo; password prompts appear only in install/uninstall
  flows.
- macOS: launchd label `com.meall.fleet.backend` —
  `launchctl print gui/$(id -u)/com.meall.fleet.backend`. No sudo involved.
- Core logs: `<home_dir>/backend.log`. Hub logs: `$FLEET_HOME/ui.log`
  (macOS LaunchAgent) or `journalctl --user -u meall-fleet-ui.service`
  (Linux).
- If Node is missing at service install, provision the device's configured
  Node version first, then install the service again.
- An untracked `/etc/systemd/system/meall-fleet-backend.service` (Linux)
  blocks full uninstall's dependency cleanup — that core is not owned by the
  selected device entry.

## Update and data safety

- Back up a core's full data directory (SQLite + sidecars, packs, artifacts,
  `backend.env`, provider credentials) before version upgrades; stop the core
  first. Network bundles are **not** backups of core data.
- Rotation invalidates old tokens after restart; re-register clients.
- `uninstall` keeps data; `uninstall --purge` (type `PURGE`) erases core
  home, `$FLEET_HOME`, and the checkout's `fleet-network.yaml`.
- Corrupted exports fail authentication on import; passphrases are exact
  UTF-8 byte strings, 12–1024 bytes, and whitespace matters.
