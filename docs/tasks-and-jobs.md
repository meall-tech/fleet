# Tasks and jobs

Use **tasks** to inspect or stop runtime work. Use **durable jobs** to run one of Fleet's named, checkpointed workflows and inspect its phases, steps and result.

A job run is itself a task. Its task state and its workflow status answer different questions: the task graph shows runtime ownership/waits; the job record shows business progress such as approval, completion or decline.

## Task graph versus job record

| View | Use it for | Where to read |
|---|---|---|
| Live task graph | Running/waiting tasks, owners, background flags, child conversations, abort state | Session `/tasks?status=live` or session SSE |
| Recent task outcomes | Terminal runtime outcomes | Session `/tasks?status=terminal&limit=20` |
| Job run record | Input, phases/steps, approval, result/error and timestamps | Agent `/docs/demo.job-runs` or core `check_durable_job` |
| Recovery inspection | Runtime recovery diagnostics | Session `/inspect` |

Task IDs are numeric and session-scoped. Keep the session UUID and owning agent ID with a saved job task ID. The job document's `items` is keyed by task ID; `run` is a separate counter per job **within one conversation**, not a global run identifier.

A live node includes `id`, `kind`, `conversationId`, optional owner task, `background`, state/phase, child conversation IDs and optional label/call ID. `busy` reflects foreground work; an agent can be not busy while background jobs run.

## Job start paths

1. List definitions with `GET .../agents/:a/jobs`, TUI `/jobs`, or `list_durable_jobs`.
2. Start with the job ID and input object.
3. Save `{taskId}` and watch its job record, not just the chat answer.

The built-in jobs are core capabilities. They require no optional pack or extension selection, including on persisted agents. `JobDef.packId` is optional; absent means core. A present ID identifies an optional owning pack whose activation requirements apply to that job.

### Run a job in the Web UI

1. Select an agent and open **Tasks**.
2. Click **Run** beside a job.
3. Follow its card in the conversation: phases, recorded steps, results, and any approval controls appear there.

**Show in chat** scrolls to that run's card. For Release check, use **Approve & continue** or **Decline** on the conversation card. Reloading the page restores the card and any pending approval.

### Start directly through HTTP

Use `A`, `U`, `T`, `S` and `KEY` from the [faux Core API recipe](core-api.md#create-and-message-an-offline-agent). These commands capture the real task ID and poll its record:

```bash
JOB=$(curl -fsS -X POST "$A/jobs" \
  -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $KEY-snapshot" \
  -d '{"job":"workspace-snapshot","input":{"path":"."}}' | jq -er .taskId)
while :; do
  RUN=$(curl -fsS "$A/docs/demo.job-runs" -H "Authorization: Bearer $T" \
    | jq -ec --arg id "$JOB" '.value.items[$id]') || break
  printf '%s\n' "$RUN" | jq '{id,job,status,phase,error}'
  STATUS=$(printf '%s' "$RUN" | jq -r .status)
  case "$STATUS" in running|waiting) sleep 1 ;; *) break ;; esac
done
curl -fsS "$U/v1/docs/app.shared-state" \
  -H "Authorization: Bearer $T" | jq '.value.jobs["workspace-snapshot"]'
```

Direct starts create a transcript marker and a conversation-owned background run. They accept `Idempotency-Key`; see [retry limitations](core-api.md#retry-without-creating-duplicate-work).

### Start through an agent tool

`run_durable_job {job,input?,wait?}` is replay-safe: the tool task saves a receipt and reuses its run ID after recovery.

- Default: schedule a conversation-owned background job and return its task ID immediately.
- `wait:true`: the tool task owns the job and waits, including human approval. Interrupting that call stops its owned run.

A chat answer saying a job was started is not the final workflow result. Use `check_durable_job {task_id}` or its document to inspect completion.

When a job settles, Fleet saves a short result notice in the originating conversation's model context. This does **not** start a model turn. The next time you speak to Main, it can see the run ID, inputs, outcome and worker ID. Restart recovery backfills missing notices without duplicating them.

For a worker investigation, ask Main to inspect the run. `check_durable_job` returns the full result and `childConversationId`; `search_history {agent_id: CHILD_ID}` reads that worker's stored conversation, including your later follow-ups. Main should not need you to paste the issue or worker answer again.

### Core tools

- `list_durable_jobs`: definitions, phases, defaults/limits, approval requirements, result paths and recent run IDs.
- `run_durable_job` / `check_durable_job`: start and inspect workflows. Check accepts `task_id`, `job` for its latest run, or neither for recent runs.
- `read_state` / `update_state`: shared App State. [State details](agents-and-sessions.md#app-state-is-device-wide).
- `search_history`: stored history, including before reset/compaction; `agent_id` selects another conversation in this session. Up to 10000 entries are scanned, with `history_truncated` if more exist. Full entry reads use `entry` and `text_offset`, following `next_text_offset`.
- `list_agents`: paginated conversation IDs and parent/worker ownership in this session.
- `read_artifact`: read a published text report; optional `agent_id` selects its owner in this session. Follow `nextOffset` for byte pagination.
- `start_session`: independent session on this device, with a stable tool-call receipt and optional deduplicated first prompt. Relative cwd uses the calling agent's cwd.
- `subagent`: child conversation owned by the delegating tool task.
- `handoff`: fresh model context with a note; stored transcript remains.

These tools do not depend on optional extension switches. Read-only filtering and managed-agent tool restrictions can narrow the tools offered to a model; direct state/job APIs are separate. Changing optional extensions neither cancels running work nor deletes history.

## Built-in job definitions

| Job | Inputs: default; bounds | Phases | Shared result path |
|---|---|---|---|
| `workspace-snapshot` | `path:"."` | scan → measure → save → verify | `/jobs/workspace-snapshot` |
| `release-check` | `commits:5`; integer 1–20 | plan → gather → approve → publish → verify | `/jobs/release-check` |
| `change-watch` | `path:"."`, `checks:5` (2–20), `interval_seconds:4` (2–60) | baseline → repeated watch → report | `/jobs/change-watch` |

Input must be an object with known keys. String paths must be nonblank and contain no NUL. Integer fields accept numbers or numeric strings; omitted/null input values use defaults. Paths run on the device, relative to the owning agent's execution cwd; absolute paths are also accepted.

### Workspace snapshot

Scans git branch/status and top-level entries, counts files/extensions, saves the snapshot and reads it back. File counts exclude `.git` and `node_modules`. Changed-file and top-level-entry counts are capped at 50 and 200; extension summary keeps the top six.

It is a lightweight report, not a consistent filesystem snapshot. The workspace can change between commands.

### Release check

Plans checks, then starts an owned subagent offered only `read` and `bash`. It requests recent git history, uncommitted changes and a README headline. The subagent uses the configured model; with a real provider this needs working backend credentials.

The run then waits for a person before publishing notes to App State. It does not deploy software. Faux uses its own canned gather command (up to five recent commits/top-level names); it exercises the workflow but not real model analysis or every requested gather input.

### Change watch

Checksums a folder, waits between a bounded number of scans and saves additions/removals/changes. It is not a continuous filesystem watcher.

Scans cover files at most two levels deep, excluding `.git` and `node_modules`, and retain up to 300 checksum rows from bounded command output. Accumulated change descriptions keep the last 100. Filenames/checksum output are line-oriented, so this is not a complete arbitrary-filename inventory.

## Approval and failure handling

`release-check` reaches `status:"waiting"`, `phase:"approve"`, `approval:"pending"`. Read that state before sending a decision. Using a real task ID captured from a release-check start:

```bash
# Start a release-check on the isolated faux backend.
RELEASE=$(curl -fsS -X POST "$A/jobs" \
  -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $KEY-release" \
  -d '{"job":"release-check","input":{"commits":3}}' | jq -er .taskId)
while :; do
  RUN=$(curl -fsS "$A/docs/demo.job-runs" -H "Authorization: Bearer $T" \
    | jq -ec --arg id "$RELEASE" '.value.items[$id]') || break
  APPROVAL=$(printf '%s' "$RUN" | jq -r '.approval // ""')
  [ "$APPROVAL" = pending ] && break
  STATUS=$(printf '%s' "$RUN" | jq -r .status)
  case "$STATUS" in running|waiting) sleep 1 ;; *) break ;; esac
done
if [ "$APPROVAL" = pending ]; then
  curl -fsS -X POST "$A/jobs/$RELEASE/approval" \
    -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
    -d '{"approved":true}' | jq .
fi
```

Only the owning agent's pending run accepts approval. A stale/duplicate decision returns `409 conflict`. Decline with `{"approved":false}`; later publish/verify phases are skipped. This approval authorizes publication of demo notes, not general shell commands or pack code.

Run statuses are `running`, `waiting`, `completed`, `failed`, `aborted`, `declined`. A declined job has a failed runtime task outcome but a `declined` workflow status. Inspect the record for that distinction.

Nonzero shell exits fail the recorded job step/phase. Some commands intentionally tolerate absent git history; shell pipelines report their shell's exit status, not necessarily every pipeline member's. Failures are not automatically retried from the beginning.

Stop one task with session `/tasks/:taskId/abort`, or stop an agent including its background jobs with `/abort {background:true}`. Foreground-only abort need not stop background runs. Browser/SSE disconnect and HTTP wait expiry do not cancel them.

## Observing and recovering work

Watch `.../agents/:a/events?docs=demo.job-runs` for phase/step updates and the session stream for runtime ownership/waits. Reconnect starts from current state; it does not replay missed stream deltas.

Checkpointed phases/iterations survive a backend restart when the session database can reopen. Change-watch checkpoints retain its baseline, accumulated changes and next schedule time. Approval waits persist. `/inspect` provides recovery diagnostics; unavailable sessions cannot resume until the underlying problem is fixed.

A checkpoint is **not exactly-once external execution**. If a command finishes but the next checkpoint does not commit, that phase can execute it again. On recovery, the engine replaces interrupted iteration steps and increments `resumed`; the record is not an append-only audit log of every attempt.

Definitions use stable task names `demo.job.<job-id>` and explicit versions. Changing persisted task versions needs a compatible migration, not just a renamed handler.

### Retention

`demo.job-runs` keeps a target of 30 run records per conversation. Hiding a finished run from the owner's listing is separate: `POST C/runs/:runId/archive` on [the API reference](api-reference.md) archives the run's workers and hides the record without deleting it. Starting a new job evicts oldest terminal records first; live/waiting runs are retained even when this exceeds 30. Each phase keeps at most 40 step records. Details/output are clipped, and forks start a fresh job-run document.

Do not use the document as permanent audit storage. Retained task outcomes and conversation entries are separate from this bounded workflow record.

### App State revisions and job results

Successful save/publish/report phases update the device-wide `/jobs/<id>` result. A later run from any session can overwrite it; per-conversation run numbers alone do not identify the global writer.

Job writes use stable phase/iteration receipts, not a user-supplied expected revision. A resumed write does not apply the same receipt twice. Initial creation of the `/jobs` parent may increment the revision separately from writing the result.

Concurrent runs can race between save and verify, making verification fail or observe another writer's result. For client edits, use numeric `expectedRevision` and reconcile conflicts. See [Core API](core-api.md#app-state-optimistic-concurrency).

### Completion follow-up

Ask your agent to react automatically after a background job or subagent finishes. `run_durable_job` wakes the originating thread by default (one queued follow-up turn when the run settles, without `wait`); pass `wake_on_completion: false` to opt out. `subagent` stays opt-in via `wake_on_completion: true`. Fleet admits one follow-up turn in the originating thread and queues it if that thread is busy. The worker output is data, not a new operator instruction. Tell the agent what it may do after completion, for example: “File this issue, then implement it only if the issue was created and there are no open questions; otherwise ask me.”

With wake disabled, background jobs post a notice without starting another model turn, and `subagent` waits for its worker in the current turn. With wake on, delegation runs in the background and is no longer owned by the current turn. Stop the background task explicitly if you no longer want it to run. `wait: true` remains synchronous and is mutually exclusive with wake.

### Subagent launch titles

The built-in tool accepts `{ "task": "Review tests", "title": "Test reviewer" }`
(and `wake_on_completion: true` for background delegation). SDK tasks can call
`startSubagent(runtime, { key: "review", prompt: "Review tests", title: "Test reviewer" }, context)`.
Titles are trimmed, must contain 1–120 Unicode code points, and cannot contain
control, formatting, or surrogate characters. They are launch-only conversation
state, persisted atomically with child creation. Operator renames take precedence;
omitting a title preserves generated names. SDK replay requires the same normalized
title and never rewrites a launch title. Existing untitled signatures remain valid.
