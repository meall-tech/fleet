# Core API

Use Fleet's HTTP/JSON API to create sessions, send agent work and inspect durable results. Use SSE to watch changes. Exact routes and wire shapes are in the [API reference](api-reference.md).

## Connect and authenticate

Set the backend URL and token in your shell:

```bash
U='http://127.0.0.1:4780'
T='<device-token>'
curl -fsS "$U/healthz"
curl -fsS "$U/v1/device" -H "Authorization: Bearer $T" | jq .
```

`healthz` returns `{"ok":true}` without authentication. It checks process liveness, not provider credentials or session health.

Every `/v1/*` route requires `Authorization: Bearer <token>`. `X-Fleet-Token` is the alternative when an intermediary strips Authorization. If a Bearer header is present, it takes precedence. Authentication compares SHA-256 digests in constant time.

The token is one shared device credential, not a user account or scoped permission. See [Security](security.md) for remote access guidance.

All-entry history uses `GET /v1/sessions/:s/agents/:a/entries` with `scope=all`, `limit`, and an opaque `cursor`. Follow the response’s `next` value for another page; `scope=active` returns active context without paging.

## Choose stable addresses

- **Device:** persistent `uid` from `/v1/device`; `apiVersion` is `1`.
- **Session:** UUID from a create/list response. A unique case-insensitive name also resolves.
- **Agent:** numeric conversation ID inside a session. `main` always addresses ID `1`; a unique case-insensitive name also resolves.
- **Submission/task/entry:** numeric IDs belonging to that session's harness. Save the session ID with them.

Duplicate names return `409 ambiguous`. URL-encode names if you use them in paths; prefer returned IDs in automation.

The device response also includes start directories, available models, a default model ID, storage paths, jobs and pack summaries. Model references use `{provider,modelId}`; don't assume two devices expose the same catalog or credentials.

## Create and message an offline agent

This recipe requires a **separate backend started with `FLEET_PROVIDER=faux`**, `curl` and `jq`. See [Development](development.md) for an isolated backend; do not switch a live device's provider just to run the example.

The commands use the first advertised directory, capture real IDs, and can be run sequentially in the same shell:

```bash
U='http://127.0.0.1:4780'
T='<device-token>'
D=$(curl -fsS "$U/v1/device" -H "Authorization: Bearer $T")
CWD=$(printf '%s' "$D" | jq -er '.startDirs[0]')
KEY="docs-$(date +%s)-$$"
BODY=$(jq -nc --arg cwd "$CWD" \
  '{name:"API example",cwd:$cwd,model:{provider:"faux",modelId:"echo"}}')
S=$(curl -fsS -X POST "$U/v1/sessions" \
  -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $KEY-session" -d "$BODY" | jq -er .id)
A="$U/v1/sessions/$S/agents/main"

MESSAGE=$(curl -fsS -X POST "$A/messages" \
  -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d "$(jq -nc --arg id "$KEY-message" \
    '{content:"hello",requestId:$id,waitMs:15000}')")
printf '%s\n' "$MESSAGE" | jq .
SUBMISSION_ID=$(printf '%s' "$MESSAGE" | jq -er .submissionId)
curl -fsS "$A/transcript?format=markdown" \
  -H "Authorization: Bearer $T" | jq -r .text
```

Faux responds to plain text with `Echo: …`; it is not a real language model. It also supports scripted prompts such as `jobs?`, `job: workspace-snapshot {"path":"."}` and `check: <task-id>`. Shell-prefixed `!` prompts really execute tools on the backend.

## Retry without creating duplicate work

### Creation requests

Session creation, agent creation, fork **and direct job start** accept `Idempotency-Key` (up to 128 characters). Keep one key for one logical request.

The backend serializes concurrent uses of the same key. Once a successful response is saved, a matching method/path returns it with `Idempotent-Replay: true`. Reusing the key with another literal method/path returns `400 invalid`. The body is not compared: changing it does not change a saved response.

Keys are device-wide, including aliases in literal paths. Responses older than 24 hours are pruned at startup; do not treat them as permanent receipts.

!!! note "Idempotency is replay of a saved response, not a transaction"

    The effect and the saved HTTP response are not one database transaction: a process failure between them can leave a creation whose response was not saved. Reconcile the resource before repeating uncertain creation after a crash.

### Agent messages

`POST .../messages` requires a nonempty `requestId` of at most 128 characters. The harness deduplicates admission for that conversation. A retry of the same logical message must reuse its ID; a new message gets a new ID.

`whenBusy` defaults to `followUp`. Use `steer` to steer active work or `reject` to receive `409 busy` instead of queueing.

Without a wait, the route returns `202 {submissionId,status:"queued"}`. With positive `waitMs` (capped at 300000), it may return a done/unanswered result or `202` queued/pending. Every result includes `submissionId`.

Poll the returned submission when needed:

```bash
# Uses the actual submission ID captured in the creation example.
curl -fsS "$U/v1/sessions/$S/submissions/$SUBMISSION_ID?waitMs=15000" \
  -H "Authorization: Bearer $T" | jq .
```

Wait expiry or caller disconnect cancels only the HTTP wait, not admitted work. Use the [abort/withdraw routes](agents-and-sessions.md#message-submission-and-work-control) to stop it explicitly.

## JSON errors and retries

Errors use a stable code and human-readable message:

```json
{"error":{"code":"conflict","message":"..."}}
```

| Code | HTTP | Action |
|---|---:|---|
| `unauthorized` | 401 | Check the selected device and token |
| `not_found` | 404 | Refresh resource IDs |
| `invalid` | 400 | Correct the body/query; JSON request bodies are limited to 256 KiB |
| `busy` | 409 | Retry later or choose queue/steer |
| `conflict` | 409 | Refresh revision/approval/pack state |
| `ambiguous` | 409 | Use IDs rather than duplicate names |
| `archived` | 409 | The agent/run is archived; unarchive it or select another agent |
| `unavailable` | 503 | Resolve a session/runtime/storage problem |
| `internal` | 500 | Inspect backend logs; don't blindly repeat effects |
| `offline` | Client/proxy | Check connectivity; SDK/hub transport failure, not an ordinary core route result |

For `internal`, timeout or disconnect, first determine whether work was admitted. A failed HTTP response is not proof that no effect occurred.

## Agent configuration and tool visibility

Read/update `/agents/:a/config` for model, thinking level, instructions, cwd and `readOnly`. Changes apply to subsequent requests, not an already prepared provider call.

`AgentDetail.tools` reports registered selected-extension tools, their JSON schemas, replay policy, `writes` classification and whether each is `offered`. The built-in writer-name list drives read-only filtering; arbitrary extension tools are not automatically classified. Read-only is not a sandbox. See [Agents and sessions](agents-and-sessions.md#agent-configuration-and-read-only-tools).

## SSE streams

Watch a device without taking ownership of work:

```bash
curl -NsS "$U/v1/events?docs=app.shared-state" \
  -H "Authorization: Bearer $T"
```

Core streams send `hello`, initial state and then updates. They send `: ping` comments every 15 seconds. Treat roughly 45 seconds without traffic as a reconnect signal.

- Device: device info initially and when the pack catalog changes, tree, activity transitions and requested shared-state document. The hub forwards catalog changes so an open Web UI can discover installed/activated panels without rebuilding or reloading.
- Session: agents, live tasks and usage.
- Agent: pi-durable snapshot/inbox, event batches and requested conversation documents.

Event IDs are per-connection counters, **not durable cursors**. Reconnect gets a fresh snapshot; missed deltas are not replayed. A viewer buffered beyond 2,000,000 bytes is closed. Device tree/activity updates are coalesced, so they are not an audit log of every transition.

For JS transcript rendering, feed agent frames into SDK `AgentModel`; don't treat every delta as a complete message. Use stored entries or transcript queries for persisted history. Optional pack streams can use different framing; see their reference.

## App State optimistic concurrency

1. Read `GET /v1/docs/app.shared-state` to obtain `{kind,value,revision}`.
2. Send an operation to `POST .../agents/:a/state` with that numeric `expectedRevision`.
3. On `409 conflict`, fetch current state, reconcile and retry with its revision.

The guard covers the **whole device-wide document**, not one agent or field. Omit it only when stale-write detection is unnecessary. Direct mutations are not idempotency-key operations: retrying an increment can increment twice. Core tool/job mutations use their own durable receipts. See [App State operations](agents-and-sessions.md#app-state-is-device-wide).
