# Pack development

!!! note "Release binary vs checkout tools"
    The release binary supports `fleet pack build`, `fleet pack validate`, `fleet pack validator`, pack review/management, and `fleet browser bridge`. Examples using `./fleet` or `npm` retain the source-checkout workflow. Docker runtime validation needs Docker Engine; compiling a pack that imports third-party packages requires those dependencies in the pack workspace. See [CLI scope](cli-reference.md).

A pack is a self-contained ZIP with a manifest, a backend module, optional browser code and assets. It extends a core through the public SDK; it does not import `Store` or another Fleet backend implementation file.

Use [Agent-authored packs](agent-authored-packs.md) for the review workflow. This page covers the code and lifecycle contract.

## Source and archive layout

A source directory can contain TypeScript, tests and a development `package.json`:

```text
packs/example-pack/
├── fleet-pack.json
├── backend/index.ts
├── ui/index.js
└── assets/
```

Build it with:

```sh
./fleet pack build ./packs/example-pack --out ./dist/example-pack.zip
```

The builder bundles backend code into `backend/index.mjs`. Source dependencies must be available while building; the installed pack does not run `npm install`. Public engine packages already shipped with the core are available to the generic builder. Additional dependencies belong to the pack's source package.

The ZIP has `fleet-pack.json` at its root, not inside another directory. It includes runtime outputs and an editable snapshot under reserved `assets/fleet-source/`. This contains the manifest, backend source and tests, pack-local runtime inputs, declared browser entry, and optional `package.json`, `package-lock.json` and `tsconfig.json`. It excludes dependencies, Git metadata, credentials and unrelated directories. Review source and package metadata for embedded secrets before sharing.

To modify an installed pack, copy its complete installed directory into a workspace, then overlay the contents of `assets/fleet-source/` onto that copy. This restores TypeScript while keeping the root runtime assets. Edit the source, increase the pack release version, build, test and request a reviewed update. The builder regenerates the snapshot; it does not recursively include old snapshots. SDK import paths and development dependencies may need adjustment on another machine.

The authoring guide reports `packageDirectory` and `editableSourceDirectory` separately. Older archives may lack editable sources. Recover their original authoring workspace if available; otherwise inspect the shipped JavaScript and validate changes rather than assuming a bundle cannot be modified.

## Declare compatibility and capabilities

A tool-only pack can use this manifest:

```json
{
  "schemaVersion": 1,
  "id": "example-pack",
  "version": "1.0.0",
  "title": "Workspace counter",
  "description": "Count entries in the selected agent's workspace.",
  "activation": "core",
  "installed": true,
  "compatibility": {
    "sdk": 1,
    "fleetApi": { "min": 1, "max": 1 },
    "piDurable": ">=1.6.0 <1.7.0"
  },
  "access": [{
    "kind": "filesystem",
    "description": "Read directory entries in the selected workspace."
  }],
  "runtime": { "backendEntry": "backend/index.mjs" },
  "components": {
    "extensions": [{
      "id": "example.workspace",
      "title": "Workspace counter",
      "description": "Read the number of entries in the working directory."
    }],
    "tools": [],
    "jobs": [],
    "ui": [],
    "triggers": []
  }
}
```

All five component arrays are required. They advertise capabilities; they do not create implementations. The runtime contributes the actual extensions, tools, documents and tasks.

`schemaVersion`, SDK compatibility and Fleet API compatibility are separate from the pack's release `version`. Engine compatibility accepts a supported version range. Dependency IDs go in `requires`; optional `compatibility.packVersions` binds those dependencies to compatible release ranges.

New packs for this release use Pi 1.6 and `@earendil-works/pi-schema`. Tool implementations return `output`, not the older `content` field. Document definitions must declare `checkpointWhen`; `() => false` keeps ordinary edits as deltas. Durable waits belong in persisted sleeping/waiting checkpoints, not an invocation-local `runtime.sleep()` call.

Declared access is review information, not an operating-system sandbox. Backend modules have core process privileges; browser modules execute in Fleet's trusted origin after activation.

## Backend entry contract

Save this as `packs/example-pack/backend/index.ts`:

```ts
import { readdir } from "node:fs/promises";
import { obj } from "@earendil-works/pi-schema";
import { defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import type { PackHost, PackRuntime, PackSession } from "../../../apps/fleet-sdk/src/node/pack-host.js";

export async function register(host: PackHost): Promise<PackRuntime> {
  let accepting = true;
  host.recoveryRouter.get("/example-pack/status", (_req, res) => {
    res.json({ packId: host.manifest.id, accepting });
  });

  return {
    async session(session: PackSession) {
      const count = defineTool({
        name: "count_workspace_entries",
        description: "Read the number of immediate entries in this agent's working directory.",
        parameters: obj({}),
        replay: "safe",
        async execute(_args, api, context) {
          const cwd = (await api.agent(context)).cwd ?? session.cwd;
          const entries = await readdir(cwd, { withFileTypes: true });
          return { output: [{ type: "text", text: JSON.stringify({
            files: entries.filter(entry => entry.isFile()).length,
            directories: entries.filter(entry => entry.isDirectory()).length
          }) }] };
        }
      });
      return {
        extensions: [{
          extension: defineExtension({
            name: "example.workspace",
            tools: [count],
            sections: [section("example-workspace", () =>
              "Use count_workspace_entries for a quick workspace directory count; it does not recurse.")]
          }),
          selection: "optional",
          title: "Workspace counter",
          description: "Read a workspace directory count."
        }],
        readOnlyTools: ["count_workspace_entries"]
      };
    },
    async quiesce() { accepting = false; },
    async dispose() { accepting = false; }
  };
}
```

The example owns no timers, processes or files requiring disposal. Larger packs must stop producers in `quiesce()` and release their remaining resources in `dispose()`. Fleet owns admission while a pack drains; do not break an already admitted durable continuation by treating every tool invocation as new work.

For TypeScript annotations, use `PackHost`, `PackRuntime` and `PackSession` from `apps/fleet-sdk/src/node/pack-host.ts`. This is a Node-only entry; browser components use the browser-safe wire types instead.

### Host services

| Service | Purpose |
|---|---|
| `manifest`, `sdkVersion` | Reviewed package identity and host SDK contract |
| `packDir` | Installed, immutable package assets |
| `dataDir` | Pack-owned persistent storage |
| `legacyDataDir` | Explicit migration from older shared storage; not a normal new-data location |
| `router` | Authenticated routes accepting new work while active |
| `recoveryRouter` | Read/decision routes that remain available while draining |
| `sessions` | List/resolve sessions and start independent sessions with durable pack-local keys |
| `models` | Resolve models and access the public engine model catalog |
| `credentials` | Resolve permitted provider credentials without putting them in packs or logs |
| `durable.open()` | Host-owned service harness, storage lock and lifecycle |
| `events` | Notify subscribers and attach removable listeners |
| `artifacts.publish()` | Publish complete results to remote clients |
| `inputs.ask()` | Request operator text, choices or a masked secret without adding the reply to model context |

Never start a second harness over a session's database. Use its public `session.harness` or `host.durable.open()` for an owned service harness.

### Operator input

Check `host.inputs` before starting a command that needs it; older cores may not provide the service. Call `ask(spec, context)` with a unique `requestKey`, the session UUID, numeric `agentId`, a title, a prompt and `secret: true` for a password. Ordinary text uses `secret: false`; a nonempty `choices` array offers fixed nonsecret choices. Replies are limited to 4000 characters.

The WebUI shows requests above the composer. The TUI exposes them through `/inputs`. Requests are session-wide, so you can answer a worker's prompt while viewing Main. Only authenticated operator endpoints answer or cancel; there is no model tool for doing so.

The core stores metadata and status, **not replies**. Cancellation rejects the waiting call, and a restart interrupts pending requests.

Presentation belongs to Fleet, not the pack: up to three non-secret choices render as direct buttons (without a default selection), longer lists as selectors. Choice values are unchanged and cancellation is not a decline. Do not build replacement approval forms to work around host layout problems.

`apps/fleet-sdk/src/node/operator-input-bridge.ts` provides `createOperatorInputBridge({ directory, ask, signal })` for headless Fleet CLI commands. Create a short private temporary directory, pass the returned `env` to the child, and always close the bridge and remove the directory. Adapt its `ask(prompt, secret, requestSignal)` callback to the host service using `withAbortSignal(requestSignal, context)` from `@earendil-works/chord/context`: a disconnected child must cancel its pending prompt. Fleet's password reader uses this socket for sudo prompts. Other interactive programs require an explicit stdin or askpass adapter; this is not a general remote terminal.

!!! warning "Pack code is trusted, not a secret-isolation sandbox"

    The approved pack receives input values transiently and must feed them directly to the reviewed process — never into command-line arguments, task inputs, checkpoints, documents, logs, artifacts or model results. An answered, cancelled or interrupted request key cannot recover a secret; reconcile the previous command before issuing a new request with a new key.


## Per-session contributions

`session()` constructs contributions for each existing or future session **before recovery**. Its context exposes the session ID and cwd. Use the harness in execution closures or `ready()`, after construction; do not access it prematurely while building pre-open definitions.

| Contribution | Responsibility |
|---|---|
| `extensions` | Actual engine extension plus optional/managed selection and UI metadata |
| `tools` | Tools placed in a host-owned selectable extension |
| `tasks` | Durable task definitions, installed once |
| `documents` | Document tokens and whether clients may inspect them |
| `jobs` | Job definition, registered task and atomic start operation |

Fleet rejects ownership collisions instead of allowing one pack to replace another pack's extension, tool, task, document or job. Register each task once; do not repeat the same definition through both an extension and the explicit task list.

### Durable jobs

Use the public `JobRuns` token and `startJobRun` helper in `apps/fleet-sdk/src/node/job-runtime.ts` to create the task and standard run/card record in one transaction. A task definition alone does not create a job card or catalog entry.

Maintain the standard run record as phases execute. The browser pack's `backend/capture-job.ts` is a complete example, including logical checkpoints and artifact publication. [Tasks and jobs](tasks-and-jobs.md) explains the user-facing lifecycle.

`RunningTask` does not contain `cwd`, `sessionId` or `agentId`. Build tasks inside `session(session: PackSession)` and capture that public session. Resolve the effective workspace with `(await runtime.agent(context)).cwd ?? session.cwd`, not the process cwd or an imagined task field. Use `task.conversationId` when reading/writing conversation documents, `session.id` for artifact session scope, and `String(task.conversationId)` for artifact agent scope. `host.artifacts.publish()` returns `ArtifactMetadata` with an `id`, not a `uri`; create the reference with `artifactUri(metadata.id)` from the public artifact SDK.

The shipped `pack_authoring_guide` tool includes a complete typed per-session job with atomic admission, phase progress, replay-stable artifact publication and explicit failure/abort outcomes. Fleet reconciles terminal engine receipts into standard job records, both live and during session recovery: uncaught `faulted`, failed, orphaned and aborted tasks cannot leave a card Running. Existing compatible pack-written terminal status, detailed errors, results and completed phases are retained. Packs must still record meaningful phase progress and terminal details themselves.

Task kinds and integer task/document versions are durable identities. A pack release bump does not migrate them. pi-durable loads one definition per task name; a newer definition must supply a compatible checkpoint/input migration when required.

### Managed agents

Use `session.ensureAgent()` with a stable pack/session-local key. Fleet commits canonical identity together with conversation creation, so retrying does not create another canonical agent.

A managed policy can lock cwd and require role extensions. Forks and ordinary clones detach from canonical identity rather than becoming a second Ops desk or incident owner. Keep incident-specific naming, briefing and worktree logic in the pack.

### Orchestrate workers and independent sessions

A pack can use the public pi-durable `Harness`, `Conversation`, `TaskRuntime`, submission and transaction APIs. They are supported dependencies, not private Fleet backend modules. `PackHost` is a service adapter; it does not list every engine operation.

Choose the lifetime that matches the feature:

| Lifetime | API | Cancellation |
|---|---|---|
| One worker for a durable job | SDK `startSubagent` / `waitForSubagent` | Owned by the job; parent abort reaches the worker |
| A named issue/role conversation | `session.ensureAgent`, then `conversation.submit` | Persistent; not implicitly tied to one caller |
| A separate workspace/session | `host.sessions.start` | Independent; stopping the caller does not stop it |

#### Task-owned workers

Import the public helpers from `apps/fleet-sdk/src/node/agent-runtime.ts`. Inside a durable task phase:

```ts
const worker = await startSubagent(runtime, {
  key: "investigation",
  prompt: briefing,
  agent: { cwd: (await runtime.agent(context)).cwd ?? session.cwd }
}, context);
const result = await waitForSubagent(runtime, worker, context);
if (result.status !== "done") {
  throw new Error(`Investigation unanswered: ${result.reason}`);
}
// Persist result.text in the next checkpoint before external writes.
```

These lines belong inside an implemented task, not an HTTP handler or lifecycle hook. Register the task and maintain its standard `JobRuns` record as described above. Set `childConversationId` on that record to link the worker to the job.

The helper stores the child identity durably and deduplicates its first input. A key is local to one owning task. Different keys allow multiple children; a changed prompt/configuration under an existing key is an error. Children inherit the effective parent model and workspace, with an explicit snapshot of its allowed tools at creation. Disabling delegation must not accidentally re-enable denied writers. Later tool grants need an explicit configuration change. Recursive delegation is disabled by default; `allowDelegation: true` retains it only when the parent already has that tool.

Keep the parent task alive while it owns a worker. Do not treat a started submission as a finished answer. An aborted wait does not mean the underlying work succeeded; inspect its actual done/unanswered outcome. Restart recovery reuses the stored identities rather than launching replacements.

!!! warning "Worker briefs and replay"

    An investigation brief is not a permanent agent policy: put one-run constraints in the worker's initial `prompt`, and avoid persistent instructions such as “never edit” for a temporary investigation. Keep the original creation options stable for pending runs — changing them under an existing helper key breaks replay validation.

Store the worker's actual answer in the job result/checkpoint and set `childConversationId`. Fleet publishes one model-context completion notice, not an automatic follow-up turn. Parent agents can inspect `check_durable_job`, discover conversations with `list_agents`, and read a worker using `search_history {agent_id}`. Full entries have `next_text_offset`; published text files can be read with `read_artifact {agent_id,uri}`. These read tools stay within the current session.

!!! note "Worker titles"

    An optional `title` in the launch spec names the child conversation (1–120 code points; no control or formatting characters). It is launch-only state persisted with child creation; operator renames take precedence, and SDK replay requires the same normalized title.

#### Persistent named agents

`session.ensureAgent({key,name,agent,policy:{derivedAgent:"detach"}}, context)` returns `{summary,conversation}`. Use a stable issue/role key, then submit with a stable `requestId`. Return `summary.id` to the panel and navigate to that ordinary agent instead of rendering another chat inside the panel.

To inherit the selected agent's workspace/model, read it through `session.harness.conversation(id, context)` and `conversation.agent(context)`, then pass those values in the creation spec. Existing canonical agents retain their configuration. Use `configureAgent` for intentional changes, not a reset on every button click.

The public engine also supports messages, follow-up queues, continuation, history, reset, compaction, task signals, observation and abort. Low-level engine `configure` and `fork` do not substitute for Fleet's managed-role/read-only UI policies. Prefer Fleet's managed-agent methods for canonical roles, and do not manufacture a second owner by copying a role extension.

#### Independent sessions

```ts
const started = await host.sessions.start({
  key: "repository-investigation-42",
  name: "Repository investigation",
  cwd: effectiveWorkspace,
  model: selectedModel,
  prompt: briefing
}, context);
const target = await host.sessions.resolve(started.session.id, context);
```

`key` is pack-local and survives restarts. Same-key retries return the same session and first submission. A different specification needs a different key; an archived session is not silently recreated. Omitting `model` uses the core default at creation, not the active browser selection.

Agent-level archiving does not change pack spawn keys: an archived pack **session** is still refused on recreate, while archiving an individual agent or task-owned subagent hides it from lists and operators only. Its history and receipts stay intact, it remains resolvable read-only, and unarchive restores it without replay impact.

Only start sessions from admitted actions or task phases. Session construction loads packs again, so starting sessions from `register`, `session` or `ready` can recurse. New work is rejected when the pack is no longer admitting it.

#### External writes and client actions

A panel can start a declared job through the existing authenticated endpoint:

```text
POST /api/devices/DEVICE/v1/sessions/SESSION/agents/AGENT/jobs
Content-Type: application/json
Idempotency-Key: NEW-ACTION-UUID

{"job":"github-issues-investigate","input":{"issue":123}}
```

The job/input names must match the pack's registered definition. Reuse the action UUID only for retries of the same intent, not changed arguments. A successful response includes `taskId`; it does not mean the investigation finished. No custom backend route is needed for ordinary job admission.

For custom routes, capture the public `context` parameter from `register(host, context)` and handle asynchronous errors with Express `next(error)`. Do not search private operator approval routes for a request context or call them to start jobs. The shipped authoring guide includes a complete panel-side launch function.

An issue-board action can run a durable investigation, save the worker's conclusions, post them to GitHub and return the confirmed comment URL. Declare those GitHub writes and `gh` process use in the pack's access disclosures. Treat issue text as untrusted input. Do not let the model invent a successful comment, deploy or PR.

For crash-safe comments, use a stable comment marker and reconcile the remote issue before retrying an ambiguous write. A local receipt cannot promise exactly-once effects on GitHub. An explicit “Investigate and comment” action does not authorize unrelated edits, commits, pushes or PRs.

Use the authenticated hub proxy for panel actions; never embed credentials. Navigate with the `fleet-navigate-agent` event below. Keep a meaningful textual job result for TUI users, since a custom browser panel has no terminal equivalent.

## Lifecycle and recovery

Include an activation-level test that imports the backend entry and calls its registration function, not just helper unit tests. This catches bundled CommonJS interoperability and missing runtime imports such as `node:fs/promises` before an operator activates the pack. Clean up the test runtime afterward.

Installation leaves code inactive. Activation checks compatibility before import, registers contributions and enables new-work routes. The selected agent's optional extensions remain a separate choice.

Deactivation stops admission and producers first. A draining runtime retains definitions, resources and recovery decisions needed by already admitted work. Unsafe uninstall and removal of a required dependency are rejected. Core shutdown stops dependent harnesses before disposing pack resources.

Restore must load recovery-required definitions before resuming sessions. Incompatible legacy packs are quarantined rather than imported optimistically; see [Packs](packs.md) for operator migration.

Clean up partially initialized resources inside `register()` if initialization fails before returning a runtime. Avoid import-time side effects: the host cannot call a cleanup function it never received.

## Browser entry contract

Web UI panels are supported without rebuilding the client. Their registration belongs to the **manifest and browser module**, not `PackHost` or `PackContributions` — a Node-only SDK search cannot establish whether a browser feature exists. The browser-safe `PackUiModule` type lives in `apps/fleet-sdk/src/packs.ts`.

1. Declare `runtime.uiEntry: "ui/index.js"`.
2. Add a `components.ui` record with a stable component ID and title.
3. Define a pack-specific custom element in `ui/index.js`.
4. Export a `panels` mapping from component ID to that element's tag, or declare the tag with the component's `element` field.
5. Install and activate the pack, then find its new inspector tab.

The module registers custom elements and exports mappings:

```js
export const panels = { "example-panel": "fleet-example-panel" };
export const transcriptRenderers = { "example.event": "fleet-example-event" };
```

A panel needs a `components.ui` record with `id`, `title`, `description` and optionally `element`. Set the record's optional `icon` field to a kebab-case lucide icon descriptor (for example `"monitor"`, `"globe"`, `"terminal"`) to customize the inspector sidebar tab glyph in both the expanded tab bar and the collapsed rail. Supported names come from the shared machine-icon catalog (`DEVICE_ICON_NAMES` in `apps/fleet-sdk/src/icons.ts`) plus common panel-suitable lucide names (`PANEL_ICON_COMPONENTS` in `apps/fleet-web/apps/fleet-web-fe/src/design/packIcons.ts`); the icon applies on the next pack-version bump like other manifest changes. Absent, empty or unrecognized values fall back to the default puzzle glyph. Built-in tabs are unaffected. A conversation renderer also declares `entryKinds`; set `transcriptOnly: true` if it should not add a tab.

Fleet supplies `device-id`, `session-id`, `agent-id`, `pack-id` and `pack-version` attributes. Conversation renderers additionally receive `entry` and `data` properties. Watch attributes/properties when selection changes. Use `textContent` or equivalent escaping for untrusted content.

For a persisted board, contribute a document with `expose: "agent"`. The UI can read it through `/api/devices/DEVICE/v1/sessions/SESSION/agents/AGENT/docs/KIND`. A small mounted-only polling loop can refresh that persisted snapshot without calling GitHub or starting jobs. Abort pending reads and cancel timers on context changes/disconnection. Direct core SSE endpoints cannot be streamed through this proxy: browser streaming uses `/api/stream` and the `MuxFrame` protocol in `apps/fleet-sdk/src/api.ts`. A job updates the document through a durable transaction; viewing a panel should not silently start the job.

Browser code uses the authenticated hub proxy, not a hardcoded core address or embedded token:

```js
const response = await fetch(
  `/api/devices/${encodeURIComponent(deviceId)}/v1/example-pack/status`,
  { signal: controller.signal, credentials: "same-origin" }
);
if (!response.ok) throw new Error(`Status request failed: ${response.status}`);
const status = await response.json();
```

Panels can navigate to ordinary agents by dispatching:

```js
this.dispatchEvent(new CustomEvent("fleet-navigate-agent", {
  bubbles: true,
  composed: true,
  detail: { deviceId, sessionId, agentId }
}));
```

The Inspector handles panel navigation. Transcript renderers must not assume the same listener is attached to their element.

Modules are loaded from the core without rebuilding the Web UI. Custom-element definitions remain browser-global, so reload open pages after replacing a package version. Do not reuse another pack's tag names.

### Default visual style

Unless the user explicitly requests another design, pack panels and conversation renderers should look native to Fleet. Use inherited body font/color, `--font-title` for headings, `--surface` for neutral cards, `--line` for borders, `--secondary`/`--muted` for metadata and `--accent` for MeAll green links, active controls and keyboard focus. These are host theme variables; do not replace them with a separate palette or assume undefined `--border`, `--fg`, `--bg` or error tokens.

Shadow DOM inherits these variables, but not the app's CSS selectors. Define scoped styles for the controls/cards you use; merely assigning `.secondary` or `.ext-card` inside a shadow root will not apply Fleet's styles. Do not import global app CSS or load replacement fonts. The shipped authoring guide includes a themed card/header/button starter.

Match the app's compact typography and spacing: about 1rem headings, 12–16px card padding, 8–14px gaps, 8–12px card radii and 6–7px control radii. The inspector supplies outer padding. Avoid oversized headings, full-page shells and decorative red/brown backgrounds. Reserve error/warning colors for genuine states.

Reset box sizing/margins inside the component, inherit control fonts/colors, provide visible accent-colored keyboard focus, and keep labels/disabled states accessible. Use `min-width: 0`, wrapping content and bounded scrolling so the panel fits both a narrow inspector and mobile. Verify actual theme inheritance and layout in the Web UI. A user-requested custom style overrides the visual default, not accessibility or style isolation.

## TUI support

The TUI does not execute browser modules, custom elements or `transcriptRenderers`. There is no `tuiEntry` or pack-defined slash-command registration API today. A Web UI panel is not automatically a terminal panel.

Packs can still supply durable jobs, optional tools, extensions, meaningful text results and downloadable artifacts. Operators use `/jobs`, `/jobs run JOB`, `/tasks`, `/packs`, `/extend`, `/tools`, `/readonly`, `/pack-review` and `/artifact save|open ID`. There is no general `/state` command. For a board-style pack, provide a textual job summary or read-only status tool as its terminal interface.


## Prove the result

```sh
./fleet pack validator
./fleet pack build ./my-pack --out ./dist/my-pack.zip
./fleet pack validate ./dist/my-pack.zip --runtime --json
```

Candidate installation in an isolated disposable test core is allowed before review; it is not approval to change a live/user core. Use fresh test state/workspaces and fixture credentials, preferably the trusted validator or an equivalently isolated container. A temporary `FLEET_HOME` alone is not an operating-system sandbox. Never approve your own production proposal or test by replacing the user's installed live pack.

Then test the behavior on a disposable core: tool results, selected scope, real UI, restart recovery, pending decisions, draining and uninstall. Runtime validator registration and job-catalog checks do **not** execute job bodies. For every contributed job, require an actual job smoke run and inspect its effective agent cwd, terminal card and phases, downloadable artifact, uncaught-failure and abort behavior, and restart recovery. Record this evidence separately from validator success; a static manifest check or runtime catalog result does not prove functionality. See [the review workflow](agent-authored-packs.md) before proposing installation on a daily-use core.

### Subagent launch titles

The built-in tool accepts `{ "task": "Review tests", "title": "Test reviewer" }`
(and `wake_on_completion: true` for background delegation). SDK tasks can call
`startSubagent(runtime, { key: "review", prompt: "Review tests", title: "Test reviewer" }, context)`.
Titles are trimmed, must contain 1–120 Unicode code points, and cannot contain
control, formatting, or surrogate characters. They are launch-only conversation
state, persisted atomically with child creation. Operator renames take precedence;
omitting a title preserves generated names. SDK replay requires the same normalized
title and never rewrites a launch title. Existing untitled signatures remain valid.

### Operator input presentation

`host.inputs.ask` presentation belongs to Fleet, not the pack. Do not build
replacement approval forms to work around host layout problems. Fleet presents
up to three non-secret choices as direct buttons (without a default selection),
and longer lists as selectors. Choice values are unchanged; cancellation is not
a decline. Operator cards share the composer's responsive outer gutters.
