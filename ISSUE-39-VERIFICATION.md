# Issue 39 continuation

Merged latest origin/main (30f00a62469bcd28db6e83a4d1402b9e006fbbfe) into fleet/issue-39, preserving prior ownership implementation. Ancestry check passed.

Changed AgentView.vue to omit ownership context when owner is missing. Added full-width, non-shrinking wrapping ownership row and keyboard-focus styling in style.css. Existing CornerDownRight sidebar icon and choose(ownerAgentId) navigation retained. Added tests/ownership-bar.test.ts (three source regression assertions).

Checks in Linux, Node v24.22.3 environment: npm ci --ignore-scripts in apps/fleet-web passed (0 vulnerabilities); node_modules/.bin/tsx --test tests/ownership-bar.test.ts passed 3/3; git diff --check passed. Checks were resource-locked. Updated main and new source/styles invalidate prior checks. No broad suites invoked.

Source SHA256:
- AgentView.vue: 10107cd890b044b69286d2bb3c977f2f8e597a32b981cdb056402db6ddae5691
- style.css: 105d508f27b0b9acc49c4e81b793fa6a4f3a7e5b0eea164e700abb353f5af75e

Pending-final: disposable-browser desktop/mobile geometry and actual owner navigation, independent review and final build/dependency matrix. Source regression tests do not establish rendered browser geometry. No operator hub used. No cleanup performed.
