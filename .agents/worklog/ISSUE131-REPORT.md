# Issue #131 — Dark mode: accent-filled button labels keep dark `--on-accent`

## Work completed
- Branch: `fleet/issue-131` (worktree `apps/fleet-web/...` checkout of that branch).
- Synchronized with origin/main first: fetched `origin/main` at `fd5519e`, `git merge origin/main --no-edit` reported "Already up to date" (merge-base `fd5519e`; `git merge-base --is-ancestor origin/main HEAD` = true).
- Token-layer change only, in `apps/fleet-web/apps/fleet-web-fe/src/design/tokens.css`:
  - `:root` (base Fleet green, dark default) `--on-accent`: `#07130d` → `#f5f7f5` (light, matches dark-mode `--foreground-strong`).
  - `:root[data-theme="amber"]` dark `--on-accent`: `#201604` → `#f5f7f5`.
  - `:root[data-theme="violet"]` dark `--on-accent`: `#1b1033` → `#f5f7f5`.
  - Light-mode values untouched: base `#06251a`, amber/violet `#ffffff`; the eight monochrome themes keep their single `#fff` declaration.
- Per operator instruction, the non-button consumers (Switch knob, `.dir-item[aria-selected]`, `.offline-command code`) were left untouched — unresolved scope questions.
- No component templates changed: `Button.vue` (`fleet-btn--primary`, `fleet-btn--danger`), `style.css` (legacy primary duplicate + floating banner) and `DeviceOverview.vue` (`.action-link`) all read `var(--on-accent)` and pick the new value automatically.

## Tests
- Added two source-assertion tests in `apps/fleet-web/tests/theme-system.test.ts`:
  - `dark-mode --on-accent is light for every theme; light mode keeps dark ink on the base accent` — parses every theme block, asserts dark-mode `--on-accent` is a concrete light hex (WCAG-relative luminance > 0.5) for all 12 themes, asserts light-mode values are unchanged (`#06251a` base, `#ffffff` amber/violet, monochrome single-mode `#fff`), and regresses the old dark ink values (`#07130d`, `#201604`, `#1b1033`) as removed.
  - `accent-filled controls keep consuming var(--on-accent) with no hardcoded label colors` — asserts `Button.vue` primary/danger rules, the `style.css` banner and the `DeviceOverview.vue` `.action-link` rule still source `color: var(--on-accent)` with no hardcoded hex label colors.
- Commands and results (source fingerprint `HEAD` `98dc20f`, node/tsx on Linux):
  - `npx tsx --test tests/theme-system.test.ts tests/design-primitives.test.ts` → 19/19 pass.
  - `npm test` (all non-browser `tests/*.test.ts`, no browser suites) → 371 tests: 370 pass, 0 fail, 1 pre-existing skip.
  - `npm run build` (vue-tsc + tsc + vite build) → success.
- Browser suites (`network-ui.mjs`, Playwright) intentionally not run per the browser-free job policy; no browser tests or fixtures modified.

## Push status
- Pushed to `origin/fleet/issue-131`, commits:
  - `9e5eba6` feat(theme): mode-aware --on-accent for dark-mode accent-filled labels (#131)
  - `98dc20f` chore(131): rebuild dist after on-accent token change (tracked dist rebuild per repo convention)
- Working tree clean; no unpushed changes.

## Open questions
- Contrast (from the issue text, still open): in dark mode white/light labels on the bright base accent (`#00d87f`) fall below WCAG AA (~2:1); if contrast matters more than the requested "light label in dark mode", the base dark accent itself would need darkening — an operator decision.
- Non-button consumers of `--on-accent` (Switch knob background in `Switch.vue`/`extensions.css`, `.dir-item[aria-selected]` text on an 8%-alpha accent tint, `.offline-command code` on a panel background) were deliberately left as-is per operator instruction; they may need a separate decision/ticket (possibly pointing them at `--foreground*` tokens).
