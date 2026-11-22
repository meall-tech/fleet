# Security model and operations

A core runs tools with its host account's privileges. Anyone holding its bearer token can control its protected API. Keep the core, client registry, and executable packs inside a trusted boundary.

## Trust boundaries and data ownership

| Location | Sensitive state |
|---|---|
| Core | `backend.env`, provider credentials, sessions, workspace, tool execution, packs |
| Client | `network.sqlite` with core tokens, network YAML, transfer bundles/backups |
| Web hub | Access to every registered core token; token-injecting API proxy |
| Docker host | Core/workspace/desktop volumes, root home, initialization hooks, logs |

The hub has **no login of its own**. Its API guard checks Host headers, compares an optional Origin header's host, and requires JSON for POST/PUT/PATCH. These reduce browser-origin attacks; they do not authenticate another person who can reach the hub.

Browser-facing device records omit core tokens. That does not make access to the hub harmless: its proxy can make authenticated calls to cores.

Provider credentials are stored in the core's `auth/credentials.sqlite`, not the client registry. Owner-only permissions protect local files; Fleet does not encrypt that database at rest.

## Protect and rotate core tokens

The backend requires a token of at least 32 characters. Clients send `Authorization: Bearer TOKEN`; the core also accepts `X-Fleet-Token` when Authorization is absent. Protected `/v1` routes return 401 for missing/invalid tokens; `/healthz` is intentionally public.

For a configured managed local/SSH/exe.dev core:

```sh
FLEET_INVOKE_DIR="$PWD" npm --prefix apps/fleet-sdk run net -- rotate worker
```

Rotation writes a random replacement token and re-registers it locally. Managed services restart to apply it; a service-less local backend must be restarted manually. Docker and URL drivers do not implement rotation. For externally managed cores, rotate on the host using its environment/token tooling and update each client.

Copies of the old token become stale after the core reloads. Update other clients and replace stored bundles as needed. Ordinary update preserves tokens.

Use hidden prompts or `--token-file` for URL-device registration. Do not put real secrets in command arguments, terminal history, support logs, or source control. The manual `npm run token` command **prints its token**, including when reusing an existing one.

## Credentials and transfer

Network export encrypts:

- Device definitions, including the **raw YAML**, comments, and literal `env` values.
- Registry device records and core bearer tokens.

It does not collect the core credential database, sessions, or workspace. However, a provider API key written literally into YAML is included with that YAML. Keep secrets out of it where possible.

Export prompts twice for a passphrase; `--passphrase-file` bypasses prompting. The passphrase must be **12–1024 UTF-8 bytes**. One trailing LF/CRLF is removed from a passphrase file; other whitespace is significant.

The bundle uses AES-256-GCM with a random 16-byte salt and 12-byte nonce. scrypt derives a 32-byte key (`N=16384`, `r=8`, `p=1`, maximum memory 64 MiB). Limits are 10 MiB plaintext and 14 MiB encoded envelope. Export writes the bundle mode 0600.

Use a long unique passphrase and send it separately from the bundle. Encryption does not prevent deletion/replay or protect an unlocked recipient machine. The passphrase file itself is plaintext. Importing definitions does not provision cores, but later management commands can act on imported local/Docker targets on the receiving machine.

## Network exposure

- **Hub:** the launcher defaults to `127.0.0.1:14781`. Do not expose it publicly without separate access control. Host/Origin checks are not a user-authentication system.
- **Core:** local defaults to loopback; SSH/exe.dev generally bind `0.0.0.0`. Fleet does not automatically configure a firewall or TLS terminator for an arbitrary host.
- **Docker:** API and desktop publications default to loopback. `--bind 0.0.0.0` exposes both on other interfaces. The desktop provides terminal/browser control, not just a status view.
- **exe.dev:** provisioning explicitly makes the API share public. Its bearer token is the API gate.
- **URL:** plain HTTP and HTTPS are both accepted. Use HTTPS or a trusted private transport across untrusted networks.

Prefer private networking and restrict ports/accounts to the operators who need them. SSH automation uses batch mode and `StrictHostKeyChecking=accept-new`; verify new hosts through your normal trusted process.

Tuxee can print an initial generated root password in container logs. Restrict log access and change that password after login. `ROOT_PASSWORD`/`ROOT_PASSWORD_FILE` are image initialization features; Fleet's add command does not pass them through automatically.

The root `.dockerignore` limits sandbox builds to the required application and vendored Tuxee sources. It excludes host dependencies, environment files, SQLite state, and generated outputs. Keep it aligned with the Dockerfile when adding build inputs; Git's ignore rules do not control Docker's context.

## Review executable packs

Only activate reviewed, trusted packs. Backend code has core privileges; UI code has the Fleet Web origin's privileges. The authoring workflow stages immutable bytes and requires an operator decision bound to their full SHA-256. It exposes no approval tool to agents. See [Agent-authored packs](agent-authored-packs.md).

This is a workflow boundary, **not protection against an agent that already has an unrestricted same-user shell or core bearer token**. Such an actor can bypass the review API through existing host/API privileges. Access declarations document intended capabilities; they do not sandbox installed code.

Static validation does not import candidate code. Optional runtime validation uses a disposable constrained Docker core; its report covers the probes actually performed, not a proof of safety or correctness for every tool. `not-run` never means passed.

Deactivation stops new work and drains admitted work before unloading definitions. Recovery UI may remain available until draining completes. JavaScript already loaded in an open browser cannot be revoked; refresh after a replacement. See [Packs](packs.md).

## Published files and browser access

An artifact is an immutable snapshot explicitly published from a session workspace. Core authorization and conversation/fork visibility apply to metadata and every byte request; an opaque artifact ID is not a sharing token. Known credential roots and dangerous file paths are rejected. Secret detection remains heuristic, so inspect files before publishing them.

HTML and SVG are escaped or shown in a separate non-scripted sandbox, not injected into Fleet's DOM. Raster previews and transfers have size limits. Remote clients download through the authenticated core/hub, not `file://` paths. See [Files and media](artifacts.md).

The optional browser pack controls a private Chromium profile or one explicitly authorized through its authenticated companion. It does not silently attach to a personal browser. A paired profile grants broad browser control; only pair profiles and networks you trust. See [Browser pack](browser-pack.md).

## Back up the right state

Use protected host-level backups for core data, provider auth, and workspace. A network bundle is only a connection transfer, not a core backup.

Protect registry/database sidecars, backend env files, YAML `.backup-*` files, exported bundles, and container volumes/logs. File permissions on newly created files do not audit or repair all pre-existing parent directories or backups. Review retention and access on the host itself.
