# Packs

Packs add optional capabilities to Fleet. App State, durable jobs, history search, orchestration and coding tools are core capabilities; they need no pack activation. An installable pack is a ZIP with a root `fleet-pack.json`, an optional backend module, and an optional browser module.

Start here to install or operate a pack. To write one, use [Pack development](pack-development.md). For a larger example, see [Proactive Ops](proactive-ops-example.md).

## Install, review, then activate

Replace `TARGET` with a registered device name. Run from the checkout root:

```sh
./fleet core pack list TARGET
./fleet core pack install TARGET ./dist/my-pack.zip
./fleet core pack list TARGET
```

Installation leaves the pack **inactive**. It neither imports the backend entry nor serves pack assets. Review the archive's manifest, backend, browser code, and assets before proceeding. The CLI also prints a privilege warning.

```sh
./fleet core pack activate TARGET my-pack
```

Activation imports the backend entry, calls `register(host)`, enables its router, and allows authenticated asset requests. Explicit activations are saved and restored on backend restart. Failed restoration is logged and removes that activation root from the saved list.

## Scope: core and agent

| Scope | Applies to | Control |
|---|---|---|
| `core` | The whole core; backend routes and browser modules | Core pack activate/deactivate commands, TUI `/packs`, or the Web UI's Extend panel |
| `agent` | One agent's optional extension selection | Extend panel, TUI `/packs` or `/extend`, or agent pack API |

ZIP installation supports **core scope only**. The built-in **Fleet Agent Safety** pack (`fleet-agent-safety`) is agent-scoped and opt-in. It groups `system-prompts` guidance and `jev-damage-control` shell review; either can be enabled independently.

Extend nests optional extensions under their owning pack. `/packs` and `/extend` show the same membership. The agent pack switch enables or disables every member; an individual switch changes only that extension. State is `active` when all members are enabled, `partial` when some are enabled, and inactive when none are enabled.

Installed core pack activation remains device-wide. It starts or stops backend/UI integration, not every agent's optional extension selection. Core jobs and Fleet-owned Tasks/App State stay available regardless of these switches. See [Extensions](extensions.md).

## Dependencies and activation lifecycle

A core pack can name dependencies in `requires`. Fleet loads dependencies first and rejects missing packs, agent-scope dependencies, and cycles. Dependencies are pack IDs, **not version ranges**.

Fleet saves explicit activation roots separately from dependencies. A dependency remains active while another root needs it. Trying to deactivate or uninstall such a pack returns `409 conflict`; deactivate its dependents first.

If activation fails, Fleet attempts to stop packs successfully started during that operation. A module whose `register()` throws must clean up its own partially initialized resources. Neither behavior rolls back external side effects.

## Stop or remove a pack

```sh
./fleet core pack deactivate TARGET my-pack
./fleet core pack uninstall TARGET my-pack
```

Deactivation calls the backend cleanup callback, removes its router from future dispatch, and blocks new asset reads. Files stay installed. Dependencies no longer needed by any active root stop in reverse dependency order.

Uninstall deactivates first when necessary, then deletes the installed directory. **Data outside that directory survives**, including pack-owned databases in the core data directory.

Refresh open browser tabs after deactivation or replacement: already imported JavaScript cannot be unloaded. Pack replacement is uninstall followed by install; there is no in-place upgrade, automatic rollback, or external-data migration.

## Manifest and declared capabilities

`FleetPackManifest` lives in `apps/fleet-sdk/src/packs.ts`.

| Field | Contract |
|---|---|
| `id` | Unique against installed and built-in packs; `^[a-z0-9][a-z0-9._-]{0,63}$` |
| `version` | Reported string; no semantic-version compatibility enforcement |
| `title`, `description` | Human-readable strings |
| `activation` | `core` for ZIPs; `agent` for built-in bundles |
| `installed` | `true` in the SDK contract; list responses set it to `true` |
| `components` | All five arrays: `extensions`, `tools`, `jobs`, `ui`, `triggers` |
| `requires` | Optional unique, non-self dependency IDs |
| `runtime.backendEntry` | Optional; only `backend/index.mjs` is supported |
| `runtime.uiEntry` | Optional; only `ui/index.js` is supported |

Components have `id`, `title`, and `description`. UI metadata can add `element`, `entryKinds`, and `transcriptOnly`. Job metadata adds numeric `version`, `phases`, `inputs`, and `approval`.

These arrays advertise capabilities; they do not register implementations. Install-time validation checks the top-level shape, array groups, dependency IDs, and declared entry files, not every component record or the module's behavior. See the [authoring contracts](pack-development.md#backend-entry-contract).

The core job catalog uses `JobDef`, not just manifest component metadata. `JobDef.packId` is optional: absent means a core job with no pack activation prerequisite. A present ID identifies the owning optional pack.

## Runtime integrations

### Backend

`register(host)` receives `router`, `packId`, `packDir`, `dataDir`, and `store`. Routes on `host.router` run below authenticated `/v1`, after Fleet's built-in routes. Return an optional sync/async cleanup function for deactivation.

This is trusted code in the backend process. The `store` is Fleet's internal implementation, not a stable, generic tool-registration SDK.

### Web UI panels and transcript renderers

The UI entry registers custom elements and exports optional mappings:

```js
export const panels = { "panel-id": "my-pack-panel" };
export const transcriptRenderers = { "my.event.kind": "my-pack-transcript" };
```

The Inspector adds panel tabs from active pack manifests. Transcript renderers require matching declared `entryKinds` and module exports; otherwise Fleet uses its ordinary event renderer. See [the exact component protocol](pack-development.md#browser-entry-contract).

## API, authentication and operations

All these routes require the device token (`Authorization: Bearer …` or `X-Fleet-Token`). Browser modules use the hub's `/api/devices/:deviceId/v1/...` proxy instead of handling device tokens.

| Method and device path | Operation |
|---|---|
| `POST /v1/packs/install` | ZIP body; `application/zip` or `application/octet-stream`; installs inactive, returns `201` |
| `GET /v1/packs` | Built-in and installed manifests; core packs include global activation state |
| `POST /v1/packs/:id/activate` | Activate dependency closure |
| `POST /v1/packs/:id/deactivate` | Stop unless required by another active root |
| `DELETE /v1/packs/:id` | Uninstall archive contents |
| `GET /v1/packs/:id/assets/*asset` | Read an active installed pack file |
| `PATCH /v1/sessions/:s/agents/:a/packs/:pack` | `{ "enabled": boolean }`; toggle a built-in agent bundle |

`DpiClient` provides `packs()`, `installPack(Uint8Array)`, `activatePack(id)`, `deactivatePack(id)`, and `uninstallPack(id)`. Install ZIPs through the CLI or SDK: the browser hub proxy accepts JSON writes, not binary uploads.

## Security, trust and limitations

**Activation is the trust gate, not a sandbox.** Backend modules have core process privileges; browser modules have the Fleet origin's privileges and can make authenticated Fleet requests. Fleet does not sign, scan, or permission-isolate packs. See [Security](security.md).

Extraction limits are 64 MiB compressed, 128 MiB unpacked, and 4,096 ZIP entries. Fleet rejects unsafe paths, encrypted entries, and compression methods other than stored/deflate. Extraction checks do not establish that code is safe.

There is no manifest minimum-host-version field, dependency version solver, or pack ABI check. Test against the intended Fleet revision. Keep durable task/document versions compatible separately when using internal runtime integrations; changing the manifest version does not migrate persisted work.
