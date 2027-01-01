# Packs

!!! note "Release binary vs checkout tools"
    The release binary supports `fleet pack build`, `fleet pack validate`, `fleet pack validator`, pack review/management, and `fleet browser bridge`. Examples using `./fleet` or `npm` retain the source-checkout workflow. Docker runtime validation needs Docker Engine; compiling a pack that imports third-party packages requires those dependencies in the pack workspace. See [CLI scope](cli-reference.md).

Packs add optional capabilities to Fleet. App State, durable jobs, history search, orchestration, file publication and coding tools belong to the core; they need no pack activation.

A pack can add tools, instructions, extensions, durable workflows, watchers, Web UI panels and conversation components. Its ZIP contains the implementation, not just a list of desired features. See [Pack development](pack-development.md) to write one or [Agent-authored packs](agent-authored-packs.md) to have an agent propose one for review.

## Install, review, then activate

For an operator installing a reviewed archive:

```sh
./fleet core pack install TARGET ./dist/my-pack.zip
./fleet core pack list TARGET
./fleet core pack activate TARGET my-pack
```

`TARGET` is a configured core, including a URL-managed connection. Installation leaves the archive inactive. Activation executes reviewed backend code and makes its browser modules available to connected clients.

For agent-created code, use the durable review workflow instead. It binds approval to the exact archive SHA-256 and target agent. An agent cannot approve through an agent tool merely because it built the pack.

Do not put credentials in a pack. Both backend and browser code execute with Fleet privileges after activation; the manifest is not a sandbox or an automatic security review.

## Scope: core and agent

| Control | Effect |
|---|---|
| Device-wide pack activation | Start or stop the pack's backend/UI integration on this core |
| Optional extension switch | Change the selected agent's capabilities on its next request |
| Per-agent bundle switch | Enable or disable its optional member extensions together |
| Managed role | Maintain a pack-owned canonical agent with required role extensions/policy |

ZIPs install device-wide runtimes. They can contribute optional extensions shown inside their pack card. The **Fleet Agent Safety** pack is agent-scope and opt-in: installed once, then selected per agent; its prompt guidance and Jev review remain independent.

A selected agent can have some optional members enabled and others disabled. Whole-bundle controls and individual controls share the same ownership catalog and show partial state. Core capabilities stay available regardless of optional choices.

Activating a device-wide pack is not permission to silently enable its tools for every existing agent. Reviewed proposals record the exact agent and extension selection. Managed agents are created through the pack's own workflow, not by treating a role extension as a general-purpose switch.

## Dependencies and activation lifecycle

Dependencies are named in `requires`. `compatibility.packVersions` can additionally constrain their release versions. Fleet checks missing/incompatible dependencies, cycles, SDK/API/engine compatibility and contribution collisions before admitting work.

The lifecycle distinguishes:

- **Inactive:** installed but not accepting work or executing its runtime.
- **Active:** runtime loaded; selected capabilities and new-work routes are available.
- **Draining:** new work/producers stopped, while existing work retains definitions, resources and recovery decisions.

Definitions must be loaded before a session resumes. A task cannot recover if its implementation has been removed just because an extension switch is off. Draining state persists across restart, and read/decision UI remains available while recovery needs it.

Failure is isolated per pack. When a pack fails to load at activation or recovery, the failure is recorded and surfaces in the pack list ("inactive due to error", with the reason), while the other packs continue recovering and sessions keep working. Only an activated core pack whose saved definitions require the failing pack as a dependency holds device recovery — a required recovery pack must never resume sessions without its definitions. Re-activating the failed pack clears the recorded failure; fixing the archive requires the reviewed-upgrade path below.

Explicit activation roots and dependencies are tracked separately. A dependency cannot be removed while another installed or active pack requires it. Changing package versions does not migrate task checkpoints automatically.

Failed activation must not overwrite another owner's tools or leave half-published contributions. A module that throws before returning its runtime must still clean up resources it acquired itself. No lifecycle action can undo external effects already performed by a tool.

## Stop or remove a pack

```sh
./fleet core pack deactivate TARGET my-pack
./fleet core pack list TARGET
./fleet core pack uninstall TARGET my-pack
```

Deactivation may return while the pack is draining. Finish or stop its live durable work using the normal controls. Do not interpret the disappearance of new-work admission as permission to delete recovery data.

Uninstall refuses unsafe removal while durable work, managed-agent references or dependencies still require the pack. Session archival may be necessary to retire managed identities. It removes installed package files, not unrelated persistent data or already-imported JavaScript in an open browser tab.

Reload open Web UI pages after replacing package versions. Browser custom-element definitions cannot be reliably unloaded and redefined in place.

### Incompatible legacy packs

Older executable archives may lack the new SDK compatibility declaration. Fleet does not import them optimistically. If saved activation/recovery requires such a pack, it holds persisted session scheduling and reports the recovery problem while keeping catalog, review and installation APIs available.

For an incompatible, inactive and unloaded legacy archive, an operator can install a compatible archive with the same ID. Fleet retains the previous extracted code as migration backup and preserves databases and managed identities. New bytes remain inactive: a saved activation of old code does not authorize its replacement.

```sh
./fleet core pack install TARGET ./dist/fleet-watcher.zip
./fleet core pack activate TARGET fleet-watcher
```

Explicit activation supplies compatible definitions before held work resumes. Do not erase the data directory or create a new core identity to work around the warning.

### Upgrading an installed pack

A plain `install` of a different archive over an installed pack is refused ("already installed with different or unknown archive bytes") so that no reviewed code is replaced behind an operator's back. Two explicit paths replace installed bytes:

- **Reviewed upgrade** (any pack, including one with durable work or managed agents): build the new archive with the same stable pack ID and a greater semantic version, submit it through the proposal workflow, and approve the exact SHA-256. Approval is not reused if the installed baseline changes before application: Fleet refuses the stale proposal and requires fresh review.

  When the operator applies the approved proposal, Fleet drains live work first: new submissions stop, in-flight jobs get a bounded window to settle (10 minutes by default, overridable on the core via `FLEET_PACK_UPGRADE_DRAIN_TIMEOUT_MS`), and the pack's data directory and managed identities are preserved. The candidate archive is fully validated — manifest, diagnostics and an activation-level import of the backend entry — *before* the old version is torn down.

If the drain does not settle, the upgrade is refused with a conflict error and the pack is restored active with its work untouched; if validation or the swap fails, Fleet rolls back byte-identically to the previous archive. Either way a failed upgrade never leaves the device worse, and it never grants permission to delete user state. Keep durable job definition versions unchanged unless checkpoint migration is required.
- **Bundle refresh** (bundled pack shipped with the core): `fleet core pack bundle-install TARGET --refresh` allows bundle provisioning to replace the installed archive with the bundled bytes (the API equivalent is `POST /v1/packs/install?refresh=1`). The same drain-then-validate-then-swap semantics apply; without `--refresh`, bundle provisioning stays non-replacing.

Reload open Web UI pages after an upgrade, since browser custom-element definitions cannot be redefined in place.

## Manifest and declared capabilities

`FleetPackManifest` is defined in `apps/fleet-sdk/src/packs.ts`; the Node runtime contract is in `src/node/pack-host.ts`.

| Field | Meaning |
|---|---|
| `schemaVersion` | Manifest schema; new executable packs use `1` |
| `id`, `version` | Stable pack identity and release version |
| `title`, `description` | Review and discovery text |
| `activation` | `core` for installable device-wide runtimes; `agent` for packs whose optional extensions are selected per agent |
| `compatibility.sdk` | Supported public Pack SDK version |
| `compatibility.fleetApi` | Minimum and maximum Fleet API version |
| `compatibility.piDurable` | Supported engine version/range |
| `requires`, `compatibility.packVersions` | Dependency IDs and optional release ranges |
| `access` | Declared filesystem/network/process/browser/credential access for review |
| `runtime` | Optional `backend/index.mjs` and `ui/index.js` entries |
| `components` | Required `extensions`, `tools`, `jobs`, `ui`, `triggers` arrays |

Component records advertise IDs, titles and descriptions. UI records can declare custom elements and transcript entry kinds. Jobs also declare phases, input specifications, versions and approval requirements. Metadata alone does not register a tool, job or watcher.

New installs validate archive structure, component shape and compatibility without importing candidate code. Existing incompatible manifests remain inspectable/removable for migration; being listed is not permission to execute.

The core job catalog uses `JobDef`. Its optional `packId` identifies an owning optional runtime; omitted means a permanent core job.

## Runtime integrations

The backend exports `register(host, context)` and returns a `PackRuntime`. It contributes session definitions through the public host instead of receiving private `Store` internals.

The host manages canonical agents, service harness storage, model resolution, declared credential access, events and artifact delivery. Packs own their domain logic and resource lifecycle. Fleet Watcher and Fleet Browser use the same contract available to other packs.

Browser modules register custom elements and export panel/transcript mappings. Fleet discovers them from the active or draining core at runtime. The local Web UI does not need a rebuild for each installed pack.

## API, authentication and operations

All device paths require the Fleet token. Browser modules use the authenticated hub proxy rather than handling device tokens.

| Method and path | Operation |
|---|---|
| `POST /v1/packs/install` | ZIP body; install inactive |
| `GET /v1/packs` | Manifests, lifecycle, compatibility diagnostics and archive hash |
| `POST /v1/packs/:id/activate` | Activate compatible dependency closure |
| `POST /v1/packs/:id/deactivate` | Stop admission and drain safely |
| `DELETE /v1/packs/:id` | Uninstall when references/dependencies permit |
| `GET /v1/packs/:id/assets/*asset` | Authenticated assets needed by an active/draining UI |
| `GET /v1/packs/proposals` | Operator review inbox |
| `GET /v1/packs/proposals/:id` | Exact staged proposal and validation evidence |
| `POST /v1/packs/proposals/:id/decision` | Human decision with exact hash for approval |

The typed client exposes pack lifecycle and proposal methods. The CLI supports `--json` for pack lists, requests, review and decisions. See [CLI commands](cli-reference.md) and [API routes](api-reference.md) for complete paths.

## Security, trust and limitations

Activation is the trust gate, not a sandbox. Reviewed backend modules have core process privileges and reviewed browser modules have Fleet-origin privileges. Declared access is not operating-system permission isolation. Same-user shell access can bypass workflow restrictions; stronger enforcement requires separating those privileges.

Archive extraction is bounded and rejects unsafe paths, links, unsupported compression and private/unrelated payloads. These checks cannot prove that embedded code is benign or contains no secrets.

Runtime validation uses a disposable isolated core and reports what actually ran. A passed smoke test is evidence of those behaviors, not a malware-free certificate. Keep task/document migration and external side-effect replay semantics explicit; see [Security](security.md).
