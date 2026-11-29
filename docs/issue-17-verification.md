# Issue 17 verification

Completed representative acceptance checks on branch `fleet/issue-17`; no merge or deployment.

## Scope

- NETWORK counts and subtle management action; title-adjacent creation actions.
- Compact native-theme controls, wrapping device/session/agent surfaces.
- Scrollable, labelled inspector tabs with roving keyboard selection.
- Management action grid and focused back-navigation sections; authenticated existing actions and confirmations retained.
- Resizable/expanded composer, preserved draft/focus, active-only interrupt and visibility-dependent telemetry.
- Tablet rails and mobile safe-area overlays with initial focus, focus trapping, Escape and trigger-focus restoration. Focus candidates exclude hidden controls and negative tabindex.

## Actual checks

From `apps/fleet-web`:

- `npm run build`: PASS (Vue/hub typechecks and production build).
- `FLEET_TEST_DOCKER=1 npm test`: **30 passed, zero failed/skipped**. Includes actual Docker provision/reveal/pause/resume/detach success and Docker-context exclusion regression.
- `npm run lint`: PASS, zero errors; 935 warnings (includes generated minified output).

From `apps/fleet-backend` (after installing the pack's declared dependencies):

- `npm run check`: PASS.
- `FLEET_TEST_PACK_RUNTIME_IMAGE=fleet-pack-validator:local npm test`: **100 passed, zero failed/skipped**.

Actual Chromium integration from worktree root:

```
docker run --rm --network host -v "$PWD:$PWD" -w "$PWD/apps/fleet-web" \
  -e CHROMIUM_PATH=/usr/bin/chromium --entrypoint node \
  meall-fleet-sandbox:fleet-dev tests/network-ui.mjs
```

PASS, including:

- Real hub and two backend processes; real installed pack modules, streaming, recovery and persistent selection.
- 24 additional real installed pack panels with long labels, each selected and loaded; roving tab keyboard navigation.
- Twenty API-created sibling agents, twelve actual task-owned child agents, long agent names and a 5,000-character message.
- Genuine unavailable-provider provisioning failure followed by a second fresh-operation retry through the browser (no request mocks). Successful Docker provisioning and lifecycle verified separately by the full hub suite above.
- Widths 360, 390, 759, 760, 761, 768, 1024, 1099, 1100, 1101, 1280, 1440; reduced motion, composer visibility and no horizontal document overflow.
- Both mobile overlays: 80 alternating Tab/Shift+Tab assertions each, Escape closure and focus restoration.
- No browser runtime errors.


These are representative stress checks, not a guarantee against every possible layout bug. Generated dist changes were deliberately not committed. No known acceptance blocker remains.

## Hands-on feedback pass

- [x] NETWORK count grouped with its heading; named settings action retained.
- [x] Inspector-dependent usage is inside the composer, below its toolbar. The leaving footer becomes inert and hidden from assistive technology before animation. Reduced motion skips the transition.
- [x] Short-height footer scrolls independently; expanded draft, editor focus, footer placement and visible Send tested at 390 × 460. This simulates keyboard height, not a physical phone keyboard.
- [x] Saved side-panel widths capped proportionally so opening both cannot consume the reading column. Scroll surfaces inherit one contrast pair or system colors.
- [x] Replayed Chromium stress matrix and keyboard navigation, Web build/typechecks and lint, Docker-enabled Web tests (30), backend typecheck and validator-enabled tests (100). No merge or deployment.

| Chromium viewport | Before | After |
| --- | --- | --- |
| 390 × 900 | [Mobile before](issue-17/before-390.png) | [Mobile after](issue-17/after-390.png) |
| 768 × 900 | [Tablet before](issue-17/before-768.png) | [Tablet after](issue-17/after-768.png) |

### Stateful resize and provisioning follow-up

`CHROMIUM_PATH=/usr/bin/chromium FLEET_TEST_DOCKER=1 node tests/network-ui.mjs` passed on host Chromium. At 1100px the test opens the inspector, widens to 1101px without reloading, verifies removal of the backdrop, Tabs within the composer, and confirms Escape does not collapse the desktop inspector. After the provider failure/retry and viewport scenarios, the suite creates a unique Docker device through the management dialog, observes its `complete` status and online tree indicator, and cleans up the test resources.

## Composer revision (supersedes the separate telemetry footer and manual resize)

- [x] Input follows draft height; above three rendered lines the upper-right icon switches between natural height and a scrollable three-line view. A viewport-relative ceiling leaves room for actions.
- [x] Read-only context meter and model shortcut share the action toolbar. The detailed Session inspector remains the only editor for compaction thresholds. The model shortcut opens the same per-agent chooser as the inspector.
- [x] Chromium checked explicit and soft-wrapped three/four-line boundaries, focus after both size actions, a 240-line draft at 390 × 460, context navigation, model chooser keyboard activation, search focus, Escape, return focus and draft retention at 390, 768 and 1280 pixels. The breakpoint/reduced-motion, provisioning and active/idle scenarios passed in the same suite.
- [x] Production build and both Web typechecks passed; lint reported warnings but no errors. Docker-enabled Web tests: 30/30. Backend check and runtime-image suite: 100/100. Shipped assets rebuilt.

Composer crops from Chromium: [phone](issue-17/composer-390.png) · [tablet](issue-17/composer-768.png).

At 360×460 with a real foreground task active, a nonempty draft and a synthetic 248-character rendered model label, Chromium verified full viewport containment and pointer actionability of context, model, queue mode, Send and Abort together. Trial clicks avoid changing the state between assertions.

At 390px Chromium verified that dismissing Session opened from the composer context shortcut returns focus to the remounted shortcut, before any other control is focused.

At 390px the browser suite opens Rename session from the network drawer, checks forward and reverse Tab navigation (including wrapping), and verifies Escape returns focus to Rename without dismissing the drawer. A second Escape returns focus to Toggle network.

Chromium resize regression: select characters 2–9 in a four-line soft-wrapped draft at 390px, collapse, widen to 600px (icon disappears), then return to 390px. The expand icon returns and the selection is unchanged.

- [x] Chromium measured queue mode and Send on the same row, 6px apart at the toolbar’s right padding, at 390, 768 and 1280px both with and without Session telemetry. The same geometry passed at 360px with Abort active and a long model label.
