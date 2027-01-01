import { assertComposerChrome, assertComposerInteractionChrome } from "./composer-chrome-ui.mjs";
import { expect } from "@playwright/test";

// Exercise the actual CSS in both layouts, modes and non-green palettes.
export async function assertWorkspaceSelection(page, { header, activeTab, inactiveTab }) {
  const original = await page.evaluate(() => ({ mode: document.documentElement.dataset.themeMode, theme: document.documentElement.dataset.theme }));
  try {
    for (const mode of ["dark", "light"]) for (const theme of ["green", "amber", "violet"]) {
      await page.evaluate(({ mode, theme }) => { Object.assign(document.documentElement.dataset, { themeMode: mode, theme }); }, { mode, theme });
      const colors = await page.evaluate(() => {
        const probe = document.createElement("span"); document.body.append(probe);
        const color = value => { probe.style.color = value; return getComputedStyle(probe).color; };
        const result = { accent: color("var(--accent)"), title: color("var(--foreground-strong)"), neutral: color("var(--foreground-soft)"), muted: color("var(--muted)") };
        probe.style.background = "rgb(var(--accent-rgb) / 0.08)";
        result.tint = getComputedStyle(probe).backgroundColor; probe.remove(); return result;
      });
      await expect.poll(() => header.evaluate((el, colors) => {
        const heading = el.querySelector(".conversation-heading");
        const shortcuts = [...el.querySelectorAll(".conversation-panels > .panel-shortcut")];
        return {
          title: getComputedStyle(heading).color,
          icon: getComputedStyle(heading.querySelector("svg")).color,
          background: getComputedStyle(heading).backgroundColor,
          shortcutsNeutral: shortcuts.every(button => getComputedStyle(button).color === colors.neutral),
        };
      }, colors)).toEqual({ title: colors.accent, icon: colors.accent, background: colors.tint, shortcutsNeutral: true });
      await expect.poll(() => activeTab.evaluate(el => {
        const tab = el.closest(".mobile-conversation-tab") ?? el;
        return { background: getComputedStyle(tab).backgroundColor,
          titles: [...tab.querySelectorAll(".tab-context-segment > span")].map(n => getComputedStyle(n).color),
          icons: [...tab.querySelectorAll(".workspace-tab-title svg")].map(n => getComputedStyle(n).color) };
      })).toEqual({ background: colors.tint, titles: Array(3).fill(colors.title), icons: Array(3).fill(colors.accent) });
      await expect(activeTab.locator(".tab-path-separator, .lucide-chevron-right")).toHaveCount(0);
      await assertComposerChrome(page);
      await assertComposerInteractionChrome(page);
      const inactive = await inactiveTab.evaluate(el => [...el.querySelectorAll(".tab-context-segment:not(.tab-active-segment)")].map(n => getComputedStyle(n).color));
      expect(inactive).toEqual(Array(2).fill(colors.muted));
    }
  } finally {
    await page.evaluate(({ mode, theme }) => {
      if (mode === undefined) delete document.documentElement.dataset.themeMode;
      else document.documentElement.dataset.themeMode = mode;
      if (theme === undefined) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
    }, original);
  }
}
