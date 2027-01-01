# Fleet Watcher pack example

!!! note "Release binary vs checkout tools"
    The release binary supports `fleet pack build`, `fleet pack validate`, `fleet pack validator`, pack review/management, and `fleet browser bridge`. Examples using `./fleet` or `npm` retain the source-checkout workflow. Docker runtime validation needs Docker Engine; compiling a pack that imports third-party packages requires those dependencies in the pack workspace. See [CLI scope](cli-reference.md).

`fleet-watcher` reviews a log stream with Jev, investigates incidents in isolated worktrees, and gates a **simulated** rollout behind human approval; it does not deploy a real service. Set the `streamCommand` setting to any line-producing command (`kubectl logs -f ...`, `tail -f app.log`) and the watcher spawns it and judges each line; with no external stream configured it reviews its own bounded mock stream. Jev questions, provider/model selection, thresholds, the incident playbook, and the incident-agent tool allowlist are agent-editable settings (a changed stream command waits for a human decision).

The pack includes a backend module, a dashboard, a transcript review card, and a mock repository template. Its source is `packs/watcher/`; the builder is `apps/fleet-backend/scripts/build-watcher-pack.ts`.

It ships in the core bundle **installed inactive**. Core upgrades do not replace independently installed archives; rebuild and upgrade the pack separately when moving to a new Pi Durable version. Version 2.0.0 targets Pi Durable 1.9.

## Build and explicitly install

### 1. Prepare a disposable core

Use Node.js 22.19+ (Node 26.13.1 LTS recommended). The build needs npm and `zip`; the core's mock-repository workflow needs `git`, `tar`, and Node on its PATH.

Configure a usable agent model and Jev credentials on that core. The watcher accepts `TYPESAFE_API_KEY`, `OPENROUTER_API_KEY`, or a core-owned Typesafe/OpenRouter API-key or OAuth credential. It does not require the `jev-damage-control` extension. See [Configuration](configuration.md).

### 2. Build the archive

From the checkout root:

```sh
npm --prefix apps/fleet-backend ci
npm ci --prefix packs/watcher --ignore-scripts
npm --prefix apps/fleet-backend run pack:watcher
unzip -l dist/fleet-watcher.zip
```

The builder replaces `dist/fleet-watcher`, copies the manifest/UI/template, bundles the backend as Node 22 ESM, and creates `dist/fleet-watcher.zip`. The manifest sits at archive root.

These are source-derived instructions, not a claim that this walkthrough was executed. A successful build verifies packaging, not activation or incident handling.

### 3. Review, install, activate

Replace `TARGET` with the disposable device:

```sh
./fleet core pack list TARGET
./fleet core pack install TARGET dist/fleet-watcher.zip
# Review the manifest, bundled backend, browser code, and assets.
./fleet core pack activate TARGET fleet-watcher
```

Installing leaves the pack inactive. Activating starts its backend services; watcher automation has a separate switch. On later activation, a saved enabled setting can resume automation if credentials are available.

## Web UI behavior

### 4. Start the demo feed

1. Open Fleet Web and select the device and a session.
2. Reload if the pack was installed outside the Web UI.
3. Open the Inspector's **Fleet Watcher** tab.
4. Choose **Activate automation**.

The tab is a **generic runtime pack panel**, implemented by the archive's `fleet-proactive-dashboard` custom element—not a Fleet-owned proactive renderer.

While enabled, the backend generates a mock log every 2.5 seconds and polls unjudged rows every 300 ms. Jev classifies the rows and may open incidents when anomaly thresholds are met. Incident timing depends on model responses; a single error row does not guarantee one.

The dashboard polls state every three seconds. Missing credentials are shown as an error; fix credentials and activate automation again. Starting automation can make provider calls and incur charges.

### 5. Investigate and review

1. Open **Ops manager** to create/select the session's persistent Ops desk agent.
2. Open an incident card to create/select that session's incident agent.
3. Follow the investigation in the normal Fleet transcript.
4. When a reviewed commit is ready, inspect the incident review card's evidence, tests, and diff.
5. Approve or decline the simulated rollout.

Proactive assigns its role extensions only to managed agents. The incident agent works on the mock repository's incident worktree. `submit_fix` requires a changed regression test under `test/`, checks that it fails against `main`, checks the fixed suite, then commits the fix. Those are runtime checks in the implementation, not checks performed by this documentation audit.

The review card is another pack-owned Web Component, `fleet-proactive-review`, selected for `fleet.proactive.incident-review` events. It polls details every two seconds and sends decisions through the session-owned decision route.

## Declared components

The current manifest is version `1.1.0`, core-scoped, with no `requires` dependencies:

| Group | Declared components |
|---|---|
| Tools | `query_logs`, `log_summary`, `update_incident`, `submit_fix`, `deploy` |
| Job | `ops.deploy`, version 1; approval → rollout → verify |
| UI | `proactive-dashboard`; transcript-only `proactive-review` |
| Trigger | `jev-log-watcher` |

`ops.deploy` is the pack's internal durable task, not a built-in job-catalog entry runnable through TUI `/jobs run`. The managed incident workflow requests it through `deploy`. Listing it in the manifest alone does not add it to Fleet's generic job endpoint.

## Backend behavior and routes

The pack calls its own `FleetWatcher.open()` using the public host's session, model, credential and durable-service interfaces. Its business implementation lives inside the archive, not the core. It registers these routes beneath authenticated `/v1`:

| Method and path | Purpose/body |
|---|---|
| `GET /v1/proactive/state` | Automation status, latest 200 logs, verdicts, incidents |
| `GET /v1/proactive/events` | SSE: initial snapshot, log/verdict/incident/state updates; 15-second keepalive |
| `POST /v1/proactive/logs` | `{ "entries": [...] }`, 1–100 bounded mock log records |
| `PATCH /v1/packs/watcher` | `{ "enabled": boolean }`, watcher switch—not core activation |
| `GET /v1/proactive/incidents/:id` | Incident record |
| `GET /v1/proactive/incidents/:id/review` | Branch/review details |
| `POST /v1/proactive/incidents/:id/decision` | `{ "approved": boolean, "note"?: string }`, internal-harness decision |
| `POST /v1/sessions/:s/proactive/agents` | `{ "kind": "ops-desk" }` or `{ "kind": "incident", "incidentId": "…" }` |
| `POST /v1/sessions/:s/proactive/incidents/:id/decision` | Same decision body; validates that session's managed incident agent |
| `GET /v1/watcher/settings` | Current watcher settings and any pending stream-command edit |
| `POST /v1/watcher/settings` | Validated settings patch; changed `streamCommand` is stored as a pending edit |
| `POST /v1/watcher/settings/pending/decision` | `{ "approved": boolean, "note"?: string }`, human decision on the pending stream command |

The Web UI uses the hub's device proxy for REST calls. The pack SSE route is available to direct authenticated clients; the hub rejects `/events` through its REST proxy and its stream mux has no Proactive subscription scope. The pack UI therefore polls.

### Inspect or toggle through the API

With `FLEET_URL` and `FLEET_TOKEN` set for the disposable core:

```sh
curl --fail-with-body -H "Authorization: Bearer $FLEET_TOKEN" \
  "$FLEET_URL/v1/proactive/state"
curl --fail-with-body -X PATCH \
  -H "Authorization: Bearer $FLEET_TOKEN" -H 'Content-Type: application/json' \
  --data '{"enabled":true}' "$FLEET_URL/v1/packs/watcher"
```

For manual ingestion, each entry needs `insertId`, a parseable `timestamp`, a recognized uppercase log `severity`, and `resource: { type, labels }`. Optional `jsonPayload`, `labels`, and `httpRequest` must be objects. Records are limited to 32,000 serialized characters; duplicate `insertId` values are ignored. Logs older than the configured backlog window (15 minutes by default) are skipped by the watcher.

## Stop and remove the example

Pause automation in the dashboard or with TUI `/proactive disable`. This keeps the pack routes and UI active.

To stop the pack itself and remove its archive:

```sh
./fleet core pack deactivate TARGET fleet-watcher
./fleet core pack uninstall TARGET fleet-watcher
```

Deactivation quiesces producers first. Existing deployment decisions and recovery UI remain usable while work drains; unsafe uninstall is refused while durable work or managed agents reference the pack. Refresh browser pages after replacing a package version.

Fresh installations use pack-owned persistent storage. Legacy migration snapshots the old Proactive database with SQLite's backup API and records provenance. It preserves the original service database and absolute repository/worktree paths so Git backlinks, agent cwd, conversations and pending tasks retain their identity. The original database remains a backup; uninstall is not a data reset.

## Safe operational interpretation

The example runs trusted backend and browser code and uses real model credentials, but its logs, target repository, rollout, and health verification are demonstrations. Do not interpret approval as production deployment authorization. See [pack trust boundaries](packs.md#security-trust-and-limitations) before adapting it.
