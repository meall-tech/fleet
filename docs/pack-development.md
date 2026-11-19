# Pack development

Build a core pack with an authenticated backend route and a runtime-loaded Web Component. This example needs no bundler or third-party pack dependencies.

For installation behavior and trust boundaries, see [Packs](packs.md). For agent tools and durable workflows, read [Extensions](extensions.md) and the larger [Proactive Ops example](proactive-ops-example.md).

## Minimal pack layout

From the checkout root, create:

```sh
mkdir -p my-pack/backend my-pack/ui dist
```

The final layout is:

```text
my-pack/
├── fleet-pack.json
├── backend/index.mjs
└── ui/index.js
```

### 1. Declare the route's panel

Save as `my-pack/fleet-pack.json`:

```json
{
  "id": "example-pack",
  "version": "1.0.0",
  "title": "Example Pack",
  "description": "Show a status response from an authenticated pack route.",
  "activation": "core",
  "installed": true,
  "runtime": {
    "backendEntry": "backend/index.mjs",
    "uiEntry": "ui/index.js"
  },
  "components": {
    "extensions": [],
    "tools": [],
    "jobs": [],
    "ui": [
      {
        "id": "example-panel",
        "title": "Example",
        "description": "Read the pack's status.",
        "element": "fleet-example-panel"
      }
    ],
    "triggers": []
  }
}
```

All five component arrays are required, even when empty. This pack advertises a panel, not agent tools or jobs.

### 2. Implement the backend

Save as `my-pack/backend/index.mjs`:

```js
export function register({ router, packId }) {
  router.get("/example-pack/status", (_req, res) => {
    res.json({ packId, message: "Example pack is active" });
  });
}
```

The device URL is `/v1/example-pack/status`. Fleet supplies authentication and mounts the router only while the pack is active.

### 3. Implement the panel

Save as `my-pack/ui/index.js`:

```js
class FleetExamplePanel extends HTMLElement {
  static observedAttributes = ["device-id"];
  #request;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    const button = document.createElement("button");
    button.textContent = "Refresh status";
    button.addEventListener("click", () => void this.refresh());
    root.append(button, document.createElement("p"));
  }

  connectedCallback() { void this.refresh(); }
  attributeChangedCallback() {
    if (this.isConnected) void this.refresh();
  }
  disconnectedCallback() { this.#request?.abort(); }

  async refresh() {
    this.#request?.abort();
    const request = this.#request = new AbortController();
    const output = this.shadowRoot.querySelector("p");
    const deviceId = this.getAttribute("device-id");
    output.textContent = deviceId ? "Loading…" : "Select a device.";
    if (!deviceId) return;
    try {
      const response = await fetch(
        `/api/devices/${encodeURIComponent(deviceId)}/v1/example-pack/status`,
        { signal: request.signal, credentials: "same-origin" },
      );
      if (!response.ok) throw new Error(`Status request failed: ${response.status}`);
      const status = await response.json();
      if (!request.signal.aborted) output.textContent = `${status.packId}: ${status.message}`;
    } catch (error) {
      if (!request.signal.aborted) output.textContent = String(error);
    }
  }
}

if (!customElements.get("fleet-example-panel")) {
  customElements.define("fleet-example-panel", FleetExamplePanel);
}
export const panels = { "example-panel": "fleet-example-panel" };
```

Use the device proxy, not a hardcoded backend address or browser-embedded token. Render API and transcript data with `textContent` or equivalent escaping.

## Build, test and review workflow

### 4. Package the contents, not the enclosing folder

From the checkout root:

```sh
(cd my-pack && zip -q -r ../dist/example-pack.zip fleet-pack.json backend ui)
unzip -l dist/example-pack.zip
unzip -p dist/example-pack.zip fleet-pack.json
```

`fleet-pack.json` must be at archive root. Review the exact archived code and assets; exclude secrets and unrelated outputs. See [archive limits](packs.md#security-trust-and-limitations).

For TypeScript or dependencies, bundle the backend to `backend/index.mjs` for the host's Node runtime. Relative modules must be included or bundled. Fleet does not install dependencies from a pack's `package.json`. The Proactive builder uses esbuild targeting Node 22; it is an example, not a universal pack generator.

### 5. Install on a disposable core, then activate

Replace `TARGET` with your disposable registered device:

```sh
./fleet core pack install TARGET dist/example-pack.zip
./fleet core pack list TARGET
# Review the manifest and artifact before running its code.
./fleet core pack activate TARGET example-pack
```

In Fleet Web, select that device and open the Inspector's **Example** tab. It should show the response from the route. If packs were changed outside the Web UI, reload the page to rediscover them.

Check the route directly when you have that disposable core's URL and token:

```sh
curl --fail-with-body \
  -H "Authorization: Bearer $FLEET_TOKEN" \
  "$FLEET_URL/v1/example-pack/status"
```

### 6. Check the lifecycle before distributing

```sh
./fleet core pack deactivate TARGET example-pack
./fleet core pack activate TARGET example-pack
./fleet core pack deactivate TARGET example-pack
./fleet core pack uninstall TARGET example-pack
```

Also check inactive asset/route rejection, restart restoration, cleanup, request failures, and dependency failures where applicable. Packaging success alone does not verify runtime behavior. Refresh browser tabs after changing pack code or activation.

To ship a replacement with the same ID, uninstall the old archive before installing the new one. Plan data migrations yourself: external persistent data survives uninstall.

## Backend entry contract

The supported path is exactly `backend/index.mjs`. It must export `register(host)`, optionally async.

| Host field | Meaning |
|---|---|
| `router` | Express router mounted below authenticated `/v1`, after built-in routes |
| `packId` | Installed manifest ID |
| `packDir` | Extracted archive directory |
| `dataDir` | Core data directory, shared with other core services |
| `store` | Internal Fleet `Store`; not a stable generic registration API |

Return nothing, or a sync/async cleanup function. Stop timers/watchers, detach listeners, and close resources there. Keep persistent data in a clearly named pack-owned location, not in unrelated core files.

**Clean up failed initialization inside `register()`.** If it throws before returning, Fleet has no cleanup callback to call. Use `try`/`catch` around initialization that acquires resources. Import-time side effects have the same risk; acquire resources during registration instead.

Route collisions are not reserved or validated. Choose pack-specific paths and validate input. There is no public `host.registerTool()` or `host.registerJob()` method. Manifest tool/job/trigger records alone do nothing; Proactive's deeper integration uses Fleet internal source and must track that revision.

## Browser entry contract

The supported entry is exactly `ui/index.js`. Fleet dynamically imports it from:

```text
/api/devices/:deviceId/v1/packs/:packId/assets/ui/index.js
```

### Panels

1. Declare a component in `components.ui`, with `transcriptOnly` absent or false.
2. Register a custom element in the UI entry.
3. Export `panels[componentId] = customElementTag`. The manifest's `element` is the fallback tag when no mapping is exported.

Fleet supplies these attributes: `device-id`, `session-id`, `agent-id`, `pack-id`, and `pack-version`. Session/agent context can be absent; watch attributes if the component must react to selection changes. Attribute values are strings.

To navigate from a panel to an agent, dispatch:

```js
this.dispatchEvent(new CustomEvent("fleet-navigate-agent", {
  bubbles: true,
  composed: true,
  detail: { deviceId, sessionId, agentId }, // agentId is a number
}));
```

The Inspector listens to panel navigation events. It does not attach that navigation handler to transcript renderers.

### Transcript renderers

Declare a UI component with `entryKinds: ["example.event"]` and usually `transcriptOnly: true`. Register its element and export:

```js
export const transcriptRenderers = { "example.event": "fleet-example-event" };
```

Fleet sets `entry` and `data` as JavaScript properties, plus `device-id`, `session-id`, and `agent-id` attributes. Define property setters when updates should trigger rendering. `entry` is the SDK's normalized transcript event, not a raw database row. `data` is that event's payload.

The renderer is eligible only when the active pack declares that event kind. There is **no manifest `element` fallback for transcript renderers**: the export is required. Fleet chooses the first matching module export in pack-list order. Import failure leaves ordinary event rendering available; errors inside your element still need handling.

### Loading and assets

Core packs must be active. Built-in agent bundles are eligible only when all their declared extensions are enabled on the selected agent; ZIP agent bundles are unsupported.

UI modules are cached by pack ID/version and device asset URL. The import URL itself is not versioned, and custom-element names are browser-global. A version change is not reliable hot reload: use fresh tabs after replacement and avoid cross-pack tag collisions.

All files in an active installed archive are readable through its authenticated assets route, not just `ui/`. Do not package secrets. The route serves `.js` as JavaScript, `.css` as CSS, and other files as octet-stream.

## Manifest reference and validation

Use the [manifest field reference](packs.md#manifest-and-declared-capabilities) and `apps/fleet-sdk/src/packs.ts`. The SDK requires `installed: true`; the current loader does not validate that field, and list responses normalize it. Component records are not deeply validated at installation.

`version` is a string, not a compatibility gate. `requires` accepts IDs, not semantic-version constraints. There is no minimum Fleet version or permissions declaration. Record the Fleet revision you support and test it; pack activation grants backend/browser privileges, not a restricted permission set. See [Security](security.md).

## Dependencies and failure cases

A missing dependency, agent-scoped dependency, cycle, failed import, missing `register`, or thrown registration error rejects activation. Successfully started dependencies are stopped on failure where possible. Cleanup failure is not an external-data rollback.

Deactivation/uninstall returns `409 conflict` while another active root needs the pack. Stop dependents first. A failed backend restore is logged and its explicit activation root removed; inspect pack state after correcting the cause and activate again.
