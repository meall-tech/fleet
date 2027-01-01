---
title: Start here
hide:
  - toc
---

<div class="fleet-hero" markdown>
<p class="fleet-eyebrow">MeAll Fleet · Documentation</p>

# Your agents. Wherever work happens.

Run agents on your own computer, a remote machine, or a Docker desktop. Connect from one Web UI or terminal. Their work stays on the core, even after you close the client.

<div class="fleet-actions" markdown>
[Install Fleet](install-and-upgrade.md){ .md-button .md-button--primary }
[Connect a device](devices-and-network.md){ .md-button }
</div>
</div>

<div class="fleet-quickstart" markdown>

## Start on one computer

Install the release binary on Linux or macOS (x64 or arm64), without a checkout or Node.js:

```sh
curl -fsSL https://github.com/meall-tech/fleet/releases/latest/download/get-fleet.sh | sh
fleet tui
```

The installer sets up a core and Web UI as user services (systemd on Linux, launchd on macOS), without sudo. Open **http://127.0.0.1:14781/**, then attach the core through **Network → Manage devices** using its URL and token from your private `$FLEET_HOME/backend.env`. Installation does not automatically register a device or authenticate a real model provider. See [first-run details and current limits](install-and-upgrade.md).

Only want clients? See [component-only installation](install-and-upgrade.md). You don't need a local core to use remote ones.

</div>

## What would you like to do?

<div class="fleet-grid" markdown>
<div class="fleet-card" markdown>

### Connect your machines

Add a core over SSH, start a Docker sandbox, or connect to an existing URL. Web UI and TUI share the same device list.

[Set up devices →](devices-and-network.md)
</div>
<div class="fleet-card" markdown>

### Work with an agent

Create a session, choose a model, and send a task. Switch conversations or leave the client without stopping the work.

[Use sessions and agents →](agents-and-sessions.md)
</div>
<div class="fleet-card" markdown>

### Run durable jobs

Use checkpointed workflows for repeatable work. See the current phase, inspect results, and approve a waiting job.

[Understand tasks and jobs →](tasks-and-jobs.md)
</div>
<div class="fleet-card" markdown>

### Extend a core

Install a reviewed pack to add backend behavior and Web UI panels. Build your own without rebuilding Fleet's Web UI.

[Build a pack →](pack-development.md)
</div>
</div>

## Where does it run?

- **Core:** runs agents and tools; stores conversations and provider credentials. Install one wherever the work belongs.
- **Web UI:** runs a hub on your computer. Its browser client can show several cores.
- **TUI:** connects to a core from your terminal. No hub required.

[See the architecture](architecture.md) for process boundaries and data locations.

!!! note "Current platform support"
    The all-in-one installer supports Linux (systemd) and macOS (launchd, without sudo). Managed SSH cores support Linux/systemd and macOS/launchd. Native Windows installers are not available yet.

## Keep the useful references close

[CLI commands](cli-reference.md) · [API routes](api-reference.md) · [Configuration](configuration.md) · [Troubleshooting](troubleshooting.md)

## Run these docs locally (checkout only)

```sh
./fleet docs
```

Open **http://127.0.0.1:8000/**. First use installs Zensical in `.venv-docs`; Python 3 with venv support is required. Press Ctrl+C to stop.

To check the build, internal links, navigation, and shell example syntax:

```sh
./fleet docs --check
```

That check does not run provisioning commands or contact your devices. See [Contributing](development.md) for runtime tests and the development workflow.
