# Architecture

Fleet runs agents on a **device backend**. The web UI, TUI, SDK and scripts send commands to that backend; they do not run its tools on the operator's machine.

## Follow a request

```text
Web / TUI / SDK / scripts
          │ HTTP JSON + bearer token
          ▼
Fleet backend (Node + Express)
  ├─ Store: device identity, session catalog, models and credentials
  ├─ Session harness → conversations, tools and durable tasks
  ├─ Shared App State harness → device-wide JSON document
  └─ Installed core packs → optional backend routes and browser components
          │
          └─ SSE snapshots and updates → clients
```

1. A client selects a backend device and authenticates with its token.
2. The backend resolves a session UUID and an agent's numeric conversation ID.
3. That session's pi-durable harness admits the request, stores progress and runs tools on the device.
4. Clients read the result through HTTP or observe it through SSE.

A **session** is one harness and one agent database. An **agent** is a conversation inside it: Main, an independent root, a fork or a task-owned subagent. See [Agents and sessions](agents-and-sessions.md) for their lifecycle.

A hub or proxy forwards requests to the selected device. Registry tokens stay in the hub/TUI process rather than public `NetworkDevice` objects. Provider credentials stay on the backend. See [Security](security.md) for the trust boundaries.

## Runtime and deployment

The backend requires Node 22.19 or newer; the checkout pins Node 26.13.1 LTS. Startup restores compatible pack definitions before opening and resuming persisted session/service work. It repairs review receipts and approved application intents before listening. Incompatible recovery-required packs remain visible but quarantine scheduling until explicit compatible recovery; they are not imported optimistically.

The default listener is `127.0.0.1:4780`. Binding to `0.0.0.0` also prints available IPv4 addresses. Fleet itself serves HTTP; HTTPS belongs at a proxy or another trusted transport boundary.

On a managed Linux core, tools run as the backend systemd system-service account. On a managed macOS core, tools run under the same user account that owns the launchd agent — the service is per-user, not a separate service account. A Docker sandbox changes the filesystem and process boundary, not the agent model: mount both persistent data and required workspaces. SSH, exe.dev and direct URLs describe how clients reach/deploy a device; execution still happens on that device, under the service manager of that host.

## Data layout and persistence

`FLEET_HOME` defaults to `${XDG_DATA_HOME:-$HOME/.local/share}/meall-fleet`. `FLEET_DATA_DIR` defaults to that home and selects the actual runtime store. The default environment file is `$FLEET_HOME/backend.env`.

| Path under `FLEET_DATA_DIR` | Contents |
|---|---|
| `catalog.sqlite` | Persistent device UID; session names, absolute cwd/DB paths and models; agent names; saved idempotency responses; spawned-session receipts; compaction settings; managed-agent mappings |
| `app-state.sqlite` | Device-wide App State, initialization/revision metadata and mutation receipts |
| `operator-inputs.sqlite` | Operator input request records (`id`, `requestKey`, state, `choices`); pending requests are marked `interrupted` on restart |
| `network.sqlite` | Hub/TUI client registry of configured devices |
| `deletions/`, `desktop-secrets/`, `device-operations/` | Client-side Docker delete intents, Docker desktop secrets and Web-UI device provisioning operation records |

The client registry lives at the `FLEET_HOME` root: `network.sqlite` holds configured devices, and `deletions/`, `desktop-secrets/` and `device-operations/` hold client-side Docker delete intents, Docker desktop secrets and Web-UI provisioning operation records. When a core and its clients share one machine, `FLEET_DATA_DIR` and `FLEET_HOME` coincide; on remote devices the core store and the client registry are separate directories on separate hosts.
| `sessions/<uuid>/agent.sqlite` | Conversation entries/configuration, task graph/checkpoints and conversation documents such as `demo.job-runs` |
| `sessions/<uuid>/artifacts/` | Immutable file blobs and publication receipts; visibility references remain in the session database |
| `archive/<uuid>-<timestamp>/` | Session database directory moved out of the active catalog by archive |
| `auth/credentials.sqlite` | Backend provider credentials; directory mode `0700`, database mode `0600` |
| `packs/<pack-id>/`, `active.json`, `draining.json`, `quarantined.json` | Installed bytes plus explicit admission/recovery state; replaced incompatible code is retained in `packs/.replaced/` |
| `pack-data/<pack-id>/` | Pack-owned persistence and host-managed private service harnesses |
| `pack-reviews/` | Exact archive snapshots, validation evidence, original targets and operator decisions |

Catalog, shared-state and session databases have adjacent `.lock` files to prevent concurrent Fleet processes from opening the same store. The catalog uses SQLite WAL mode.

On a fresh store, App State is initialized once:

```json
{"goal":"Explore durable agents","counter":0,"notes":[]}
```

`demo.workspace` is a retained per-conversation document; it is **not** the authoritative shared App State. App State lives in the separate device-wide database.

### Back up or move a device

1. Preserve the entire data directory and any session workspaces.
2. Stop the backend before a simple file-copy backup or path migration. A live SQLite copy must account for WAL state; copying only the main `.sqlite` file is insufficient.
3. Use the supplied path migration script when stored absolute workspace/database paths change; see [Install and upgrade](install-and-upgrade.md).

Archiving does not erase the database or workspace files. There is no archive restore or archive-retention API; manage retained files separately.

## Configuration and credentials

| Setting | Default | Purpose |
|---|---|---|
| `FLEET_TOKEN` | Required, at least 32 characters | Shared device API credential |
| `FLEET_DEVICE_NAME` | Hostname without `.local` | Display name |
| `FLEET_HOST` / `FLEET_PORT` | `127.0.0.1` / `4780` | Listener |
| `FLEET_START_DIRS` | `~/fleet-work` | Colon-separated browser starting roots; relative session cwd uses the first root |
| `FLEET_HOME` | XDG path above | Default data/env-file root |
| `FLEET_DATA_DIR` | `FLEET_HOME` | Effective runtime store |
| `FLEET_PROVIDER` | `openrouter` | Default provider; a built-in provider ID or `faux` |

Start directories are navigation defaults, **not filesystem access restrictions**. The backend attempts to create missing roots at startup. An authenticated client may select another existing directory accessible to the service account.

`GET /v1/device` advertises models and a `defaultModel` ID. Model references in requests are `{provider, modelId}`. Validation checks the registered provider catalog; a known model is not proof that its credentials or a later provider request will succeed.

Default model selection is `anthropic/claude-sonnet-5.5` for OpenRouter, `gpt-5.5` for `openai-codex`, `echo` for `faux`, and the provider's first model otherwise. `faux` is an explicit offline demo provider. Configure real provider credentials on the target device; clients never include them in session/config requests. See [Configuration](configuration.md).

## Pack boundary

State, durable jobs, history, orchestration, authenticated file publication and reviewed pack authoring are core capabilities. Installable packs ship optional extensions: the agent-scope `fleet-agent-safety` pack offers prompt guidance and Jev shell review, selected per agent once installed. Forks inherit optional selections but detach managed role identity; individual switches can leave a group partial.

Installed **core packs** use the public versioned SDK and run trusted backend code in the Fleet process. They can add tools, documents, durable tasks/jobs, managed agents, routes and runtime Web Components. Install is inactive. Activation loads definitions; draining stops new work while retaining admitted work and decision UI. Agents can propose immutable revisions, but a human must authorize the exact hash. See [Packs](packs.md), [Pack SDK](pack-development.md) and [Security](security.md).

## HTTP and event transport

`GET /healthz` is open. `/v1/*` requires `Authorization: Bearer <token>` or `X-Fleet-Token`. JSON commands and queries are separate from SSE observation.

Core SSE streams start with `hello` and current state, then send changes. They have no durable event cursor: reconnect for a fresh snapshot. Disconnecting a viewer never cancels work. See [Core API](core-api.md#sse-streams) for framing and [API reference](api-reference.md) for routes.

## What recovery does—and does not—guarantee

A session that cannot open stays in the catalog with an `error` and no active agents. Other sessions can still open. Successfully opened harnesses resume checkpointed work.

Durability is not exactly-once execution of arbitrary shell commands. A phase interrupted before its next checkpoint may run again. Provider requests, external effects and custom tools need their own replay policy. Job-specific receipts protect particular App State writes and tool starts; see [Tasks and jobs](tasks-and-jobs.md#observing-and-recovering-work).
