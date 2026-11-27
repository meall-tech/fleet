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

Local command logs: `/tmp/issue17-stress-browser.log`, `/tmp/issue17-build-complete.log`, `/tmp/issue17-tests-complete.log`, `/tmp/issue17-lint-complete.log`, `/tmp/issue17-backend-check.log`, `/tmp/issue17-backend-full.log`.

These are representative stress checks, not a guarantee against every possible layout bug. Generated dist changes were deliberately not committed. No known acceptance blocker remains.
