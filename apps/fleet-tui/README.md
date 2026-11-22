# Fleet TUI

A terminal client for one Durable Agent Network device. Fleet TUI connects to the Fleet backend over the compatible [v1 API](../fleet-backend/API.md) using the device's bearer token, and renders transcripts with the shared SDK (`AgentModel` and `toTranscript` from [`fleet-sdk`](../fleet-sdk)). Closing it never stops the agent.

```bash
./fleet tui mac-mini                         # select or create a session
./fleet tui mac-mini:triage                  # session by name or id; root agent
./fleet tui mac-mini:triage:alt-path         # select a specific agent
./fleet tui vm-1 --new review                # create a session on the device
cd apps/fleet-tui && npm start -- --url https://my-vm.exe.xyz --token "$FLEET_TOKEN" --save my-vm
```

Device ids and tokens are managed by the shared network registry. Use `npm --prefix apps/fleet-sdk run net -- register <id> --token <token>` to register a device. `--url/--token` connects directly, and `--save <id>` stores the device.

`-s/--session` and `-a/--agent` select a session and agent. `--new <name>` creates a session, with `--cwd <dir>` on the device and `--model <id>`. `FLEET_URL` and `FLEET_TOKEN` configure a direct connection; `FLEET_DEVICE` selects the default device. `--help` lists every option.

## Keys

| Key | Action |
|---|---|
| Enter | send; while the agent works it steers after the current tool round |
| Alt+Enter | queue a follow-up |
| Esc | interrupt foreground work (background jobs continue) |
| Shift+Tab | cycle thinking level |
| Ctrl+L | model picker |
| Ctrl+Shift+F | search the transcript; Enter/Shift+Enter move between matches |
| Ctrl+O | expand tool output and thinking |
| Ctrl+C | close a picker or panel, else clear input; on empty input, exit |
| Ctrl+D | exit (on empty input) |

Commands: `/sessions`, `/agents`, `/model`, `/devices`, `/new [name]`, `/fork [entryId] [name]`, `/thinking <level>`, `/compact [instructions]`, `/reset [note]`, `/name <name>`, `/packs [enable|disable <pack-id>]`, `/extend [enable|disable <extension-name>]`, `/proactive [enable|disable|status]`, `/tools`, `/readonly [on|off|toggle]`, `/jobs [run <id> [name=value ...]]`, `/tasks`, `/help`, `/quit`. `/packs` toggles installed packs as a bundle; `/extend` changes only individual extensions and can leave an agent pack partial. `/proactive` controls the Proactive Ops watcher, not pack installation or activation. Durable jobs require their pack to be active. Other slash-prefixed text goes to the agent.

A failed send retries with the same `requestId`, so the device admits it once. Failed sends keep the editor text.

## Layout

```
src/main.ts      args and device resolution
src/app.ts       terminal layout, streams, keys and submission
src/render.ts    transcript items and cached components
src/pickers.ts   sessions, agents, models and devices
src/commands.ts  slash commands
src/theme.ts     colors and pi-tui themes
bin/fleet-tui.mjs runs src/main.ts through tsx
```

Run `npm run check && npm test` for the TUI checks. `tests/smoke.sh faux` exercises a local faux-provider Fleet backend; `tests/smoke.sh <device>` exercises a configured device.
