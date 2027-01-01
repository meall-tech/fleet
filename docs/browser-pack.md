# Browser capability

!!! note "Release binary vs checkout tools"
    The release binary supports `fleet pack build`, `fleet pack validate`, `fleet pack validator`, pack review/management, and `fleet browser bridge`. Examples using `./fleet` or `npm` retain the source-checkout workflow. Docker runtime validation needs Docker Engine; compiling a pack that imports third-party packages requires those dependencies in the pack workspace. See [CLI scope](cli-reference.md).

**Fleet Browser** is an optional pack. It adds real Chromium tools, a durable capture job and a connection panel through the public Pack SDK. Fleet Core and the Web UI do not need browser-specific implementation branches.

The Browser pack is part of the [core pack bundle](extensions.md#the-core-pack-bundle): provisioning installs it **inactive**, and enabling it — activating the pack and selecting the `fleet.browser` extension per agent — stays a deliberate choice.

You choose which agents receive the `fleet.browser` extension. Activating the device-wide pack alone does not give every agent browser tools.

## Build and install

From the checkout root:

```sh
npm ci --prefix packs/browser --ignore-scripts
npm --prefix apps/fleet-backend run pack:browser
./fleet core pack install TARGET ./dist/fleet-browser.zip
./fleet core pack activate TARGET fleet-browser
```

Then enable **Browser** inside this pack in **Extend** for the selected agent. In the TUI, use:

```text
/extend enable fleet.browser
```

For an agent-created capability, prefer [the reviewed installation workflow](agent-authored-packs.md). Its approval can include `fleet.browser` for the exact target agent, so no second manual selection is needed.

The generic builder is also supported:

```sh
./fleet pack build ./packs/browser --out ./dist/fleet-browser.zip
```

## Managed browser on the core

The default mode launches an isolated Chromium profile on the core when browser work starts. Chromium must be installed there. Fleet's desktop Docker image includes it; installing the pack does not install a browser on an unrelated SSH machine.

Managed profiles are separate from your personal browser profile. The pack uses a private DevTools pipe instead of publishing an unauthenticated debugging port. Browser state is pack-owned, not part of the model's context.

Ask an authorized agent, for example:

> Open this project's local development page, inspect the form, enter the sample data, and publish a screenshot and PDF here.

The page must be reachable from the **core**, not necessarily from your laptop. Publishing captures makes the results visible to remote clients through [artifacts](artifacts.md).

## Browser on another machine

A pack on a remote core cannot control your workstation's browser by itself. Run the opt-in companion on the machine that owns the browser:

```sh
./fleet install browser
./fleet browser bridge \
  --profile /absolute/path/to/dedicated-profile \
  --consent-profile \
  --token-file /absolute/private/browser.token
```

The default listener is `127.0.0.1:9223`. The companion launches the explicitly selected profile and requires its private token for HTTP discovery and WebSocket control. Use a dedicated profile; log into only the sites you intend agents to access.

`--consent-profile` acknowledges that the paired core can control the entire selected profile. The bridge does not discover personal profiles or silently attach to an arbitrary already-running default browser. Chromium's profile/debugging restrictions still apply.

Add `--headless` when a visible browser window is not wanted. `--chromium /path/to/executable` selects an installed executable explicitly.

### Pair the core

After activating Fleet Browser, open its **Browser** panel. Enter the companion endpoint and private token, review the consent text, and pair explicitly. Token storage belongs to the core's private pack data, not the manifest, archive or model conversation.

`http://127.0.0.1:9223` is useful only when that listener is reachable on the core machine. For remote use, either forward it through an authenticated private tunnel or opt into a network listener with TLS.

An SSH tunnel is started **on the core machine**:

```sh
ssh -N -L 127.0.0.1:9223:127.0.0.1:9223 USER@BROWSER_MACHINE
```

Pair the core to that loopback endpoint using the companion token. The tunnel is a separate process that must remain running.

For an explicitly exposed tailnet/network listener:

```sh
./fleet browser bridge \
  --profile /absolute/path/to/dedicated-profile \
  --consent-profile \
  --token-file /absolute/private/browser.token \
  --bind BIND_ADDRESS --allow-network \
  --tls-cert /absolute/path/to/cert.pem \
  --tls-key /absolute/path/to/key.pem
```

Use a certificate trusted by the connecting core and matching its endpoint hostname. Wildcard binds also need an explicit `--origin https://HOST:9223`. Do not replace this with an unauthenticated public Chromium DevTools port or disable TLS verification.

Switching back to managed mode requires an explicit action in the panel. Do not assume a pair/unpair operation preserves the same tabs or sockets.

## Tools and durable captures

The extension provides navigation, bounded page inspection, pointer clicks, text entry, screenshots, PDF capture and authenticated browser-context downloads. Screenshots, PDFs and downloads become normal Fleet artifacts rather than remote filesystem paths.

Page contents are untrusted input. A website cannot authorize actions on other sites or change the user's instructions. Only operate within the user's requested scope, especially when a paired profile has authenticated accounts.

The `browser.capture` job checkpoints logical input such as the URL and format. It recreates browser connections on recovery; it does not checkpoint a browser heap, socket or live tab object.

Navigation, clicks, typing, printing and downloads can trigger external effects. Their replay policy is explicit, and an interruption may require inspection before repeating an action. A saved checkpoint is not a promise of exactly-once form submission. A resumed capture can repeat navigation to its URL.

## Stop and remove

Disable `fleet.browser` on an agent to stop offering its browser tools. Device-wide deactivation stops new work and drains already admitted work while retaining recovery resources.

```sh
./fleet core pack deactivate TARGET fleet-browser
./fleet core pack uninstall TARGET fleet-browser
```

Unsafe uninstall while durable work remains is refused. Pack-private browser state and saved artifacts are not silently erased by uninstall. Remove the companion token/profile only when you intend to revoke or discard them, and stop its process separately.
