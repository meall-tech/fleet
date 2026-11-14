# Fleet backend API v1

The compatible Durable Agent Network contract used by Fleet web, Fleet TUI, scripts, and other clients. Types live in [`../fleet-sdk/src/api.ts`](../fleet-sdk/src/api.ts). [`../fleet-sdk/src/client.ts`](../fleet-sdk/src/client.ts) is a typed client for browsers and Node.

## Conventions

- **Auth.** Every `/v1/*` route requires `Authorization: Bearer <FLEET_TOKEN>`. `X-Fleet-Token: <FLEET_TOKEN>` also works, for proxies that strip `Authorization`. Only `GET /healthz` is open.
- **Vocabulary.** A **session** is one harness and one agent database on the device. An **agent** is a pi-durable conversation in that session: the root (`Main`), a fork, or a subagent. The agent id is the conversation id.
- **Addressing.** `:s` is a session UUID or its unique name (case-insensitive). `:a` is a numeric agent id, `main`, or a unique agent name. Ambiguous names return `409 ambiguous`.
- **Idempotency.** `POST .../messages` takes a required `requestId`, and pi-durable admits each one exactly once. `POST /sessions`, `POST .../agents` and `POST .../fork` accept an `Idempotency-Key` header of up to 128 characters. A repeat gets the stored response with `Idempotent-Replay: true`. Keys are kept for at least 24h, and reusing a key on another route returns `400 invalid`.
- **Errors.** Every error has the shape `{ "error": { "code", "message" } }`. Codes: `unauthorized` 401, `not_found` 404, `invalid` 400, `busy` 409 (reject-if-busy), `conflict` 409 (stale App State revision, inactive pack/job, pending approval), `ambiguous` 409, `unavailable` 503 (session failed to open), `internal` 500. Clients can also see `offline`: the SDK raises it when a device cannot be reached, and the hub's proxy returns it with 502.
- **Versioning.** `/v1` and `apiVersion: 1` in `GET /v1/device` and in every `hello` frame. Changes inside v1 are additive.

## Routes

| Route | Body / query | Returns |
|---|---|---|
| `GET /healthz` | (no auth) | `{ok:true}` |
| `GET /v1/device` | | `DeviceInfo`: uid, name, hostname, platform, `apiVersion`, `durableVersion`, `startedAt`, models, `defaultModel`, `startDirs`, storage, `codeDir`, capabilities, `jobs`, and installed pack summaries (version and declared components) |
| `POST /v1/packs/install` | ZIP archive (`application/zip`, max 64 MiB) | installed core-scope manifest; remains inactive; dependencies must be installed before activation |
| `GET /v1/packs` | | built-in and installed manifests; core runtime state is global, agent-pack state is returned per agent |
| `POST /v1/packs/:id/activate` | `{}` | starts the pack and any required core packs |
| `POST /v1/packs/:id/deactivate` | `{}` | stops the pack and dependencies no longer required by another active pack; required packs return `409 conflict` |
| `DELETE /v1/packs/:id` | | deactivates and removes a pack unless another active pack requires it |
| `GET /v1/packs/:id/assets/*asset` | | active pack UI assets, same-origin authenticated |
| `GET /v1/proactive/state` | | (Proactive Ops pack only) activation state, recent mock log rows and incidents |
| `GET /v1/proactive/events` | | (Proactive Ops pack only) authenticated SSE updates |
| `POST /v1/proactive/logs` | `{entries: LogEntry[]}` (bounded batch) | (Proactive Ops pack only) `{accepted}` demo/mock log input |
| `PATCH /v1/packs/proactive-ops` | `{enabled:boolean}` | (Proactive Ops pack only) starts or pauses its watcher |
| `GET /v1/proactive/incidents/:id` | | (Proactive Ops pack only) incident state |
| `GET /v1/proactive/incidents/:id/review` | | (Proactive Ops pack only) incident branch review summary |
| `POST /v1/proactive/incidents/:id/decision` | `{approved:boolean,note?}` | (Proactive Ops pack only) simulated rollout decision |
| `POST /v1/sessions/:s/proactive/agents` | `{kind:"ops-desk"}` or `{kind:"incident",incidentId}` | (Proactive Ops pack only) persistent sidebar agent |
| `POST /v1/sessions/:s/proactive/incidents/:id/decision` | `{approved:boolean,note?}` | (Proactive Ops pack only) session-owned incident rollout approval |
| `GET /v1/tree` | | `DeviceTree`: sessions with agents and busy/background |
| `GET /v1/events` | `?docs=app.shared-state` | device stream |
| `GET /v1/fs/dirs` | `?path=` (empty = start dirs) | `{path, parent, dirs[]}`, one level, directories only |
| `GET /v1/docs/app.shared-state` | | `{kind, value, revision}` |
| `GET /v1/sessions` | | `SessionSummary[]` |
| `POST /v1/sessions` | `{name, cwd, model:{provider,modelId}, thinkingLevel?}` | `201 SessionSummary` |
| `GET / PATCH / DELETE /v1/sessions/:s` | PATCH `{name}` | summary (with its `compaction` thresholds); DELETE aborts all work, moves the files to `archive/` and returns `{archived}` |
| `GET / PATCH /v1/sessions/:s/compaction` | PATCH `{enabled?, reserveTokens?, backgroundTokens?, keepRecentTokens?}` | the session's automatic compaction thresholds, read by pi-durable at its next request. Values are margins: the blocking summary starts at the model's context window minus `reserveTokens`, and the background one `backgroundTokens` earlier (0 turns it off). Default: a background summary at 200k tokens and a blocking one at 250k, or pi-durable's margins on smaller windows. Switching an agent to a window the thresholds do not fit refits them |
| `GET /v1/sessions/:s/events` | | session stream |
| `GET /v1/sessions/:s/tasks` | `?status=live\|terminal&limit=` | task nodes / recent outcomes |
| `POST /v1/sessions/:s/tasks/:taskId/abort` | | `{status}` |
| `GET /v1/sessions/:s/inspect` | | recovery inspection |
| `GET /v1/sessions/:s/submissions/:id` | `?waitMs=` (≤300000) | `SendResult`, optionally long-polled |
| `GET / POST /v1/sessions/:s/agents` | POST `{from?, name?}` | `AgentSummary[]` / `201 AgentSummary` |
| `GET / PATCH .../agents/:a` | PATCH `{name}` | `AgentDetail` (config with `readOnly`, every tool with `replay`, `writes` and `offered`, extensions) / summary |
| `GET .../agents/:a/events` | `?docs=demo.job-runs` | agent stream |
| `GET .../agents/:a/entries` | `?scope=all\|active&cursor=&limit=` | `{items, next}` stored history; `limit` defaults to 500 (max 2000). `scope=active` returns `{items}`, the active context, unpaged |
| `GET .../agents/:a/transcript` | `?format=json\|markdown` | normalized transcript |
| `POST .../agents/:a/messages` | `{content, whenBusy?: followUp\|steer\|reject, requestId, waitMs?}` (`whenBusy` defaults to `followUp`; `waitMs` ≤300000) | `202 {submissionId, status:"queued"\|"pending"}`, `200 {status:"done", answer:{entryId,text}}` or `200 {status:"unanswered", reason}` |
| `DELETE .../agents/:a/inbox/:submissionId` | | withdraw a queued input |
| `POST .../agents/:a/abort` | `{background?}` | stops foreground work (and background with `true`) |
| `POST .../agents/:a/fork` | `{entryId, name?}` | `201 AgentSummary` |
| `GET / PATCH .../agents/:a/config` | `{model?, thinkingLevel?, instructions?, cwd?, readOnly?}` | config; applies from the next request. `readOnly` filters the agent's tools to the ones that only read |
| `GET / PATCH .../agents/:a/extensions` | PATCH `{name, enabled}` or `{prompt, enabled}` | `{extensions, packs, builtIn}`: available extension state. Individual extension toggles are persisted per agent and apply from its next request |
| `PATCH .../agents/:a/packs/:pack` | `{enabled:boolean}` | `{extensions, packs, builtIn}`: activates/deactivates the installed agent-scope pack on this agent. Unknown or core-scope packs are rejected |
| `POST .../agents/:a/compact` | `{instructions?}` | `{taskId}` |
| `POST .../agents/:a/reset` | `{note?}` | `{ok}` |
| `GET .../agents/:a/docs/:kind` | `demo.job-runs` | `{kind, value}` |
| `POST .../agents/:a/state` | `{operation, path, value?, expectedRevision?}` | `{ok, value, revision}`: the new App State. A stale `expectedRevision` returns `409 conflict` |
| `GET .../agents/:a/jobs` | | installed durable job definitions |
| `POST .../agents/:a/jobs` | `{job, input?}` | `201 {taskId}`: a durable job run the conversation owns in the background; its pack must be active on this agent |
| `POST .../agents/:a/jobs/:taskId/approval` | `{approved}` | `{ok}`; `409 conflict` when the run is not waiting |

## Packs

Packs are versioned ZIP archives with a root `fleet-pack.json` and optional `backend/index.mjs`, `ui/index.js`, and assets. ZIP-installed packs must be core-scoped. Review the local archive/source before activation. `POST /v1/packs/:id/activate` executes its backend module with the Fleet core process privileges and makes its UI module available for same-origin browser import. UI modules run with the browser user's privileges and can call authenticated Fleet APIs. Activation is a code-trust decision; Fleet never automatically loads agent-generated code.

`requires` on a core-scoped pack lists the IDs of other installed core packs it depends on. Activating a core pack activates its dependency closure; deactivating a pack stops dependencies only when no other explicitly active pack needs them. A required pack cannot be deactivated or uninstalled while a dependent remains active. Active root packs survive backend restarts; dependencies are restored from those roots.

`POST /v1/packs/:id/deactivate` runs backend cleanup and prevents UI assets from being fetched. Open browser tabs must be refreshed to discard already-loaded modules. `DELETE /v1/packs/:id` removes the installed archive; persistent data outside that directory remains.

Generic Web UI panels and transcript renderers are Web Components registered by a pack's UI entry and declared by manifest component `element` and `entryKinds`. Clients need no rebuild when packs change. The built-in agent-scope packs are extension bundles toggled per agent; their member extensions can also be changed individually, which makes the bundle partial. ZIP-installed agent-scope packs are not supported yet.

Build Proactive Ops with `cd apps/fleet-backend && npm run pack:proactive`, then explicitly install and activate `dist/fleet-proactive-ops.zip` with `./fleet core pack install TARGET PATH` and `./fleet core pack activate TARGET fleet-proactive-ops`. Its archive includes the backend, dashboard, incident transcript approval renderer, and mock repository template. It analyzes mock logs and simulates deployment only; provider credentials remain on the core.

`fleet-workspace` and `fleet-agent-safety` are built-in agent-scope bundles; `fleet-proactive-ops` is a separately installed core-scope pack. The Tasks panel remains a core client surface; starting an agent-scope job requires `fleet-workspace` to be active on that agent.

## Agent tools

Every agent gets the coding tools `read`, `write`, `edit` and `bash`. `fleet-workspace` adds the App State, durable-job, history, and orchestration tools listed in its manifest; it is installed but inactive by default. `fleet-agent-safety` groups prompt guidance and Jev shell-command review for convenient bulk toggling, but those extensions are independent and neither requires the other. Proactive Ops uses the core's Jev credential resolver directly; it does not require the `jev-damage-control` extension. `readOnly` filters write-capable tools, regardless of pack activation. `GET .../agents/:a` lists each tool with its replay policy and whether it is offered.

## Durable jobs

A durable job is a repeatable workflow with named phases. Each run remains the stable pi-durable task kind `demo.job.<id>` so existing checkpoints recover across upgrades; job definitions and runs carry explicit versions for compatibility. The run's record, with every phase and step (commands, a subagent's tool calls, App State writes, checkpoints, the approval), remains in the conversation document `demo.job-runs`; these persisted names are intentionally retained. Types are in [`../fleet-sdk/src/jobs.ts`](../fleet-sdk/src/jobs.ts). Every run saves its result to App State under `/jobs/<id>`. Starting a job requires the `fleet-workspace` pack to be active on that agent.

| Job | Phases | Inputs |
|---|---|---|
| `workspace-snapshot` | scan → measure → save → verify | `path` |
| `release-check` | plan → gather (subagent with read and bash) → approve (waits for a person) → publish → verify | `commits` |
| `change-watch` | baseline → watch (one checkpoint per check) → report | `path`, `checks`, `interval_seconds` |

Agents use the playground tools: `list_durable_jobs` (ids, phases, inputs, approval, result path and recent runs with their task ids), `run_durable_job {job, input?, wait?}` and `check_durable_job {task_id? | job?}` (one run's phases, steps and result, a job's latest run, or recent runs). A run starts in the background, owned by the conversation; with `wait: true` the call owns it and waits, so an interrupt stops it. The same extension adds `search_history {query?, tool?, entry?, kind?, from_entry?, to_entry?, order?, limit?, offset?}`, which pages through the agent's whole stored history including entries before a reset or compaction, and `ping_on_call_engineer {summary, severity?}`, a simulated pager (no external call) that is not replay-safe and works once per agent.

## Streams

Server-Sent Events. Each connection sends `hello`, then a snapshot, then deltas, plus a `: ping` comment every 15s. Treat 45s of silence as a dead socket. Reconnects get a fresh snapshot and nothing is replayed (pi-durable's watch semantics). A viewer that falls 2 MB behind is disconnected. Closing a stream never stops work.

```
id: 7
event: batch
data: {"type":"batch","events":[{"type":"message_update", ...}]}
```

| Scope | Frames |
|---|---|
| device `/v1/events` | `tree {tree}` (deduped, coalesced 250ms), `activity {items:[{type:"agent.started"\|"agent.finished", sessionId, agentId, at, preview?}]}`, `doc {kind, value, revision}` |
| session `/v1/sessions/:s/events` | `session {agents, tasks, usage}`, then `agents`, `tasks`, `usage` |
| agent `.../agents/:a/events` | `snapshot {snapshot, inbox}`, `batch {events}` (pi-durable `watchEvents()` verbatim), `inbox {items}` (queued content), `doc {kind, value}` |
| all | `hello {apiVersion, scope, serverTime}` |

The hub's multiplexed stream (`/api/stream`) carries these frames per subscription and adds `stream {streamId}`, `network {devices}`, `fault {error}` and `disconnected {reason}`.

To render a transcript from the agent stream in JS, feed frames to `AgentModel` from the SDK. It handles text/thinking/tool-call deltas, tool output windows, results, resets and overflow snapshots.

## Recipes

```bash
T=<token>; U=https://my-fleet-vm-1.exe.xyz   # any device URL from fleet-network.yaml
# Send work and wait for the answer, all in one request:
curl -s -X POST $U/v1/sessions/my-session/agents/main/messages -H "Authorization: Bearer $T" \
  -H 'content-type: application/json' -d '{"content":"Summarize the failing tests","requestId":"ci-4812","waitMs":120000}'
# Read the whole conversation as markdown:
curl -s "$U/v1/sessions/my-session/agents/main/transcript?format=markdown" -H "Authorization: Bearer $T" | jq -r .text
# Watch everything on a device:
curl -sN $U/v1/events -H "Authorization: Bearer $T"
```
