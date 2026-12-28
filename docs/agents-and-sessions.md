# Agents and sessions

Create a **session** for a workspace on a device. Use its **agents** to hold separate conversations or explore branches without mixing history.

- A session has a UUID, one pi-durable harness and one SQLite database.
- An agent has a numeric conversation ID within that session.
- `Main` is agent 1. Names are labels; IDs are the reliable addresses.

See [Core API](core-api.md#create-and-message-an-offline-agent) for a copyable faux create/send example. The [API reference](api-reference.md#agents-and-messages) lists every body and response.

## Sessions: create, reopen, archive

### Create in a backend directory

1. Read `/v1/device` for model choices and `startDirs`.
2. Browse `/v1/fs/dirs?path=…` or use an existing backend directory.
3. Create with `{name,cwd,model:{provider,modelId},thinkingLevel?}`.
4. Save the returned session UUID and agent IDs.

Cwd is canonicalized on the device, not on the client. `~` means backend home; a relative create cwd uses the first start directory (home if none). Browsing uses the backend process cwd for relative paths. Start directories are navigation defaults, not a filesystem allowlist.

Names are trimmed to 100 characters. Create allows a blank label and substitutes `Untitled session`; renames require a nonblank label. Duplicate session names are allowed, but name-based requests then return `409 ambiguous`.

### Reopen after restart

Startup opens every catalogued session database and resumes its harness. A database that cannot open remains listed with `error`, empty `agents` and `busy:false`; calls requiring its harness return `503 unavailable`.

The backend checks stored model references before recovery. If a model/provider is no longer registered, it routes that agent to the device's default model and updates Main's catalog model. A restart therefore does not guarantee the old model stays selected when provider configuration changes.

### Archive a session

`DELETE /v1/sessions/:s` aborts foreground and background work, closes the harness, moves its database directory under `archive/`, then removes active session/name records. The response contains the archive directory path.

This is not transcript erasure or workspace deletion. No archive restore endpoint exists. For backup or path moves, see [Architecture](architecture.md#back-up-or-move-a-device).

## Pick the right kind of agent

| Action | History | Configuration and ownership |
|---|---|---|
| Create-agent `{from?,name?}` | Starts without source history | Copies model/cwd/thinking/instructions; core capabilities available; ownerless |
| Fork `{entryId,name?}` | Uses source context through a stored entry | Normally inherits source config/extensions; ownerless |
| Core `subagent {task}` | Delegated child conversation | Owned by the tool task; parent interruption interrupts it |
| Core `start_session` | New, separate database | Independent session on the same device; can receive a first prompt |

Create-agent defaults `from` to agent 1. It does **not** clone a source's read-only filter or arbitrary extension selection. Forks of managed incident agents return to the session cwd and drop their managed incident extension.

Agent summaries expose `kind`, optional fork/owner IDs, `busy` and a background-task count. `busy:false` does not mean there is no background work. Agent labels default to `Main`, `Root #N`, `Fork #N` or `Subagent #N`. Custom names cannot be all digits; `main` is reserved for ID 1.

### Core capabilities and optional extensions

State, durable jobs, history search and orchestration are always core capabilities, for new and persisted agents. They do not require an optional pack selection. Read-only filtering and managed-agent tool restrictions still determine which tools a model is offered.

Safety prompt guidance and Jev shell review are opt-in members of the installable `fleet-agent-safety` pack. Its group switch changes both; individual switches can leave it partial. A normal fork inherits optional selections. Changes apply to subsequent requests, without erasing past entries or canceling running background work. See [Extensions](extensions.md).

## Message submission and work control

Send `{content,requestId,whenBusy?,waitMs?}` to the chosen agent's `/messages` route. Content must be nonblank and at most 100000 characters; the JSON body also has a 256 KiB limit. Request IDs are nonempty strings of at most 128 characters.

Keep one request ID per logical message when retrying. A new ID after a timeout can create duplicate work.

Choose busy behavior:

- `followUp` (default): queue a follow-up.
- `steer`: steer the active run.
- `reject`: receive `409 busy` rather than queueing while busy.

No wait returns `202` with the submission ID. A positive wait (maximum five minutes) can return done/unanswered or queued/pending. Poll the session's `/submissions/:id` resource after a timeout. Caller disconnect and wait expiry do not abort admitted work.

To stop work explicitly:

- `DELETE .../inbox/:submissionId`: withdraw that agent's queued input.
- `POST .../abort` with `{}`: stop foreground work.
- The same route with `{"background":true}`: include background work.
- Session `/tasks/:taskId/abort`: stop a specific task. See [Tasks and jobs](tasks-and-jobs.md#task-graph-versus-job-record).

## Agent configuration and read-only tools

`GET/PATCH .../config` handles:

- `model:{provider,modelId}` from the backend catalog.
- `thinkingLevel`: `off`, `minimal`, `low`, `medium`, `high`, `xhigh`.
- `instructions`: string truncated to 12000 characters.
- `cwd`: existing backend directory; managed incident agents cannot leave their worktree through this route.
- `readOnly`: boolean tool filtering.
- `maxTurns`: positive integer tool rounds per run; `null` clears the limit. Each continuation starts a new run with a fresh count.

Configuration applies to subsequent requests. Changing an agent's cwd does not rename/move the session workspace or update the session's catalog cwd.

Reaching the tool-round limit stops the run after that round's tools finish. The conversation and its results remain available. Use `/continue` in either client, or the Web chat's continuation button, to resume without adding a synthetic user message. The API is `POST .../continue` with `{requestId}`; it is for idle conversations and rejects a busy one.

## Auto-retry of provider/LLM failures

When a model call fails transiently (network outage, dropped connection, provider 429/5xx), the run engine retries on its own before the operator ever sees a failure:

- Defaults: 3 retries, 2 s base delay doubling per attempt (2 s, 4 s, 8 s), each delay capped at 60 s. Retries are durable: the run sleeps through them even across a device restart.
- During the wait both clients show `auto-retrying (attempt x) in y s` with a live countdown, alongside the error text; the run is still active, not failed.
- The engine retries only the error classes its upstream classifier marks retryable; every error that still stops the run is handled by the automatic continue below, which retries **any** failure regardless of class — the retry-everything, capped policy of #202.
- Once the engine's attempts are exhausted the run fails and both clients surface the error with the manual **Continue without a new message** affordance. On top of that, the Web chat retries the continue action automatically with exponential backoff — the first continue after 10 seconds, then 20 s, 40 s (delay capped at 60 s), up to 3 continue attempts (labelled `auto-retrying (attempt x of 3) in y s` in front of the manual button, which stays available) — so an overnight transient failure, an exhausted usage/quota window, or a TLS/EPROTO handshake error recovers unattended. Quota/billing/usage-limit failures are retried too: a Codex/OpenCode-style 5h usage window is eventually restored, so the 10 s first wait keeps the provider from being hammered while the cap still surfaces a genuinely dead error to the operator. The retry budget survives a failed continue cycle (a continue whose run fails again does not reset it), so the cap stays reachable: only a run that ends failure-free (success) or a genuine operator action (the manual Continue button) resets it. A resumed run, a rejected continue call (which reschedules the next backoff step), or the attempt cap stops the automatic retry and leaves the error as before; operator-caused stops (an interrupt, nothing-to-answer) fail fast as before.

Read-only removes Fleet's known writer names: `bash`, `write`, `edit`, `update_state`, `run_durable_job`, `subagent`, `start_session`, `start_agent`, `publish_artifact`, `validate_pack` and `request_pack_install`. Agent detail reports each tool's `writes`, `offered`, schema and replay policy.

This classification is a fixed built-in list; arbitrary extension tools have no automatic write annotation. The setting does not block direct state/job APIs or sandbox the service account. See [Security](security.md), rather than relying on the label for isolation.

## Reset, fork, compaction

### Start fresh without erasing history

`POST .../reset` optionally takes `{note}`. It starts a fresh active context; stored history remains available. Core `handoff {note}` also starts a fresh model context with a handoff note.

Use a fork when you want a separate branch. Choose a real `entryId` from `/entries` or a completed message's `answer.entryId`; task IDs and submission IDs are not entry IDs.

### Reduce active context

Manual `/compact` optionally accepts `{instructions}` and returns its task ID. Automatic compaction is a session-wide policy persisted in the catalog and read at the next request:

- Blocking threshold: `model contextWindow - reserveTokens`.
- Background threshold: blocking threshold minus `backgroundTokens`.
- `backgroundTokens:0` disables background compaction; `enabled:false` disables automatic compaction.
- `keepRecentTokens` controls recent context retained in a summary.

Defaults target background at 200000 and blocking at 250000 tokens when the model window permits. Smaller windows use 16384 reserve/32768 background margins; keep-recent defaults to 2000. A model change that leaves fewer than 32768 tokens before the blocking threshold refits reserve/background defaults.

Compaction summarizes active context; it does not delete old stored entries. See the [compaction API](api-reference.md#sessions) for accepted ranges.

### Read stored versus active history

- `/entries?scope=all`: paged stored entries; follow opaque `next` cursors.
- `/entries?scope=active`: unpaged active context.
- `/transcript?format=json|markdown`: normalized **active** transcript, not an all-history export.
- Core `search_history`: stored entries with active/compacted/before-reset labels; currently scans up to 10000 entries and returns pages of at most 50 matches.

## App State is device-wide

App State is shared by every session, agent, fork and job. It lives in `app-state.sqlite`, not in a workspace file or a historical fork snapshot. A fresh device starts with:

```json
{"goal":"Explore durable agents","counter":0,"notes":[]}
```

### Make a revision-guarded edit

Using `A`, `U` and `T` from the [Core API recipe](core-api.md#create-and-message-an-offline-agent):

```bash
STATE=$(curl -fsS "$U/v1/docs/app.shared-state" -H "Authorization: Bearer $T")
REV=$(printf '%s' "$STATE" | jq -er .revision)
curl -fsS -X POST "$A/state" \
  -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d "$(jq -nc --argjson rev "$REV" \
    '{operation:"increment",path:"/counter",value:1,expectedRevision:$rev}')" | jq .
```

A stale revision returns `409 conflict` without changing state. Re-read and reconcile. The guard is a nonnegative safe integer and covers the whole document. Each successful mutation increments the global revision once; a later writer may already be reflected when the API takes its response snapshot.

### State operations

- `create`: add a new field or array item; parent must exist.
- `update`: replace an existing value.
- `delete`: remove an existing field/item; array deletion shifts later indices.
- `increment`: add a numeric value to an existing number.

Paths are JSON Pointers: escape `~` as `~0`, `/` as `~1`; `/-` appends to an array. Empty path with `update` replaces the root object; empty path with `delete` clears it. Root must remain an object; nested arrays/scalars/null are allowed. State is bounded to 100000 serialized characters and depth 24; reserved prototype-related keys are rejected.

The API uses native JSON `value`. Core `update_state` instead takes JSON-encoded text in `value_json`, such as `"3"` for numeric 3 or `"\"hello\""` for a string. Tool changes use replay receipts. Direct HTTP increments have no such receipt; do not blindly repeat them after an uncertain response.

Jobs save current results under `/jobs/<job-id>`. A new run from any session can replace the same path. Per-conversation job records are a different, bounded history; see [Tasks and jobs](tasks-and-jobs.md).

## Session and agent events

Use `/v1/tree` or device SSE for an overview. Session SSE carries agents/live tasks/usage; agent SSE carries a pi-durable snapshot, inbox and event batches, plus requested documents.

These are live views, not durable event logs. Reconnect for fresh state; closing a viewer never cancels work. Framing and reconnect behavior are in [Core API](core-api.md#sse-streams).
