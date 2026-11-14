# Fleet backend

Fleet's device server runs on each machine that hosts durable agents. It owns harnesses, SQLite databases, tools, and the device filesystem. Clients connect using the device URL and bearer token through the compatible [v1 API](API.md).

```
Fleet web / Fleet TUI / curl ──HTTP + SSE, Bearer──► Fleet backend ──► sessions/<id>/agent.sqlite (pi-durable)
```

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
