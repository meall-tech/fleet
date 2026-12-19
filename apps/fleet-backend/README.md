# Fleet backend

Fleet's device server runs on each machine that hosts durable agents. It owns harnesses, SQLite databases, tools, and the device filesystem. Clients connect using the device URL and bearer token through the compatible [v1 API](API.md).

```
Fleet web / Fleet TUI / curl ──HTTP + SSE, Bearer──► Fleet backend ──► sessions/<id>/agent.sqlite (pi-durable)
```

## Single-binary distribution (PoC, #175)

A self-contained `fleet-backend` executable can be built with Bun (`bun build --compile`); it embeds all npm dependencies, so no Node/npm install is needed on the target machine. Pack backends are still loaded from disk at runtime (user-installed pack data lives under `$FLEET_HOME`, never inside the binary).

```bash
cd apps/fleet-backend
npm run build:binary                 # dist/fleet-backend-bun (linux-x64)
npm run build:binary bun-linux-arm64 bun-darwin-x64 bun-darwin-arm64   # cross-compile
```

**Monorepo install note (review feedback, #175):** Fleet has no bun/npm workspace config — each app under `apps/` carries its own `package.json` and lockfile, and their `node_modules` are installed separately. The backend bundles `fleet-sdk` sources, which import `@earendil-works/pi-durable` (and other runtime packages) from fleet-sdk's own `node_modules`. So every app the backend bundles needs one `bun install` before the binary build; a bare `bun install` in `apps/fleet-backend` alone fails with `Could not resolve: @earendil-works/pi-durable`. The build script (`scripts/build-backend-bun.mjs`) handles this itself: it probes `apps/fleet-backend` and `apps/fleet-sdk` for the packages Bun must resolve and runs `bun install` in any app whose dependencies are missing or incomplete, failing with a clear message when the machine is offline. If you build on a fully offline machine, run `bun install` (or `npm ci`) in each app on a networked machine and copy the `node_modules` over, or use checkout mode (`./fleet`) instead.

`npm run build:binary` (scripts/build-backend-bun.mjs) accepts Bun compile targets; the default is the host target (`bun-linux-x64`). A GitHub workflow (backend-binary-bun.yml) builds the four targets and uploads the binaries as artifacts.

### Full-distribution binary (#175): backend + Web UI + TUI + launcher CLI

`npm run build:full` (scripts/build-fleet-bun.mjs) builds a single `fleet` executable that covers what the `./fleet` launcher does, without Node/npm or a checkout at runtime:

- `fleet serve` (default) — the fleet-backend server, as before.
- `fleet ui` — the Web UI hub; the built frontend (vite dist) is embedded with `bun build --compile --asset` and served in memory. `FLEET_HUB_HOST`/`FLEET_HUB_PORT` behave exactly as in checkout mode.
- `fleet tui [device...]` — the TUI. Same behavior as checkout mode except raster *image* previews: `sharp`'s native addons cannot be embedded by `bun build --compile`, so image artifacts surface a per-artifact "unavailable in the single binary; use /artifact save" message instead. Everything else (device selection, sessions, text/markdown rendering) is unchanged.
- `fleet status [--json]`, `fleet service install|update|start|stop|restart|status|uninstall` (with `service update [--if-installed]`), `fleet install`, `fleet uninstall [--purge]` — launcher-level parity. The installed systemd user unit / launchd plist point at the binary's own path with `ui` as the argument (`ExecStart=<binary> ui`), keep the launcher's refuse-to-replace guard (and uninstall refuses to remove another checkout's service), and data stays in `$FLEET_HOME`.

Build requirements: `bun install` in every bundled app (fleet-backend, fleet-sdk **and fleet-tui** — handled automatically by the build script; a clean build fails otherwise, see #175 review feedback) plus node/npm for the one-time frontend build (`npm ci` + vite in apps/fleet-web). `FLEET_BUN_SKIP_WEB_BUILD=1` reuses an existing `apps/fleet-web/apps/fleet-web-fe/dist`.

The binary identifies itself with `fleet --version` (prints the repo's own release-train version: the build syncs it from the repo's latest GitHub release, e.g. v1.1.0, with the checked-in package.json value as the offline fallback — not the pi-* dependency family version); CI checks it and uploads SHA256SUMS next to every binary artifact so deployed binaries can be verified.

Binary-mode `install` differences from checkout `./fleet install`: there is no pack bundle or per-device backend provisioning (no checkout to deploy); the hub runs and devices are attached from the Web UI (management endpoints) or a source checkout's `./fleet device ...`. `service update` rewrites the unit/plist so the service picks up a replaced/moved binary (there is no web build to rebuild); `--if-installed` skips quietly when no service for this binary is installed, matching the launcher.

**Coexistence with checkout mode:** the `./fleet` launcher and the checkout flow are unchanged and remain the primary development and distribution path. The binary reads the same `FLEET_HOME` configuration (`backend.env`, `FLEET_*` variables, CLI flags) as `npm start`, so a machine can run either — point them at the same `FLEET_HOME` only one at a time, as with any two backend processes. Pack compatibility checks and the device's pi-durable version report behave identically because the pi-durable manifest is bundled at build time (src/pi-durable-version.ts).

## Run locally

Requires Node 22.19 or newer (`.nvmrc` pins 24).

```bash
cd apps/fleet-backend && npm ci
npm run token
npm start
```

The token tool creates `$FLEET_HOME/backend.env` (default `${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet/backend.env`). Backend data defaults to `$FLEET_HOME` (the same app data root).

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `FLEET_TOKEN` | required, ≥32 chars | bearer token for `/v1` calls |
| `FLEET_DEVICE_NAME` | hostname | name shown to clients |
| `FLEET_PORT` / `FLEET_HOST` | `4780` / `127.0.0.1` | listen address |
| `FLEET_START_DIRS` | `~/fleet-work` | colon-separated session start directories |
| `FLEET_DATA_DIR` | `$FLEET_HOME` | catalog, app state, sessions, and archive |
| `FLEET_HOME` | `${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet` | app data/config root |
| `FLEET_ENV_FILE` | `$FLEET_HOME/backend.env` | environment file to load |
| `FLEET_PROVIDER` | `openrouter` | default provider for new sessions; any built-in provider or `faux`. Authenticated providers are listed alongside the default model; `faux` remains the default when selected |

The Codex OAuth credential is stored in `$FLEET_DATA_DIR/auth/credentials.sqlite` with owner-only permissions. Use `npm run codex:login` and `npm run codex:logout` from this directory to manage it.

## Network operations

The shared device registry and deployment CLI are in [`../fleet-sdk`](../fleet-sdk). For example, from the repository root:

```bash
npm --prefix apps/fleet-sdk run net -- status
npm --prefix apps/fleet-sdk run net -- up <device>
npm --prefix apps/fleet-sdk run net -- deploy <device>
npm --prefix apps/fleet-sdk run net -- restart <device>
```

The API remains `/v1`; the backend uses Fleet configuration names and the Durable Pi protocol.

## Migrating persisted paths

When moving a backend data directory or workspace, stop the backend and run `node scripts/migrate-fleet-paths.cjs CATALOG OLD_DATA_DIR NEW_DATA_DIR OLD_WORK_DIR NEW_WORK_DIR`. It transactionally updates the catalog's stored session database and working-directory paths.
