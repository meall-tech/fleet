# Pack examples

Packs are versioned ZIPs containing their backend implementation, runtime Web UI and assets. A core installs the archive inactive. Review it before activation; Fleet Web loads its panels without a rebuild.

<<<<<<< HEAD
## Core pack bundle

Fleet ships a default bundle of five core capability packs, defined in [`packs/bundle.json`](packs/bundle.json): `fleet-agent-safety` ([source](agent-safety)), `fleet-project-github-issues` ([source](github-issues)), `fleet-kanban` ([source](kanban)), `fleet-browser` ([source](browser)) and `fleet-proactive-ops` ([source](proactive-ops)) — all real archive packs built from source.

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

## Proactive Ops

Source: [`packs/proactive-ops`](packs/proactive-ops). It uses the public Pack SDK, not private Fleet Store imports.

This is an optional advanced example, not installed by `fleet install` or device provisioning. Build and install it explicitly. Core upgrades do not replace independently installed pack archives; rebuild and upgrade this pack separately when moving to a new Pi Durable version. The current example targets Pi Durable 1.6.

- `fleet-pack.json`: compatibility, declared access and contributions.
- `backend/`: watcher, managed agents, incident state, durable rollout and migration.
- `ui/index.js`: dashboard and conversation approval/review cards.
- `assets/mock-repo-template`: self-contained demo repository.

```sh
npm ci --prefix packs/proactive-ops --ignore-scripts
npm --prefix apps/fleet-backend run pack:proactive
./fleet core pack install TARGET dist/fleet-proactive-ops.zip
./fleet core pack activate TARGET fleet-proactive-ops
```

The demo analyzes mock logs and simulates rollout; it does not deploy a real service. See [the walkthrough](../docs/proactive-ops-example.md).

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
