# Terminal UI

Use Fleet TUI to work with one device and one selected agent at a time. Agents run on the core, not in your terminal. `/quit` closes the client without stopping them.

## Launch and device selection

With the release binary (or use `./fleet` from a checkout):

```sh
fleet tui                              # saved-device picker
fleet tui workstation                  # session picker on this device
fleet tui workstation:triage           # session name or ID
fleet tui workstation:triage:alt-path  # agent name or ID
fleet tui workstation --new review
```

The reference format is `<device>[:<session>[:<agent>]]`. Session and agent names must resolve uniquely. You can also use `--session` and `--agent`.

With no positional device, Fleet uses `FLEET_DEVICE`; with neither, it opens the saved-device picker. Startup first probes a saved device, so a missing token or failed probe can stop startup before the picker appears. Add/register devices with the [network CLI](cli-reference.md).

The session picker can select or create a session. The agent picker includes roots, forks, and subagents. Type to filter pickers.

### Connect without a saved device

```sh
fleet tui \
  --url https://my-vm.exe.xyz --token "$FLEET_TOKEN" --save my-vm
```

`FLEET_URL` and `FLEET_TOKEN` are the environment equivalents. A URL selects direct-connection mode even when a saved-device argument is present; unset `FLEET_URL` when returning to registry-based selection.

`--save` stores the direct device/token in the shared local registry after a successful probe. The TUI connects directly to the core, unlike Fleet Web's hub proxy. See [Configuration](configuration.md) for credential storage.

### Start a new session

```sh
fleet tui workstation --new review --cwd /work/project --model provider/model-id
```

Choose a model ID offered by that core. Without `--cwd`, Fleet uses the first configured start directory; if none exists, supply one. The working directory is on the **device**, not your local terminal machine.

| Option | Effect |
|---|---|
| `-s, --session <ref>` | Session ID/name instead of picker |
| `-a, --agent <ref>` | Agent ID, `main`, or name; default is the session root |
| `--new <name>` | Create a session and attach |
| `--cwd <dir>` | Directory for `--new`; absolute or relative to first start directory |
| `--model <id>` | Model for `--new`; otherwise device default |
| `--url <url> --token <token>` | Direct connection |
| `--save <id>` | Save the direct URL/token in the registry |
| `-h, --help` | Invocation help |

## Keys and editing

| Key | Action |
|---|---|
| Enter | Send; while busy, steer after the current tool round |
| Alt+Enter | Queue a follow-up |
| Esc | Interrupt foreground work; in pickers/panels, close them |
| Shift+Tab | Cycle thinking level |
| Ctrl+L | Model picker |
| Ctrl+O | Expand/collapse tool output and thinking |
| Ctrl+C | Close picker/panel; otherwise clear input; exit if input is empty |
| Ctrl+D | Exit when input is empty and no panel is open |

Interrupting foreground work leaves background jobs running. The transcript shows live activity and tool output; `/tasks` lists current session work.

Offline message sends retry automatically up to three attempts, reusing one request ID. A final failure restores the input when the editor is empty. Manually sending it again creates a new request ID, so check the transcript before resubmitting a message whose delivery is uncertain. See [message semantics](api-reference.md#conventions).

## Slash commands

Commands are case-sensitive. Unknown slash-prefixed text goes to the agent as ordinary input.

### Navigate and configure

| Command | Action |
|---|---|
| `/sessions` | Switch/create session |
| `/agents` | Pick root, fork, or subagent |
| `/devices` | Switch device |
| `/model` | Choose current agent model |
| `/new [name]` | Create another agent in this session |
| `/fork [entryId] [name]` | Fork at numeric entry ID; defaults to latest assistant reply |
| `/thinking <level>` | Set `off`, `minimal`, `low`, `medium`, `high`, or `xhigh` |
| `/name <name>` | Rename current agent |
| `/archive [agent]` | Archive an agent (ref or picker): stops its work, hides it and any owned subagents, deletes nothing |
| `/unarchive [agent]` | Unarchive from the archived list; history and receipts return unchanged |
| `/readonly [on|off|toggle]` | Inspect/change read-only mode |
| `/max-turns [number\|off]` | Inspect/set the tool-round limit for each run, or clear it |

### Manage context and inspect work

| Command | Action |
|---|---|
| `/compact [instructions]` | Summarize older context |
| `/reset [note]` | Fresh context with optional handoff; stored history remains |
| `/continue` | Resume unanswered work without adding a user message |
| `/tools` | Show offered/filtered tools, write access, and replay characteristics |
| `/tasks` | Show live foreground/background session tasks |
| `/help` | Keys and command list |
| `/quit` | Exit without stopping the agent |

### Packs, extensions, and jobs

| Command | Action |
|---|---|
| `/packs [enable|disable <pack-id>]` | List packs with grouped members or change group activation |
| `/extend [enable|disable <extension-name>]` | List extensions under their owning packs or toggle one member |
| `/jobs [run <id> [name=value ...]]` | List the device's job catalog or start a job |
| `/proactive [enable|disable|status]` | Inspect/control the active Proactive pack's watcher |

`/packs` activates installed core packs device-wide and optional agent packs only for the selected agent. The TUI does not install ZIPs. Both `/packs` and `/extend` show grouped membership. An agent pack switch changes every member; an individual switch changes only that extension. All enabled is active, some enabled is partial, and none enabled is inactive. A pack that failed to activate or recover is listed as inactive due to error with its recorded reason. Core capabilities have no optional switches. See [Extensions](extensions.md) and [pack trust](packs.md#security-trust-and-limitations).

Core jobs need no pack activation. Inspect the catalog before choosing a job:

```text
/jobs
/jobs run workspace-snapshot
/tasks
```

Job inputs use whitespace-separated `name=value` assignments. Integer inputs must be integers; unknown input names are rejected. Defaults come from the catalog. A definition without `packId` is core; one with `packId` follows its optional owning pack's activation requirements.

Jobs persist on the core after the TUI exits. `/jobs` uses the core's advertised job catalog, not every job record in every pack manifest. Proactive's `ops.deploy` is an internal incident workflow, not a `/jobs run` catalog entry.

`/proactive` requires `fleet-watcher` to be installed **and active**; enabling its watcher is separate from core pack activation. See the [Fleet Watcher example](watcher-example.md).

### Operator input

Use `/inputs` to list pending requests for the current session, then choose a request to reply or cancel. Secret replies use a masked terminal prompt and are submitted directly to the core; they are not placed in the chat editor or its history. Supported Fleet CLI integrations and explicitly instrumented adapters can request regular, secret, or choice input; this does not make arbitrary terminal applications prompt-aware.

Approved pack JavaScript receives the reply transiently and may use it to send input to its command. The agent model does not receive the reply through a tool or transcript. Treat activated pack code as trusted; see [pack trust boundaries](packs.md#security-trust-and-limitations).

### Files and operator reviews

| Command | Action |
|---|---|
| `/artifact save <ID\|fleet-artifact:ID>` | Download authenticated bytes, verify size/hash and report a private local filename |
| `/artifact open <ID\|fleet-artifact:ID>` | Download privately, then open the local file with the operating system |
| `/pack-review list` | List the core's review requests |
| `/pack-review info ID` | Inspect full hash, target, access and validation in a scrollable view |
| `/pack-review approve ID SHA256 [note]` | Approve only that exact archive hash |
| `/pack-review decline ID [note]` | Decline without installing |

Saved files are private temporary files that remain after TUI exit so viewers do not race cleanup. The TUI reports the actual path; copy it for long-term storage or remove the reported temporary directory when finished.

Kitty-capable terminals can display bounded raster previews. pi-tui's alternate-screen renderer intentionally does not support iTerm2 image graphics here; unsupported terminals retain file metadata and save/open actions. See [Files and media](artifacts.md) for supported types and [Agent-authored packs](agent-authored-packs.md) for review semantics.


## What the TUI displays and controls

The TUI follows normalized agent transcripts and session/agent streams, displays supported images, downloads remote artifacts and handles operator pack reviews. It does not execute pack Web Components, host a backend, provision devices or move provider credentials. Use [Fleet Web](web-ui.md) for custom runtime panels and **Network → Manage devices** for attaching cores. Administration uses `fleet device` in binary mode or `./fleet device` from a checkout.

## Development

Source is in `apps/fleet-tui/src/`: `main.ts` handles startup, `app.ts` layout/streams/keys, `commands.ts` slash commands, `pickers.ts` selectors, `render.ts` transcript presentation, and `theme.ts` styling. `bin/fleet-tui.mjs` launches TypeScript through `tsx`.

From the checkout root:

```sh
npm --prefix apps/fleet-tui ci
npm --prefix apps/fleet-tui run check
npm --prefix apps/fleet-tui test
(cd apps/fleet-tui && ./tests/smoke.sh faux)
```

The faux smoke script uses `tmux`, boots a disposable faux-provider backend, and builds/installs the Proactive pack locally. It also needs backend dependencies, `zip`, `git`, and the other [development prerequisites](development.md). Passing a saved device instead of `faux` exercises that device and can create work there; do not use it as an offline check.
