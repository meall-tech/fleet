# Agent-authored packs

!!! note "Release binary vs checkout tools"
    The release binary supports `fleet pack build`, `fleet pack validate`, `fleet pack validator`, pack review/management, and `fleet browser bridge`. Examples using `./fleet` or `npm` retain the source-checkout workflow. Docker runtime validation needs Docker Engine; compiling a pack that imports third-party packages requires those dependencies in the pack workspace. See [CLI scope](cli-reference.md).

An agent can build a reusable capability without changing Fleet's source. It writes the pack in its workspace, builds an archive, validates it, and asks an operator to review the exact bytes.

The agent cannot approve its own request through an agent tool. Installation and activation happen only after an operator decision. This is a product workflow, not a sandbox around an agent that already has shell access as the core's user.

## Choose the smallest useful change

Use existing tools for a one-off task. Add a reusable tool or instruction set as an extension. Distribute related extensions, durable jobs, triggers and UI together in a pack.

A pack does not need a custom panel. A tool-only pack can add its instructions and normal conversation results without changing the Web UI. A browser module is appropriate when the capability needs a dashboard or a custom conversation component.

## Ask the agent to build one

For example:

> Build a pack for reviewing this project's release readiness. Use Fleet's public SDK, validate it on a disposable core, then request approval to install it here for this agent. Do not modify Fleet or activate code yourself.

The agent should first call `pack_authoring_guide`. That guide ships with the core and includes its SDK contract, examples, build commands and review requirements. It does not depend on an online documentation site or a developer checkout on your client computer.

Permanent core tools support the workflow:

| Tool | Purpose |
|---|---|
| `pack_authoring_guide` | Read the shipped authoring instructions |
| `validate_pack` | Inspect a workspace archive and optionally run isolated runtime checks |
| `request_pack_install` | Stage immutable bytes and post a review request in this conversation |
| `pack_status` | Read the authoritative state of this agent's requests |

There is no agent approval tool. An agent's message saying "approved" does not change the request.

## Build and validate

From a source checkout:

```sh
./fleet pack build ./my-pack --out ./dist/my-pack.zip
./fleet pack validate ./dist/my-pack.zip --json
```

Static validation inspects archive contents, declared compatibility and access. It does not import candidate backend code into the running core.

For isolated runtime validation, build the trusted validator image once on the machine that will perform the checks:

```sh
./fleet pack validator
./fleet pack validate ./dist/my-pack.zip --runtime --json
```

Runtime validation uses a disposable Docker core without the operator's home, credentials, Docker socket or external networking. Its trusted reporter is separate from the non-root, zero-capability candidate process and has signal-activated debugging disabled. A read-only root, bounded writable tmpfs, CPU, memory, PIDs and deadlines constrain the run. The reporter retains only the capabilities needed to switch child identity, read the mounted archive and terminate its child. Candidate output cannot authorize a passing report.

If Docker or the trusted image is unavailable, runtime validation reports **not-run**, with a reason. That is not a passing runtime test. Read this distinction before approving. Even a passed test does not prove that a pack is harmless or that every business behavior is correct.

Inside a core, an agent can use `validate_pack` directly rather than assuming `./fleet` exists in its workspace. The shipped guide includes the core's builder location.

## Review the request in the conversation

`request_pack_install` accepts the ZIP path, whether to activate after installation, and the exact optional extension IDs to select for this agent. Its persistent review card shows:

- Pack name and version.
- Complete archive SHA-256 and byte count.
- Target session and agent.
- Requested activation and extension selection.
- Declared access and validation results.

Review the actual code and assets, not just their description. Ask the agent to publish the candidate ZIP as a conversation artifact, then compare its SHA-256 with the proposal before inspecting it. A normal workspace path is not a remote download. Declarations explain intended access; trusted backend code is not confined to a manifest permission list.

Approval is bound to the staged archive hash. Editing the workspace ZIP after staging does not change the request. Changing staged bytes is rejected. A different revision needs a new request and a new approval.

A decline leaves the pack uninstalled by this workflow. A failed application reports its error instead of claiming activation succeeded. Pending requests and application state survive core restart.

## Use the CLI or TUI instead

All clients operate on the same core-owned requests:

```sh
./fleet core pack requests TARGET
./fleet core pack review TARGET REQUEST_ID
./fleet core pack approve TARGET REQUEST_ID --sha256 HASH
./fleet core pack decline TARGET REQUEST_ID --note "Needs changes"
```

Replace `HASH` with the full SHA-256 printed by `review`; a short prefix is not sufficient. Add `--json` for structured output.

In the TUI:

```text
/pack-review list
/pack-review info REQUEST_ID
/pack-review approve REQUEST_ID SHA256
/pack-review decline REQUEST_ID Needs changes
```

The target recorded in the request remains authoritative, including when the review is viewed from inherited fork history. Approving from another conversation does not silently retarget installation to that conversation.

## What changes after approval

Installation makes the pack available on the core. Activation starts its device-wide backend/UI integration. The approved optional extension selection applies only to the recorded agent, preserving its core capabilities and unrelated extensions.

The next agent request sees selected tools together with their instructions. Fleet does not change the tool set halfway through a running request or automatically enable the pack for every other agent. Send the next message when the review reports **applied**.

The Web UI discovers declared panels and conversation renderers from the core. Installing a pack does not require rebuilding the Web UI.

## Updating or stopping a pack

A package version is not a task migration. Follow [the pack lifecycle](packs.md) and keep persisted task/document versions compatible.

Deactivation stops new work separately from preserving definitions and resources required by existing durable work. A draining pack is not equivalent to a fully unloaded pack. Unsafe uninstall and required-dependency removal are refused.

See [Pack development](pack-development.md) for the public SDK, [Browser capability](browser-pack.md) for a complete tool-based example, and [Files and media](artifacts.md) for publishing results back to remote clients.

Failure is isolated per pack: a backend entry that throws during activation or recovery marks that pack inactive due to error (visible in the pack list) and leaves the other packs and sessions unaffected. Before proposing a bundled pack, include an activation-level test that imports the backend entry so a bad import cannot reach an operator's core.
