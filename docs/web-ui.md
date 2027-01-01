# Web UI

Use Fleet Web to browse devices, open agent conversations, steer work, and inspect tasks. Agents run on their cores: closing a browser tab does not stop them.

The local **hub** serves the Vue frontend, remembers your view, and connects it to registered cores. It can run without a local core.

## Start

The [one-command installer](install-and-upgrade.md) starts the hub service. Open **http://127.0.0.1:14781/**. For a foreground hub instead (do not run a second hub on the same port):

```sh
fleet ui
```

The release binary includes the frontend; npm and a checkout are not needed. `fleet service status` checks the hub service; `fleet service core status` checks the separate core.

## Develop (checkout only)

From the checkout root:

```sh
./fleet install ui
./fleet ui
```

Open the URL printed by the launcher; its default UI port is `14781`. The standalone hub defaults to `http://127.0.0.1:4781`.

For hot reload:

```sh
npm --prefix apps/fleet-web run dev
```

`npm --prefix apps/fleet-web start` runs the normal hub; `npm --prefix apps/fleet-web run build` type-checks frontend/hub and builds the frontend. See [Development](development.md) for dependencies.

Standalone hub options `--host` and `--port` override `FLEET_HUB_HOST` and `FLEET_HUB_PORT`. Keep the hub on loopback unless you have deliberately secured remote access: it has device tokens and **no login of its own**. See [Security](security.md).

## Open a conversation

1. Attach a running core through **Network → Manage devices** using its URL and token; see [devices](devices-and-network.md). The release binary embeds Docker/exe.dev source inputs; Docker, SSH and rsync remain external prerequisites.
2. Start Fleet Web and find a device in the network sidebar.
3. Select a session, then an agent. Roots, forks, and subagents share the tree.
4. Use the conversation to send messages and inspect tool activity. Use the Inspector for session settings, Tasks, Tools, and Extend.

Device and agent streams update the view while it is open. An unavailable device can retain its last-known tree; that is not proof that work is still running or stopped.

## Multiple conversations and layouts

Enable **Dock layout (beta)** in Settings on desktop (at least 1100px wide) to
open conversations in separate tabs and drag tabs into split groups. Session,
App State, Tasks, Tools, Extend, job details, device pages and pack panels retain
the conversation/device that opened them, even after selection changes. Layouts
persist across reloads. Turn the setting off to return to the classic layout.

Mobile uses a flat conversation tab strip, never a draggable/split grid. Each
open conversation keeps its own draft and background feed. Use the right-hand
Inspector for panels on mobile; desktop conversation headers offer shortcuts
and a **More** menu as space allows.

The Network sidebar stays available: collapse it to a device rail or resize its
edge on desktop. **Everything**, **Active** and **Archive** are exclusive filters.
Open **Hub operations** beside Settings to manage registered devices.

## Composer and tool activity

The composer context bar fills to the reserve boundary, with a marker for
background compaction. Its percentage measures progress toward the next
compaction threshold, rather than total lifetime token usage. Click it to open
Session context settings. Model and prompt-mode selectors remain keyboard
accessible; stop uses red feedback rather than the theme accent.

Tool headers show compact command/path/query previews and short failure details.
Bash commands wrap to at most three lines. Expanding keeps the same header and
reveals all input fields and results; Tree/Raw (and Table where available) use
an arrow-key-navigable filter switcher. Pending and Running headers shimmer;
reduced-motion preferences disable the animation.

## Long conversation history

The initial agent snapshot is bounded (512 KB entry budget), so a long conversation arrives truncated and the transcript shows the newest entries. Scroll to the top of the transcript to page in older entries: Fleet requests the next page from the device (`GET /v1/sessions/:s/agents/:a/entries`, cursor-paged) and prepends it above the current view, keeping the scrolled content in place.

Paging stops when the beginning of the conversation is reached, deduplicates entries already rendered, and restores the same scroll position after each page. If a page fetch fails, the pager stays at the top and remains retryable — scroll or click again to refetch. The full history always stays on the device; the UI only pages it in on demand.

## Archive agents

Agent rows in the tree and the AgentView header offer **Archive agent** with a confirm dialog: it stops the agent's work (including owned subagents) and hides it from the tree, without deleting anything. The **Archive** filter in the sidebar shows an archived-only view where agents can be unarchived; history, receipts and artifacts return unchanged. Session rows show how many agents are archived.

## Operator input requests

Pending requests for the selected session appear above the composer, including requests from subagents. Reply or cancel each request in place. Secret replies use a password field with browser autocomplete disabled; clear or leave the session when finished, especially on shared devices. Supported Fleet CLI integrations and explicitly instrumented adapters can request regular, secret, or choice input; arbitrary terminal applications are not prompt-aware by default.

Approved pack JavaScript receives the reply transiently and may use a secret to send input to its command. The agent model does not receive the reply through a tool or transcript, and the value is not stored as durable history. Treat activated pack code as trusted; see [pack trust boundaries](packs.md#security-trust-and-limitations).

## Registry, status, and UI state

The shared local registry is:

```text
${FLEET_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet}/network.sqlite
```

At startup, the hub can seed it from `fleet-network.yaml`; `FLEET_NETWORK_FILE` selects another file. The registry stores tokens, device identity/status/tree metadata, and UI preferences. Browser-facing `/api/network` data excludes device tokens.

| Device state | What to do |
|---|---|
| `checking` | Wait for the probe |
| `online` | Open a session/agent |
| `offline` | Check reachability and whether the core is running |
| `unauthorized` | Correct/register the device token |
| `mismatch` | Resolve the saved device UID versus the core now answering that URL |
| `incompatible` | Use a core speaking API v1 |

Offline retries back off from one to 30 seconds. Authentication, identity, and API-version problems retry more slowly. A manual check triggers a fresh probe through `POST /api/devices/:id/check`.

Selection, panel layout, and tree width are saved through `/api/ui-state/:key`. Provider credentials and execution state belong to the cores, not the UI preference store. See [Configuration](configuration.md) and [Devices and Network](devices-and-network.md).

## Core capabilities and optional switches

**Tasks** and **App State** are core surfaces. State, jobs, history and orchestration need no pack activation; read-only filters and managed-agent restrictions still apply to model-facing tools.

In **Extend**, optional extensions are nested under their owning pack. Installed core packs activate device-wide; optional agent packs affect only the selected agent. The Safety group contains independent prompt-guidance and Jev-review switches. Its group switch changes both members: all enabled is active, some enabled is partial, and none enabled is inactive. Changing one member does not change the other.

## Installed UI packs and limits

1. Install a reviewed ZIP on the core with the [pack CLI](packs.md#install-review-then-activate).
2. Select that core and open the Inspector's **Extend** tab.
3. Activate the core pack. Agent bundles have separate per-agent toggles.
4. Open the panel tab supplied by the pack. Reload if installation happened outside the UI.

Fleet discovers panel metadata and dynamically imports the pack's browser entry. Generic **Web Components** supply both panel tabs and custom transcript cards; no Web UI rebuild is needed. ZIP agent packs are not supported.

**Fleet Watcher uses this generic mechanism.** Its dashboard and incident review card come from the optional `fleet-watcher` archive. There is no Fleet-owned special Proactive tab renderer. See [the walkthrough](watcher-example.md).

Pack activation runs trusted code. Deactivation stops new work while a draining pack retains recovery decisions and the assets needed to display them. Inactive packs stop serving their UI. Already imported JavaScript cannot be unloaded; refresh after replacing a package version. See [pack trust boundaries](packs.md#security-trust-and-limitations).

### Dynamic component protocol

The UI entry exports optional maps:

```js
export const panels = { "panel-id": "my-pack-panel" };
export const transcriptRenderers = { "my.event": "my-pack-event" };
```

- Panels match manifest component IDs; the manifest `element` is a fallback tag. Components marked `transcriptOnly` do not get tabs. A component's optional `icon` (kebab-case lucide descriptor; see [Pack development](pack-development.md#browser-entry-contract)) sets the inspector tab glyph; unknown values fall back to the puzzle glyph.
- Transcript cards require a declared matching `entryKinds` value and an exported renderer mapping. Import failure falls back to ordinary event rendering.
- Core packs can supply active or draining recovery UI. Agent bundles remain eligible while a relevant member is selected.
- The host supplies selection attributes; transcript cards also receive `entry` and `data` properties. A panel can dispatch `fleet-navigate-agent` to select a conversation.

Use [Pack development](pack-development.md#browser-entry-contract) for the full attribute/property contract, a working panel, navigation payloads, and module-cache limitations.

## Files and pack reviews in chat

Published files are ordinary conversation attachments, not paths on your computer. Images display directly, video/audio have native controls, PDF has an explicit viewer, and text/code previews are bounded and escaped. Every attachment offers the complete file. See [Files and media](artifacts.md) for supported types, security and remote transport.

Agent-authored packs post a normal conversation review card. It shows the exact archive hash, requested scope, declared access and authoritative validation report. Approve or decline there, or use the same request from the CLI/TUI. The core owns the decision; an agent's prose cannot approve itself. See [Agent-authored packs](agent-authored-packs.md).


## Hub and core responsibilities

| Hub on your workstation | Core on each device |
|---|---|
| Registry, device probes, browser preferences | Sessions, agents, workspaces, execution |
| Static frontend, REST proxy, SSE multiplexing | Device authentication, provider credentials |
| Loads pack UI into the browser | Installs packs and runs backend entries |

The hub does not provision devices, host agents, or migrate provider credentials between cores. See [Architecture](architecture.md).

## REST proxy and credentials

Browser requests go to `/api/devices/:id/v1/...`. The hub injects the device token upstream, never into media URLs. JSON bodies and idempotency headers pass through; binary responses stream with backpressure, range/ETag headers, safe disposition, CSP and cache policy intact. Redirect locations are not forwarded with credentials.

Unknown devices return `404`; devices not online or without a token return `503`. Transport failures return `502` before headers, or terminate an already-started stream. Browser disconnects cancel upstream reads. Long media streams do not have a fixed whole-response timeout.

The API guard checks Host headers and rejects cross-origin requests and non-JSON POST/PUT/PATCH writes. Binary ZIP uploads therefore belong in the CLI/SDK, not this proxy. Device APIs require their own token; only the core's `GET /healthz` is unauthenticated.

## Event streams and tree

Each tab opens one `GET /api/stream` SSE connection, receives a stream ID, then replaces its subscriptions using `PUT /api/stream/:streamId` with `{ "subs": [...] }`.

Supported subscription keys:

| Key | Updates |
|---|---|
| `network` | Registry/live status |
| `<device>/device[?docs=...]` | Core tree/activity and optional documents |
| `<device>/session/<sessionId>` | Session agents, tasks, usage |
| `<device>/agent/<sessionId>/<agentId>[?docs=...]` | Agent snapshot, events, inbox, optional documents |

The hub authenticates upstream streams and tags frames with their subscription keys. Reconnection provides fresh snapshots rather than replaying all missed history. Streams observe work; closing them does not stop it.

The REST proxy rejects `/events` paths. Arbitrary pack SSE endpoints are not automatically added to the mux; pack panels may use REST polling instead. See [API stream contracts](api-reference.md#streams).

## Hub API summary

| Route | Purpose |
|---|---|
| `GET /api/network` | Token-free registry view, status, info, last tree, icon descriptor |
| `GET /api/network/management` | Management authorization state; loopback-only callers receive the operator key when enabled |
| `POST /api/network/management/attach-url` | Attach a URL device from the browser |
| `POST /api/network/management/attach-docker` | Attach a Docker sandbox device |
| `POST /api/network/management/provision` | Start a browser-driven device provisioning operation |
| `POST /api/network/management/provision-status` | Poll that operation's progress record |
| `POST /api/network/management/detach` | Remove a device from the registry |
| `POST /api/network/management/device-icon` | Set/clear a device's icon descriptor (`{id, icon}`) |
| `POST /api/network/management/docker-power` | Start/stop a Docker device's container |
| `POST /api/network/management/docker-delete` | Request deletion of a Docker device (recorded as a `deletions/` intent) |
| `POST /api/network/management/desktop` | Open the Docker device's desktop session in the browser, or reveal its password |
| `POST /api/devices/:id/check` | Probe device; send JSON (for example `{}`) |
| `GET` / `PUT /api/ui-state/:key` | Read/write browser preferences |
| `GET /api/stream` | Open a tab's multiplexed SSE connection |
| `PUT /api/stream/:streamId` | Replace subscriptions |
| `ALL /api/devices/:id/v1/*` | Authenticated device REST/asset proxy |
| `GET /api/notifications/feature`, `/api/notifications/vapid`, `/api/notifications/register-token` | Browser push-notification feature state, VAPID public key and scoped service-worker registration token (the token route is reachable from remote browser installs; unknown hosts are still rejected) |
| `POST /api/notifications/subscriptions`, `DELETE /api/notifications/subscriptions/:id` | Store/remove a browser push subscription (authorized) |
