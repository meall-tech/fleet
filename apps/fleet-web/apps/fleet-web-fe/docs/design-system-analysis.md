# Fleet Web UI design-system deep-dive (#67)

Reference systems: [chatcn.dev](https://chatcn.dev/) (AI-app surfaces), [NeonKit](https://neonkit.heyaadi.com/) (token conventions) and [shadcn/ui](https://ui.shadcn.com/) (semantic vocabulary, primitives). The #65 layer is kept intact; this pass adds the missing **motion / elevation / focus-ring / density primitives** and applies them component by component. Decision recorded for the operator: **CSS-only shared primitives** (tokens + a small set of shared classes/rules) rather than extracted Vue components — reuse is real only at the CSS level; Vue component extraction would have duplicated templates without adding behavior, and the codebase already has well-structured single-file components.

Primitives added to `src/design/tokens.css`: durations (`--duration-fast/base/slow`, loop + stagger durations), easings (`--ease-standard`, `--ease-emphasized`, `--ease-loop`), elevation (`--shadow-1/2/3`, `--shadow-raised`, `--shadow-drawer-left/right`), focus ring (`--ring-width/color`, `--focus-ring`, `--ring-soft(-strong/-warn)`), density (`--control-height(-sm/-lg)`, `--control-gap`, `--space-1..4`). All consumed from `style.css`, `network.css`, `jobs.css`, `mobile.css` surfaces, `extensions.css` and component styles.

## Component-by-component analysis and disposition

| Component | Current behavior (at analysis) | Reference comparison | Plan | Status |
| --- | --- | --- | --- | --- |
| `App.vue` header | Theme picker + panel toggles; generic `button:hover` brightness, `:focus-visible` outline only on buttons/summary; no shared press state | shadcn: unified hover/press/focus on every control; NeonKit: token durations on all feedback | Route focus ring to `--focus-ring`; add shared hover/press curve (`--duration-fast` + `--ease-standard`, `:active` brightness) for all buttons globally; tokenize `.primary` shadow to `--shadow-1` | Implemented |
| `NetworkSidebar.vue` / `TreeRow.vue` | Strong ARIA tree kept; row hover was a fainter wash (3% white) than the rest of the app (8%) — density/affordance divergence | shadcn tree/sidebar rows use one hover token everywhere | `.tree-row:hover` now uses the shared `--hover` token; focus treatment token-routed (`--focus-ring`) | Implemented |
| `Inspector.vue` | Tab rail with active underline; inactive tabs had no hover feedback | shadcn tabs: inactive tabs lift on hover | `.inspector-tabs button:not(.active):hover` wash + foreground lift, token durations | Implemented |
| `DeviceOverview.vue` | Status indicators with `color-mix` glow already token-based | NeonKit dot/affordance tokens | No divergence found; keep (covered by global focus/press primitives) | No change needed (documented) |
| `AgentView.vue` | Chat surface, jump-latest chip, agent orb | chatcn.dev message surface chrome | Chip shadow tokenized to `--shadow-2`; starter cards get hover/press states (`--elevated-2/3`) like shadcn cards | Implemented |
| `TranscriptItem.vue` / tool calls | `<details>` tool-call/result rows, static chrome, no hover, chevron never moves | **chatcn.dev**: tool-call rows are interactive chrome — hover wash + rotating disclosure chevron; identical affordance language to the rest of the app | Tool-call/result summaries get hover wash; chevron rotates on `[open]` via `--duration-fast` transform (also applied to `JobCard` phase summaries so transcript and job cards match) | Implemented |
| `Composer.vue` | Strong a11y kept (slash listbox, expand/collapse, disabled send); container shadow hardcoded | chatcn.dev composer: elevated container, soft press on send/abort | Shadow tokenized (`--shadow-raised`); global press/hover curve now covers send, abort, icon buttons, select | Implemented |
| `JobCard.vue` / `SidebarJobs.vue` | Phase stepper with `aria-current=step`; phase summaries static | shadcn stepper disclosure | Phase summary hover wash matches tool-call rows; run/halo shadows routed to `--ring-soft-strong` / `--ring-soft-warn` | Implemented |
| `TasksPanel.vue` / `AgentActivity.vue` | Task rows/lists, plain hover | NeonKit list density | Covered by shared control curve; no per-component divergence found on review | No change needed (documented) |
| `PromptDialog.vue`, `NewSessionDialog.vue`, `OperatorInputPanel.vue` | Backdrops via scrim alpha carrier; per-file focus outlines | shadcn dialog: one focus ring primitive | Focus outlines routed to `--focus-ring`; `::backdrop` scrim stays on `--scrim-rgb` (mode-aware already) | Implemented |
| `ExtensionsPanel.vue` / `PackReviewsPanel.vue` | Own focus-visible rules duplicating the global one | shadcn: one primitive, many consumers | Rules now delegate to `--focus-ring` tokens (same value, no divergence) | Implemented |
| `ContextBar.vue` | Indicator chips, no focusable divergence | — | Covered by global control curve | No change needed (documented) |
| Mobile drawers (`mobile.css`, `network.css` responsive) | Drawer shadows hardcoded (`20px 0 60px / 0.53` family) | NeonKit elevation scale | Directional drawer shadows tokenized (`--shadow-drawer-left/right`); global shared shadow scale added (`--shadow-1/2/3`) | Implemented |
| `fleet-network.svg` icon | 5-node radial spoke around a green hub; operator dislikes it | — | **Replaced** with a swarm-of-agents constellation: one fleet-window core plus three interconnected agents (A–B, B–C mesh edges, not just spokes), asymmetric composition, ring-styled satellite nodes for 16px legibility, same token-compatible Fleet green gradient, dark-neutral node fills so it reads on both light and dark surfaces. Referenced identically from `index.html` favicon, `App.vue` brandmark + welcome symbol and `AgentView.vue` agent orb (no reference changes needed — same filename) | Implemented |

## Deferred (with reasons)

- **Density tightening**: control heights unchanged. The reference systems are tighter, but Fleet's 65px topbar / 34px control rhythm is consistent everywhere; shrinking selectively would create the divergence this issue removes. Density is now tokenized (`--control-height(-sm/-lg)`, `--space-*`) so a later pass can adjust one place.
- **Copy affordances on tool calls** (chatcn.dev has copy buttons): adds DOM/behavior; logic must stay identical per operator constraint. Recorded as optional follow-up.
- **Extracted Vue primitive components** (e.g. `<Button>`): decided against — see decision note above.

## Verification

Non-browser only, per the browser-free job policy: token existence / hardcoded-value elimination and focus-coverage enumeration tests in `tests/design-primitives.test.ts` (apps/fleet-web/tests), plus the existing suites and `npm run build`. Browser suites intentionally not executed.
