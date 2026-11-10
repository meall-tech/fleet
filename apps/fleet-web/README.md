# Fleet web

The web interface for the Durable Agent Network. The hub keeps the device registry, injects tokens into proxied REST requests, and multiplexes device, session, and agent streams into one SSE connection per browser tab. Fleet web runs no agents; they run on devices with the Fleet backend. The Vue client uses models from [`fleet-sdk`](../fleet-sdk).

## Run

From the repository root:

```bash
./fleet setup ui       # install dependencies once
./fleet ui             # start the hub at http://localhost:14781
```

For development with Vite hot reload, run `npm run dev` from this directory. `npm run build` checks and builds the web UI.

| Option | Default | Meaning |
|---|---|---|
| `--port` / `FLEET_HUB_PORT` | `4781` | hub port |
| `--host` / `FLEET_HUB_HOST` | `127.0.0.1` | bind address |
| `FLEET_HOME` | `${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet` | registry home; default registry: `${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet/network.sqlite` |
| `FLEET_NETWORK_FILE` | `fleet-network.yaml` | optional device seed configuration |

The hub reads `fleet-network.yaml`; register devices with `npm --prefix apps/fleet-sdk run net -- register <id> --token <token>`.

## Hub API

| Route | Purpose |
|---|---|
| `GET /api/network` | devices with live status, device info and last known tree (never tokens) |
| `POST /api/devices/:id/check` | probe a device now |
| `GET`/`PUT /api/ui-state/:key` | selection, panel layout and tree width |
| `GET /api/stream` | the tab's SSE connection |
| `PUT /api/stream/:streamId {subs}` | subscribe to device, session, and agent streams |
| `ALL /api/devices/:id/v1/*` | REST proxy with the device token injected |

`guard.ts` rejects unknown Host headers, cross-origin requests, and non-JSON writes.

## Layout

```text
apps/fleet-web-hub/src/   routes, status monitor, REST proxy, stream mux, guard and config seed
apps/fleet-web-fe/src/    Vue interface, client state, stream, commands and components
tests/                    hub, browser, device and network integration suites
```
