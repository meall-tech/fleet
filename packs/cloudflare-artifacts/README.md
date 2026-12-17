# fleet-cloudflare-artifacts

First-party Fleet pack for [Cloudflare Artifacts](https://www.cloudflare.com/products/artifacts/), the git-compatible versioned storage for agents. Version 1.0.0, activation `core`.

Agents get: repo lifecycle (create, list, delete, import from any public HTTPS git upstream, fork to isolated read-only/writable copies), scoped short-lived repo tokens, and the returned git remote URL handed to any standard git client so `clone`/`fetch`/`push` work with the ordinary git CLI — plus a confirmed control-plane request tool, durable workspace/diff jobs and a read-only status panel.

## Verified API surface (developers.cloudflare.com/artifacts, Dec 2026)

- REST base: `https://api.cloudflare.com/client/v4/accounts/{account_id}/artifacts[/namespaces/{namespace}]`
- Control-plane auth: `Authorization: Bearer <Cloudflare API token>` (Artifacts Read / Edit)
- Standard Cloudflare v4 JSON envelope: `{result, success, errors, messages}`
- Repos: `POST /namespaces/{ns}/repos`, `GET /namespaces/{ns}/repos`, `GET|DELETE /namespaces/{ns}/repos/{name}` (delete returns 202), `POST .../repos/{name}/fork`, `POST .../repos/{name}/import` (public HTTPS remotes)
- Tokens: `POST /namespaces/{ns}/tokens` (`repo`, `scope` read|write, `ttl` 60..31536000 s, default 86400), `GET .../tokens`, `DELETE .../tokens/{id}`
- Content (read-only, CORS): `refs`, `log`, `commit/{hash}`, `tree`, `blob/{hash}`, `file`, `raw/{ref}/{path}`
- Git remotes: `https://<account_id>.artifacts.cloudflare.net/git/<namespace>/<repo>.git`, authenticated with repo-scoped tokens via `git -c http.extraHeader="Authorization: Bearer <token>" ...`; create/fork/import responses include a short-lived `token` whose expiry is encoded in its `?expires=` suffix

## Tools (extension `fleet.cloudflare-artifacts`)

- `cfart_status` (safe) — configured credential/namespace, never the token itself.
- `cfart_connect` (unsafe, sequential) — secret operator input; stores the API token owner-only in pack-private storage. No key ever appears in chat or tool arguments.
- `cfart_disconnect` (unsafe, sequential) — removes the local credential; does not revoke it at Cloudflare.
- `cfart_request` (unsafe, sequential) — one operator-confirmed control-plane request with a stable `request_id` receipt (`in_flight` → `completed`/`uncertain`), bounded redacted responses, no automatic retries.
- `cfart_receipt` (safe) — inspect a receipt; `uncertain` requires reconciliation, never a blind resend.
- `cfart_repo_list` (safe) — bounded, paginated repo listing.
- `cfart_repo_create`, `cfart_repo_import`, `cfart_repo_fork`, `cfart_token_issue`, `cfart_repo_delete` — thin, unit-tested wrappers over the documented endpoints. Each awaits the real provider response and returns the real HTTP status plus provider error messages — never a fabricated success string (regression guard for the `[object Promise]` class of bug, issue #160).

## Durable jobs

- `cf-artifacts-workspace` — forks a baseline repo into an isolated workspace copy, mints a short-lived write token and returns the git remote URL with header-based usage notes.
- `cf-artifacts-diff` — mints short-lived read tokens, clones the fork, fetches the baseline, and reports added/modified/deleted/renamed paths as artifact text (`diff.md` under the pack-private diff directory).

## Status panel

`artifacts-status` (`fleet-cloudflare-artifacts-status` shadow-DOM element) reads a device-wide `GET /v1/cloudflare-artifacts/board` endpoint backed by the pack-private `cfartifacts.board` snapshot (atomic temp-file writes, mode 0600, corruption fails loudly). It stores metadata only; token plaintext is never persisted there.

## Access declared in the manifest

network (api.cloudflare.com + artifacts.cloudflare.net git remotes), credentials (API token via secret input), filesystem (pack-private credentials, receipts, clone/scratch dirs), process (git CLI for the jobs).

## Workers `Artifacts` binding (documentation only)

Cloudflare Workers can manage Artifacts repos directly through the `artifacts` binding (`env.ARTIFACTS`) inside a Worker; that is a Workers-runtime feature, out of scope for this pack, which only exposes the REST API and git protocol to Fleet agents. See developers.cloudflare.com/artifacts/api/workers-binding/.

## Tests and build

```
npm --prefix packs/cloudflare-artifacts ci --ignore-scripts
npm --prefix packs/cloudflare-artifacts test     # node:test via tsx; no browser, no network
npx tsc --noEmit -p packs/cloudflare-artifacts   # typecheck
npm --prefix apps/fleet-backend run pack:build -- <abs pack dir> --out dist/fleet-cloudflare-artifacts.zip
npm --prefix apps/fleet-backend run pack:validate -- <abs zip> --runtime   # Docker real-core smoke
```
