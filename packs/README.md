# Pack examples

Packs are versioned ZIPs containing their backend implementation, runtime Web UI and assets. A core installs the archive inactive. Review it before activation; Fleet Web loads its panels without a rebuild.

## Core pack bundle

Fleet ships a default bundle of five core capability packs, defined in [`packs/bundle.json`](packs/bundle.json): `fleet-agent-safety` ([source](agent-safety)), `fleet-project-github-issues` ([source](github-issues)), `fleet-kanban` ([source](kanban)), `fleet-browser` ([source](browser)) and `fleet-watcher` ([source](watcher)) — all real archive packs built from source.

Provisioning builds every bundle archive and installs them **inactive**:

```sh
./fleet setup packs                       # pack dependencies + all bundle archives into dist/
./fleet core pack bundle-install TARGET   # install every missing bundle pack, inactive
```

A fresh install (`fleet install all`) and device provisioning do this automatically; the bundle is never auto-activated and never replaces archives an operator already installed. Missing archives are skipped with a warning at boot; invalid bytes fail precisely. Build only the bundle with `npm --prefix apps/fleet-backend run pack:bundle`.

State, durable jobs, history search, file publication and the authoring workflow are core capabilities. They do not require a pack. The `fleet-agent-safety` pack groups independent prompt-guidance and Jev-review extensions.

## Agent safety

Source: [`packs/agent-safety`](agent-safety). It groups two independent, optional per-agent extensions: `system-prompts` (checked prompt guidance rendered from pack assets) and `jev-damage-control` (a pre-bash Jev review gate for irreversible or destructive commands, with a durable offline fallback). It ships with the core bundle, installed inactive like the other bundled packs.

```sh
npm ci --prefix packs/agent-safety --ignore-scripts
npm --prefix apps/fleet-backend run pack:agent-safety
```

## Fleet Watcher

Source: [`packs/watcher`](packs/watcher). It uses the public Pack SDK, not private Fleet Store imports.

A configurable Jev log watcher with durable incident agents. Point `streamCommand` at any line stream (`kubectl logs -f ...`, `tail -f app.log`); with no external stream it reviews its built-in mock stream. Jev questions, thresholds, playbook and incident-agent tool allowlist are agent-editable settings; a changed stream command is stored as a pending edit until a human approves it. When no external stream is configured it also serves as the self-contained showcase with the mock repository.

- `fleet-pack.json`: compatibility, declared access and contributions.
- `backend/`: configurable watcher, settings, managed agents, incident state, durable rollout and migration.
- `ui/index.js`: dashboard and conversation approval/review cards.
- `assets/mock-repo-template`: self-contained demo repository used by the simulated rollout.

```sh
npm ci --prefix packs/watcher --ignore-scripts
npm --prefix apps/fleet-backend run pack:watcher
./fleet core pack install TARGET dist/fleet-watcher.zip
./fleet core pack activate TARGET fleet-watcher
```

The demo analyzes mock logs and simulates rollout; it does not deploy a real service. See [the walkthrough](../docs/watcher-example.md).

## Browser

Source: [`packs/browser`](packs/browser). It provides real Chromium navigation, inspection, pointer/text input, screenshots, PDFs, downloads and a durable capture job.

```sh
npm ci --prefix packs/browser --ignore-scripts
npm --prefix apps/fleet-backend run pack:browser
./fleet core pack install TARGET dist/fleet-browser.zip
./fleet core pack activate TARGET fleet-browser
```

Enable its optional Browser extension for the intended agent. The default is a private managed profile on that core. Explicit companion pairing supports an authorized profile on another machine. See [Browser pack](../docs/browser-pack.md).

## Build your own

Use `./fleet pack build DIRECTORY --out ARCHIVE.zip`, then `./fleet pack validate ARCHIVE.zip --runtime`. The optional runtime validator needs the operator-built trusted image (`./fleet pack validator`). An unavailable runtime is reported as `not-run`, not a pass.

The agent-facing workflow stages immutable bytes and asks for operator approval bound to the complete archive hash. It can activate the core pack and select exactly the requested extensions for the original agent.

Read [Pack SDK development](../docs/pack-development.md), [Agent-authored packs](../docs/agent-authored-packs.md) and [the trust boundary](../docs/security.md#review-executable-packs). Backend code runs with core privileges; browser code runs in Fleet's trusted origin. Access declarations describe intent, not an OS sandbox.
