# Fleet backend API v1

Use this page for endpoint bodies and response shapes. For a runnable create/send workflow, see [Core API](core-api.md#create-and-message-an-offline-agent).

Source contracts: `apps/fleet-sdk/src/api.ts`, `jobs.ts`, `app-state.ts`, `packs.ts`; implementation: `apps/fleet-backend/src/routes.ts`, `store.ts`, `streams.ts` and active pack routers.

## Conventions

- Prefix core routes with `/v1`. Only `GET /healthz` is unauthenticated.
- Send `Authorization: Bearer <FLEET_TOKEN>` or `X-Fleet-Token` and JSON `Content-Type: application/json` for JSON bodies. Limit: 256 KiB.
- `:s`: session UUID or unique case-insensitive name. `:a`: numeric conversation ID, `main` (ID 1), or unique case-insensitive name. Encode path values. Duplicate names return `409 ambiguous`.
- Numeric entry, submission and task IDs belong to the session harness. Keep the session UUID with them.
- `C` below means `/v1/sessions/:s/agents/:a`.
- Responses are HTTP 200 unless stated otherwise. JSON errors are `{error:{code,message}}`; see [error codes](core-api.md#json-errors-and-retries).
- Version is `/v1` and `apiVersion:1` in device info/core SSE hello frames. Clients should tolerate additive fields.

**Idempotency:** session/agent creation, fork and job start accept `Idempotency-Key` (≤128 characters). A saved method/literal-path response replays with `Idempotent-Replay:true`; another route with the same key is invalid. Bodies are not compared. Concurrent same-key requests are serialized. See [retry limits](core-api.md#retry-without-creating-duplicate-work), including the crash window before a response is saved.

## Device and shared state

| Route | Query/body | Response |
|---|---|---|
| `GET /healthz` | No auth | `{ok:true}` |
| `GET /v1/device` | — | `DeviceInfo` |
| `GET /v1/tree` | — | `{uid,name,sessions:SessionSummary[],at}` |
| `GET /v1/events` | `docs=app.shared-state` optional | Device SSE |
| `GET /v1/fs/dirs` | `path` optional; empty lists start roots | `{path,parent?,dirs:[{name,path}]}` |
| `GET /v1/docs/:kind` | Only `app.shared-state` | `{kind,value,revision}` |

`DeviceInfo` includes `uid`, `name`, `hostname`, `platform`, `apiVersion`, `durableVersion`, `startedAt`, `startDirs`, `models`, `defaultModel` (an ID string), `storage:{dataDir,catalogPath,appStatePath}`, `codeDir`, `capabilities`, `jobs` and `packs`.

`capabilities` advertises core `docs`/`jobs` support; `jobs` lists core workflow definitions independently of optional packs. `packs` contains optional groups, not a switch for essential state, history or orchestration.

**Device icon field.** Registry-backed device objects (the web hub's `NetworkDevice` served on `GET /api/network`, and the SDK's `NetDevice` config type) carry an optional `icon` string: a descriptor name from the shared machine icon catalog (`apps/fleet-sdk/src/icons.ts`, documented in [configuration](configuration.md#machine-icon-descriptors)). `null`/absent means the client renders its kind/platform heuristic; unrecognized values also fall back to the heuristic and must not break rendering.

A model item contains `id`, `provider`, `name`, `tier`, `icon`, `contextWindow`, `reasoning`, `cost:{input,output}`. Request model references use `modelId`, **not** `id`.

Directory results contain at most 500 sorted non-hidden child directories, excluding `node_modules`; start roots are not an access boundary. `parent` is absent at a filesystem root. `~` expands on the backend.

## Sessions

| Route | Query/body | Response |
|---|---|---|
| `GET /v1/sessions` | — | `SessionSummary[]` |
| `POST /v1/sessions` | `{name,cwd,model:{provider,modelId},thinkingLevel?}` | **201** `SessionSummary` |
| `GET /v1/sessions/:s` | — | `SessionSummary` |
| `PATCH /v1/sessions/:s` | `{name}` | `SessionSummary` |
| `DELETE /v1/sessions/:s` | — | `{archived:<absolute directory>}` |
| `GET /v1/sessions/:s/compaction` | — | `CompactionSettings` |
| `PATCH /v1/sessions/:s/compaction` | `{enabled?,reserveTokens?,backgroundTokens?,keepRecentTokens?}` | `CompactionSettings` |
| `GET /v1/sessions/:s/events` | — | Session SSE |
| `GET /v1/sessions/:s/tasks` | `status=live|terminal` (default `terminal`); terminal `limit` default 20, clamped 1–200 | `TaskNode[]` live / `TaskOutcome[]` terminal |
| `POST /v1/sessions/:s/tasks/:taskId/abort` | — | `{status}` from runtime abort |
| `GET /v1/sessions/:s/inspect` | — | pi-durable recovery inspection |
| `GET /v1/sessions/:s/operator-inputs` | — | Pending `OperatorInputRequest[]` |
| `POST /v1/sessions/:s/operator-inputs/:id/reply` | `{value:string}` | **204** empty body |
| `POST /v1/sessions/:s/operator-inputs/:id/cancel` | — | **204** empty body |
| `GET /v1/sessions/:s/submissions/:id` | `waitMs` optional, capped at 300000 | `SendResult` (HTTP 200, even queued/pending) |

`SessionSummary`: `{id,name,cwd,model,createdAt,dbPath,busy,agents,compaction,error?}`. `model` is an ID string; obtain the provider from agent config. Unavailable sessions retain catalog metadata and `error`, with empty `agents` and `busy:false`.

Creation requires an existing backend directory. Relative cwd resolves against the first start root, or backend home. Names are trimmed/truncated to 100 characters; blank create names become `Untitled session`. Renames require nonblank names.

Archive aborts foreground/background work, closes the harness, moves its database directory and removes active catalog/name records. It does not delete the workspace. No restore route exists.

`CompactionSettings`: `{enabled,reserveTokens,backgroundTokens,keepRecentTokens}`. Accepted integer ranges: reserve 1024–1000000, background 0–1000000, recent 500–200000. These are margins, not absolute trigger positions; see [compaction](agents-and-sessions.md#reset-fork-compaction).

### Operator inputs

Agents can block on an operator decision with the core `inputs.ask` tool; these routes are the operator side of that request. `GET /v1/sessions/:s/operator-inputs` lists only currently `pending` requests of that session, ordered by `createdAt` then `id`.

`OperatorInputRequest`: `{id, requestKey, sessionId, agentId, title, prompt, secret, choices?, state, createdAt}`.

- `id` is a UUID path value for the reply/cancel routes; `agentId` is the numeric conversation ID (as a string); `createdAt` is epoch milliseconds.
- `title` is at most 200 characters, `prompt` at most 4000. `secret:true` requests never carry `choices`; otherwise `choices` is 1–32 nonblank strings of at most 200 characters.
- `state` is `pending`, `answered`, `cancelled` or `interrupted`. A backend restart marks pending requests `interrupted`; the list never returns them.

`POST …/reply` body is `{value:string}`, at most 4000 characters without NUL; when the request offered `choices`, the value must match one of them exactly. Both actions require the request to still be pending in this session: unknown ids return `404`, non-pending ones `409 conflict`, and invalid bodies `400`. On success the awaiting agent tool resolves (reply) or faults (cancel), the request leaves the pending list, and the response is an empty **204**.

When the session's or agent's abort fires — foreground abort, archive or a core restart while the agent still waits — the agent-side request faults with `503 unavailable` ("Operator input was cancelled") and the stored request becomes `cancelled` or `interrupted`.

## Agents and messages

| Route | Query/body | Response |
|---|---|---|
| `GET /v1/sessions/:s/agents` | `filter=active|archived|all` (default `active`; `archived=true` is an alias for `filter=archived`) | `AgentSummary[]` |
| `POST /v1/sessions/:s/agents` | `{from?,name?}`; `from` is an agent ref, default 1 | **201** `AgentSummary` |
| `GET C` | — | `AgentDetail` |
| `PATCH C` | `{name}` | `AgentSummary` |
| `POST C/archive` | — | `{archived:<agent id>}`; abort-then-archive |
| `POST C/unarchive` | — | `{unarchived:<agent id>}` |
| `GET C/events` | `docs=demo.job-runs,demo.workspace` optional | Agent SSE |
| `GET C/entries` | `scope=all|active`; all-entry `cursor`, `limit` default 500, clamped 1–2000 | `{items,next?}`; active returns unpaged `{items}` |
| `GET C/transcript` | `format=json|markdown`, default json | `{format:"json",items}` / `{format:"markdown",text}` |
| `POST C/messages` | `{content,requestId,whenBusy?,waitMs?}` | **202** queued/pending or **200** done/unanswered |
| `POST C/continue` | `{requestId}`; idle conversation only, no message content | **202** `SendResult`; resumes on the existing context |
| `DELETE C/inbox/:submissionId` | — | `{status}` from withdrawing this conversation's input |
| `POST C/abort` | `{background?}`; only boolean `true` includes background work | `{ok:true}` |
| `POST C/fork` | `{entryId,name?}` | **201** `AgentSummary` |
| `GET C/config` | — | `AgentConfig` |
| `PATCH C/config` | `{model?,thinkingLevel?,instructions?,cwd?,readOnly?,maxTurns?}`; `maxTurns:null` clears the limit | `AgentConfig` |
| `GET C/extensions` | — | `AgentExtensions` |
| `PATCH C/extensions` | `{name,enabled}` or `{prompt,enabled}` | `AgentExtensions` |
| `PATCH C/packs/:pack` | `{enabled:boolean}`; built-in agent-scope bundle ID | `AgentExtensions` |
| `POST C/compact` | `{instructions?}` | `{taskId}` |
| `POST C/reset` | `{note?}` | `{ok:true}` |
| `GET C/docs/:kind` | Kind is `demo.job-runs` or `demo.workspace` | `{kind,value}` |
| `POST C/state` | `{operation,path,value?,expectedRevision?}` | `{ok:true,value,revision}` |

All-entry history is cursor-paged: request the next page with `cursor=next`, using the opaque `next` value from the previous response. Active context is unpaged.

`AgentSummary` fields: `{id,name,named,kind,busy,background,parentId?,forkedAt?,ownerAgentId?,ownerTaskId?,archived?,hiddenByCascade?}`. `kind` is `root|fork|subagent`; `background` is a count. `AgentDetail` adds `{sessionId,config,tools,extensions}`. Each tool has `{name,description,replay,parameters,writes,offered}`; replay is `safe|unsafe`.

**Agent archiving.** `POST C/archive` stops the agent's foreground and background work — including every task-owned subagent it owns — then hides it from the default agent lists, the Web network tree and the TUI pickers. `POST C/unarchive` removes the hidden state; children hidden by cascade reappear with the parent. New work on a hidden agent is refused with the distinct `archived` fault (HTTP 409).

!!! note "Archiving hides, never deletes"

    Nothing is deleted: history, receipts, tool results and the session database stay untouched, and archived agents remain resolvable read-only by id, `main` or operator-assigned name. `filter=archived` lists exactly the hidden agents (explicitly archived carry `archived:true`; agents hidden by an ancestor carry `hiddenByCascade:true`). Operator renames are preserved across archive/unarchive, and renaming an archived agent works. Whole-session archive (`DELETE /v1/sessions/:s`) discards per-agent archive rows with the session. Pack spawn keys are unaffected: archived pack **sessions** are still refused on recreate.

Create-agent copies the source's model, cwd, thinking and instructions, **not history** or arbitrary optional extension/filter choices. Core capabilities are always available. Fork preserves history through the selected entry and normally inherits source configuration; managed incident forks drop their managed extension/isolation. Agent names are trimmed/truncated to 100 characters and cannot be all digits; `main` is reserved for agent 1.

### Message and config fields

- `content`: nonblank string, at most 100000 characters (also subject to the JSON byte limit).
- `requestId`: nonempty string, at most 128 characters; stable across retries of one logical message to one agent.
- `whenBusy`: `followUp` (default), `steer`, `reject`.
- `waitMs`: use a nonnegative integer; positive waits cap at 300000 ms. Zero/omitted returns queued immediately, including a repeated submission.
- `thinkingLevel`: `off|minimal|low|medium|high|xhigh`.
- `instructions`: string, truncated to 12000 characters.
- `cwd`: existing backend directory; config changes cannot move managed incident agents out of their worktree.
- `readOnly`: boolean; filters Fleet's known writer names from offered tools, not arbitrary extension effects.

`SendResult` always includes a numeric `submissionId`:

```typescript
{ submissionId: number, status: "queued" | "pending" }
{ submissionId: number, status: "done", answer: { entryId: number, text: string } }
{ submissionId: number, status: "unanswered", reason: string }
```

`AgentExtensions` is `{extensions,packs,builtIn}`. `extensions` lists optional configurable extensions with enabled state, owning `packId` when grouped, and optional prompt checklists. `packs` lists optional agent groups as `{id,version,active,partial}`. Enabling/disabling a group changes every member; individual changes can leave it partial. `builtIn` lists non-switchable runtime identities, including `coding-tools`. Changes apply to subsequent requests.

### State body

`operation` is `create|update|delete|increment`. `path` is a JSON Pointer; empty string addresses the root. `value` is **native JSON**, unlike the agent tool's JSON-encoded `value_json` string. `expectedRevision` is an optional nonnegative safe integer; stale revisions return `409 conflict`.

The backend also accepts shorthand `{goal:string}`, `{increment:true}` or `{note:string}`, optionally with `expectedRevision`. Prefer explicit operations for new clients. The requesting agent receives a state-change entry; storage remains device-wide. See [state constraints](agents-and-sessions.md#app-state-is-device-wide).

## Durable jobs

| Route | Body | Response |
|---|---|---|
| `GET C/jobs` | — | `JobDef[]`; core definitions need no pack activation |
| `POST C/jobs` | `{job,input?}`; accepts `Idempotency-Key` | **201** `{taskId}` |
| `POST C/jobs/:taskId/approval` | `{approved:boolean}` | `{ok:true}`; `409 conflict` unless approval is pending in this agent's run record |
| `GET C/runs` | `filter=active|archived|all` (default `active`) | Job-run records of this conversation, newest first |
| `POST C/runs/:runId/archive` | — | `{archived:<run id>}`; idempotent retries add `{idempotent:true}` |
| `POST C/runs/:runId/unarchive` | — | `{unarchived:<run id>}`; idempotent retries add `{idempotent:true}` |

Run listings are per owning conversation; there is no session-wide run route. `active` hides archived runs and runs whose workers are all archived (transitively); `archived` returns exactly those; `all` returns everything. Archived runs cannot be approved, aborted or restored through mutation APIs (`409`). This is separate from `DELETE C/inbox/:submissionId` and from run retention: `demo.job-runs` keeps a bounded record target per conversation (see [tasks and jobs](tasks-and-jobs.md#retention)).

!!! note "Run archive semantics"

    Archiving a run stops and hides every top-level worker of the run (each worker and everything it owns) but deletes nothing; restore brings the run and its workers back unless a descendant was archived independently. For full run detail fetch `C/docs/demo.job-runs`, subscribe to `C/events?docs=demo.job-runs`, or use core `check_durable_job`.

| Job | Inputs: default; limits | Phases |
|---|---|---|
| `workspace-snapshot` | `path:"."` | scan → measure → save → verify |
| `release-check` | `commits:5`; integer 1–20 | plan → gather → approve → publish → verify |
| `change-watch` | `path:"."`, `checks:5` (2–20), `interval_seconds:4` (2–60) | baseline → repeated watch → report |

Inputs must be an object; unknown keys are invalid. Paths are nonblank strings without NUL. Integer inputs also accept numeric strings. Omitted/null values use defaults.

`JobDef.packId` is optional. Absent means core: the built-in jobs above have no pack activation prerequisite. A present ID identifies an optional owning pack; its activation requirements apply when starting that job.

Definitions/runs carry a version; stable task kinds are `demo.job.<id>`. Successful workflows save to shared App State `/jobs/<id>`. [Tasks and jobs](tasks-and-jobs.md) covers ownership, approval, retention and recovery limits.

## Packs

| Route | Body | Response |
|---|---|---|
| `GET /v1/packs` | — | Optional built-in agent and installed core manifests; core activation is device-wide, agent selection is per agent |
| `POST /v1/packs/install` | ZIP bytes; `application/zip` or `application/octet-stream`, maximum 64 MiB | **201** installed core manifest with `active:false,builtIn:false` |
| `POST /v1/packs/:id/activate` | No body required | `{id,active:true}` |
| `POST /v1/packs/:id/deactivate` | No body required | `{id,active:false}` |
| `DELETE /v1/packs/:id` | — | `{id,uninstalled:true}` |
| `GET /v1/packs/:id/assets/*asset` | — | Active/draining recovery UI asset; no public token in URL |

ZIP install supports core-scoped runtimes. Compatibility, dependency ranges and contribution ownership are checked before execution. Explicit activation and draining/recovery requirements persist across restart. New work stops during draining, but existing decisions and definitions remain available. Unsafe uninstall or dependency removal returns `409 conflict`; persistent pack data is retained.

See [Packs](packs.md) for install/build workflows and [Security](security.md) before loading backend code.

### Optional Fleet Watcher routes

These require the separately installed `fleet-watcher` pack. Read/decision routes remain available while draining; ingestion and new managed-agent work require active admission. All paths below use `/v1` and normal device authentication.

| Route | Body | Response |
|---|---|---|
| `GET /proactive/state` | — | `ProactiveState` |
| `GET /proactive/events` | — | Pack-specific SSE: `snapshot`, `log`, `verdict`, `incident` |
| `POST /proactive/logs` | `{entries:ProactiveLogEntry[]}`; 1–100 entries | `{accepted}` |
| `PATCH /packs/watcher` | `{enabled:boolean}` | `ProactiveState`; starts/pauses watcher, not pack lifecycle |
| `GET /proactive/incidents/:id` | — | `ProactiveIncident` |
| `GET /proactive/incidents/:id/review` | — | `ProactiveReview` |
| `POST /proactive/incidents/:id/decision` | `{approved:boolean,note?}`; note string, truncated to 2000 characters | Updated `ProactiveIncident` |
| `POST /sessions/:s/proactive/agents` | `{kind:"ops-desk"}` or `{kind:"incident",incidentId}` | `AgentSummary` of persistent managed agent |
| `POST /sessions/:s/proactive/incidents/:id/decision` | `{approved:boolean,note?}` | Updated `ProactiveIncident` |
| `GET /watcher/settings` | — | Watcher settings and any pending stream-command edit |
| `POST /watcher/settings` | Validated settings patch (`streamCommand`, `questions`, `provider`, `model`, `thresholds`, `playbook`, `toolAllowlist`) | Applied settings; a changed `streamCommand` is returned as pending |
| `POST /watcher/settings/pending/decision` | `{approved:boolean,note?}` | Settings after applying or rejecting the pending stream command |

See the [Fleet Watcher example](watcher-example.md) for log fields, credentials, the configurable stream and the simulated rollout.

## Artifacts and file streams

Let `A` be `/v1/sessions/:s/agents/:a`.

| Route | Query/headers | Response |
|---|---|---|
| `POST A/artifacts` | `Idempotency-Key`; JSON `{path,name?,caption?}` | Publish an immutable workspace-file snapshot without a model turn; returns `ArtifactMetadata` |
| `GET A/artifacts/:id` | — | `ArtifactMetadata`; context visibility checked |
| `GET A/artifacts/:id/content` | `Range`, `If-Range`; optional `download=1` | Authenticated complete/partial byte stream |
| `HEAD A/artifacts/:id/content` | Same content/range query | Identical content headers, no body |

IDs are opaque references, not paths or bearer capabilities. Metadata includes original publishing context, safe filename, detected MIME, size, SHA-256, timestamp and presentation kind. A fork sees only inherited references at its boundary. Cross-session and unrelated sibling references return `404`.

Publication uses the agent's effective workspace and the same private-path, symlink, secret-content and size checks as `publish_artifact`. Supply a fresh idempotency key for new bytes; retries return the original snapshot. This operator endpoint does not run an agent, approve a pack or install code.

Content supports single ranges (`206`), unsatisfiable/unsupported ranges (`416` with `Content-Range: bytes */SIZE`), immutable ETags and `If-Range`. Responses preserve exact length, safe disposition, private caching, CSP and `nosniff` through the hub. There is no arbitrary filesystem-serving route. See [Files and media](artifacts.md).

## Pack authoring and review

| Route | Body | Response |
|---|---|---|
| `GET A/pack-authoring-guide` | — | `{markdown}` from the shipped core guide |
| `POST A/pack-validation` | `{path,runtime?}` | Fleet-generated `PackValidation`; runtime defaults to requested |
| `GET A/pack-proposals` | — | Array of this agent's proposals |
| `POST A/pack-proposals` | `{path,activate,extensions?,runtimeValidation?}` | **201** immutable staged `PackProposal` |
| `GET A/pack-proposals/:id` | — | Original-target proposal |
| `POST A/pack-proposals/:id/decision` | `{approved,sha256?,note?}` | Updated proposal; approval requires exact SHA-256 |
| `POST A/pack-proposals/:id/cancel` | — | Cancel a pending proposal |
| `GET /v1/packs/proposals` | — | Operator inbox array, across sessions |
| `GET /v1/packs/proposals/:id` | — | Global operator inspection of the exact original target |
| `POST /v1/packs/proposals/:id/decision` | `{approved,sha256?,note?}` | Same decision, never retargeted |
| `POST /v1/packs/proposals/:id/cancel` | — | Cancel a pending request |

Proposal paths refer to files on the target agent's workspace, not the caller's filesystem. Runtime validation imports candidate code only inside a disposable isolated core. `not-run` is not a pass. Agent-supplied output is not accepted as a trusted validation report.

Review records use string agent IDs and ISO timestamps; artifact metadata uses numeric conversation IDs and millisecond timestamps. Proposal status is `pending`, `approved`, `applying`, `applied`, `declined`, `failed` or `cancelled`. Persisted decisions bind the exact archive hash and target; changing bytes requires another review. See [Agent-authored packs](agent-authored-packs.md).


## Agent tools

Core tools include coding/state/jobs/history/orchestration, `publish_artifact`, `pack_authoring_guide`, `validate_pack`, `request_pack_install` and `pack_status`. They are not optional pack members. There is no agent approval tool. Read-only filters and managed-agent restrictions still apply. Use agent detail for actual schemas/availability; optional packs contribute their own tools through the same catalog.

## Streams

Core SSE data is a JSON frame containing `type`; the SSE `event` matches that type. Every connection begins with `hello {apiVersion,scope,serverTime}`.

| Scope | Initial and update frames |
|---|---|
| Device `/v1/events` | `device-info {info}` initially/on pack catalog changes, `tree {tree}`, `activity {items}`, optional `doc {kind,value,revision}` |
| Session `/v1/sessions/:s/events` | `session {agents,tasks,usage}`, then `agents`, `tasks`, `usage` |
| Agent `C/events` | `snapshot {snapshot,inbox}`, `batch {events}`, `inbox {items}`, optional `doc {kind,value}` |

Core streams ping every 15 seconds, disconnect slow viewers above a 2,000,000-byte output buffer and provide fresh snapshots rather than replay on reconnect. `docs` is a comma-separated allowlisted set; unknown kinds return `400 invalid`. Device tree updates are deduplicated/coalesced at 250 ms and their `tree.at` is normalized to `0`; activity timestamps remain actual observation times.

The optional Proactive stream is different: no core `hello` or sequence IDs; event data is the payload itself, with 15-second `keep-alive` comments. Do not assume core framing/buffer behavior applies to it.

The web hub's `/api/stream` is not a backend `/v1` route. It multiplexes subscriptions and adds stream/network/fault/disconnected envelopes. Use SDK `AgentModel` to render agent batches; see [Core API streams](core-api.md#sse-streams).
