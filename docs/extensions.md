# Extensions and pack integrations

The release binary installs bundled packs inactive and supports `fleet core pack` review/management and `fleet pack build`. Use `fleet` in place of `./fleet` for shared pack commands below. Rebuilding the shipped bundle (`./fleet install packs`) remains checkout-only.

Core capabilities are always part of Fleet. An optional **extension** adds behavior to an agent; a **pack** groups optional capabilities. A manifest describes those capabilities, not their implementation.

Use this page to choose optional agent behavior. To install executable backend/UI modules, see [Packs](packs.md). To author them, see [Pack development](pack-development.md).

## Core capabilities need no switch

Every agent has App State, durable jobs, history search and orchestration:

- App State: `read_state`, `update_state`;
- durable jobs: `list_durable_jobs`, `run_durable_job`, `check_durable_job`;
- history: `search_history`;
- orchestration: `subagent`, `start_session`, `handoff`.

Coding tools (`read`, `write`, `edit`, `bash`) are also built in. These are not optional pack members. Read-only filtering and managed-agent tool restrictions still apply; inspect agent detail for the tools actually offered.

The device's `capabilities` and job catalog advertise core support. **Tasks** and **App State** are Fleet-owned surfaces, independent of optional pack activation.

## Optional packs: two scopes

| Switch | Applies to | Where to change it |
|---|---|---|
| Core pack activation | All clients and sessions on one core | Web UI **Extend** panel; CLI `core pack activate/deactivate`; TUI `/packs` |
| Agent bundle or extension | Selected agent | Web UI **Extend** panel; TUI `/packs` or `/extend`; agent API |

ZIP-installed packs can be core-scoped or agent-scoped; the bundle ships both kinds (see the table below).

## The core pack bundle

Every new Fleet install ships a default bundle of five core capability packs, **installed inactive** on a fresh core. Nothing runs and no agent sees bundle tools or extensions until an operator enables them in the Extend panel; activation is always a deliberate decision.

| Pack | Scope | What it adds |
|---|---|---|
| `fleet-agent-safety` | Agent | Prompt guidance and Jev review (agent-scope archive pack, per-agent) |
| `fleet-project-github-issues` | Core | GitHub issue create/implement durable jobs |
| `fleet-kanban` | Core | Shared Kanban board panel and optional agent extension |
| `fleet-browser` | Core | Real Chromium navigation, inspection and captures |
| `fleet-watcher` | Core | Jev log watcher, incident agents and rollout dashboard |

The release binary extracts its embedded bundle during `fleet install`; it does not build pack sources. Checkout provisioning (`./fleet install all`, device provisioning) builds the bundle with `./fleet install packs`, installs every archive inactive and leaves the choice to the operator. Re-run `./fleet core pack bundle-install TARGET` to install a rebuilt bundle on an existing core; provisioning never replaces archives an operator already has. Passing `--refresh` is the one documented replacement path: the bundled archive replaces the installed bytes with the same drain-then-validate-then-swap semantics as a reviewed upgrade, so live work is drained and preserved data is never destroyed. Without `--refresh`, an installed pack with different archive bytes is left untouched.

In Fleet Web, select an agent, open the Inspector, then **Extend** (**Packs & extensions**). Installed core packs and per-agent packs have separate groups. Optional extensions appear inside their owning pack, with individual switches below its group switch. Core capabilities are not presented as optional extensions.

## Fleet Agent Safety

`fleet-agent-safety` is an installable, agent-scope pack built from `packs/agent-safety` like every other pack. Install it once on the device (Fleet Web **Extend** or the pack workflow); it has no core activation switch — per-agent selection is all that gates availability. It groups:

- `system-prompts`: a selectable prompt checklist;
- `jev-damage-control`: Jev review before shell commands run.

The extensions are independent. You can use prompt guidance without Jev review, or Jev review without prompt guidance. Enabling Jev review does not supply missing provider credentials; see [Configuration](configuration.md).

## Fleet Watcher is not an agent pack

`fleet-watcher` is an optional core ZIP. Its backend assigns Proactive extensions to its managed Ops desk and incident agents; they are not general-purpose agent toggles. Fleet rejects assigning them to arbitrary agents or disabling the managed role extension.

The watcher uses the core's Jev credential resolver, not the `jev-damage-control` extension. Its dashboard and incident review cards come from its browser module. See the [Fleet Watcher example](watcher-example.md) for the configurable stream and simulated-rollout workflow.

## Toggle a bundle or one extension

In the TUI:

```text
/packs
/packs enable fleet-agent-safety
/extend disable system-prompts
```

Both `/packs` and `/extend` show extensions grouped by their owning pack. Enabling an agent pack enables **all** members; disabling it disables **all** members. An individual switch changes only that extension. All enabled means **active**, some enabled means **partial**, and none enabled means inactive. After the last command above, Agent Safety is partial because only Jev review remains enabled.

Extension selection affects subsequent agent requests. It is not a way to undo already executed tools or remove stored history.

## API authentication and credentials

The following are device API paths. Supply the Fleet bearer token, or call through the Web UI's authenticated device proxy.

| Method and path | Purpose/body |
|---|---|
| `GET /v1/packs` | Built-in and installed manifests; core activation state |
| `GET /v1/sessions/:s/agents/:a/extensions` | Optional extension state and prompts, per-agent pack state, and non-switchable built-in runtime identities |
| `PATCH /v1/sessions/:s/agents/:a/packs/:pack` | `{ "enabled": true }` toggles the bundle |
| `PATCH /v1/sessions/:s/agents/:a/extensions` | `{ "name": "system-prompts", "enabled": true }` toggles an extension |
| `PATCH /v1/sessions/:s/agents/:a/extensions` | `{ "prompt": "<prompt-id>", "enabled": true }` updates the prompt checklist |

Read prompt IDs from the extension response rather than guessing them. Agent pack state includes `id`, `version`, `active`, and `partial`; a core pack ID is not a valid agent bundle ID.

`AgentExtensions.extensions` contains optional configurable extensions; `packs` contains optional groups. `builtIn` identifies non-switchable runtime extensions, including `coding-tools`. Do not turn built-in identities into extension switches.

Credentials remain core-owned. Do not put them in manifests, archives, browser modules, or transcript entries. See [Security](security.md).

## Runtime registration responsibilities

For authors, each manifest group has a separate implementation obligation:

| Declaration | What must implement it |
|---|---|
| `extensions`, `tools` | Actual core/agent runtime integration, not metadata alone |
| `jobs` | A registered workflow plus compatible persisted checkpoints and versions |
| `triggers` | A running watcher/event hook and its cleanup |
| `ui` panel | Registered custom element; `panels[componentId]` mapping or manifest `element` fallback |
| `ui` transcript renderer | Declared `entryKinds`, registered custom element, and `transcriptRenderers[eventKind]` export |

Backend entries receive the public `PackHost` and return per-session contributions through `PackRuntime`. Tools, jobs and document exposure use that contract; they do not import private `Store` implementation. Fleet Watcher and Fleet Browser are complete examples. See [the backend contract](pack-development.md#backend-entry-contract).

## Declaring UI contracts

A transcript-only component might declare:

```json
{
  "id": "incident-review",
  "title": "Incident review",
  "description": "Show incident evidence.",
  "element": "fleet-incident-review",
  "entryKinds": ["fleet.incident.review"],
  "transcriptOnly": true
}
```

Its UI entry must register `fleet-incident-review` and export a `transcriptRenderers` map keyed by `fleet.incident.review`. The host supplies `entry` and `data` properties and device/session/agent attributes. `transcriptOnly` hides it from panel tabs; it does not prevent transcript use.

For working panel code, navigation events, exact attributes, and loading rules, use [the browser contract](pack-development.md#browser-entry-contract).

## Installation is not extension activation

Installing a core ZIP leaves it inactive. Activating it starts backend code and enables asset serving; it does not automatically enable arbitrary extensions on every agent. Bundle switches are a separate per-agent operation.

Deactivation stops new admission and producers, then drains already admitted work while preserving recovery definitions and decision UI. Uninstall removes archive files only when references and dependencies permit it; persistent data and already imported browser JavaScript are not erased. See [pack lifecycle commands](packs.md#stop-or-remove-a-pack).
