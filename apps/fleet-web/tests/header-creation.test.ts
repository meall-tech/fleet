import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../apps/fleet-web-fe/src/App.vue", import.meta.url), "utf8");
const css = readFileSync(new URL("../apps/fleet-web-fe/src/network.css", import.meta.url), "utf8");
test("header creation actions retain handlers, availability and accessible disclosure", () => {
  assert.match(app, /aria-label="Create new session or agent"/);
  assert.match(app, /:aria-expanded="creationMenu"/);
  assert.match(app, /closeCreationMenu\(\); openNewSession\(\)/);
  assert.match(app, /:disabled="!selected \|\| !online \|\| creatingAgent"/);
  assert.match(app, /closeCreationMenu\(\); newAgent\(\)/);
  assert.match(app, /creationTrigger.value\?\.focus\(\)/);
  assert.match(app, /document.removeEventListener\("pointerdown", dismissCreationMenu\)/);
});
test("narrow dropdown is bounded to viewport gutters", () => {
  assert.match(
    css,
    /max-width: 480px[^}]+position: fixed; top: 60px; left: 12px; right: 12px; width: auto/s,
  );
});
test("mobile conversation header does not reserve a second action row", () => {
  const mobile = readFileSync(
    new URL("../apps/fleet-web-fe/src/mobile.css", import.meta.url),
    "utf8",
  );
  assert.match(mobile, /\.chat-header \{ flex-wrap: nowrap; \}/);
  assert.match(
    mobile,
    /\.chat-header-actions \{ width: auto; flex: 0 0 auto; flex-wrap: nowrap; \}/,
  );
});
test("mobile fork provenance and toolbar share the compact height budget", () => {
  const mobile = readFileSync(
    new URL("../apps/fleet-web-fe/src/mobile.css", import.meta.url),
    "utf8",
  );
  assert.match(
    mobile,
    /\.chat-header \.lineage-toolbar \.fleet-btn--icon \{ min-height: 24px; height: 24px; min-width: 24px;/,
  );
  assert.match(mobile, /\.chat-header \.lineage-source \{ font-size: 12px; line-height: 16px;/);
});
test("phone widths keep the theme picker, help button and inspector toggle visible (#90)", () => {
  const style = readFileSync(
    new URL("../apps/fleet-web-fe/src/style.css", import.meta.url),
    "utf8",
  );
  // The blanket ≤740px hide of every icon button in .top-actions must stay removed.
  assert.doesNotMatch(style, /\.top-actions \.fleet-btn--icon \{\s*display: none;?\s*\}/);
  const network = readFileSync(
    new URL("../apps/fleet-web-fe/src/network.css", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(network, /\.top-actions \.theme-trigger[^{]*\{\s*display: none;/);
  assert.doesNotMatch(network, /\.top-actions \.inspector-toggle[^{]*\{\s*display: none;/);
  // The intentional desktop ≤1100px hide plus the mobile re-show is retained.
  assert.match(network, /\.top-actions \.inspector-toggle \{\s*display: inline-flex;?\s*\}/);
});

test("the creation button is a topbar-level sibling between brand and top-actions (#90)", () => {
  const header = app.slice(app.indexOf('<header class="topbar">'), app.indexOf("</header>"));
  const brandStart = header.indexOf('<div class="brand">');
  const brandEnd = header.indexOf("</div>", header.indexOf("<strong", brandStart));
  const creationStart = header.indexOf('<div class="creation-menu-wrap">');
  const actionsStart = header.indexOf('<div class="top-actions">');
  assert.ok(brandStart > -1 && creationStart > -1 && actionsStart > -1);
  assert.ok(creationStart > brandEnd, "creation-menu-wrap sits after .brand");
  assert.ok(actionsStart > creationStart, "top-actions follows creation-menu-wrap");
  assert.ok(
    !header.slice(brandStart, creationStart).includes("creation-menu-wrap"),
    "creation-menu-wrap is no longer nested in .brand",
  );
});

test("desktop keeps the + button directly after the title with right-aligned actions (#90)", () => {
  const style = readFileSync(
    new URL("../apps/fleet-web-fe/src/style.css", import.meta.url),
    "utf8",
  );
  const topbar = style.match(/^\.topbar \{[^}]*\}/m);
  assert.ok(topbar, "base .topbar rule present");
  assert.match(
    topbar[0],
    /justify-content: flex-start;/,
    "topbar uses flex-start with three children",
  );
  assert.doesNotMatch(topbar[0], /space-between/);
  const baseActions = style.match(/^\.top-actions \{\s*margin-left: auto;\s*\}/m);
  assert.ok(baseActions, "desktop .top-actions stays pushed to the right edge");
});

test("at ≤760px the creation button precedes top-actions: + first, then theme/help/sidebar (#90)", () => {
  const mobile = readFileSync(
    new URL("../apps/fleet-web-fe/src/mobile.css", import.meta.url),
    "utf8",
  );
  assert.match(mobile, /\.top-actions \{order:2\}/);
  assert.match(mobile, /\.creation-menu-wrap \{order:1;margin-left:auto\}/);
  assert.match(
    mobile,
    /\.top-actions \{margin-left:0\}/,
    "the creation group gets margin-left:auto instead, so both groups hug the right edge",
  );
});

test("creation menu anchors to the wrap's right edge at 481–760px so it stays in the viewport gutters (#90)", () => {
  const mobile = readFileSync(
    new URL("../apps/fleet-web-fe/src/mobile.css", import.meta.url),
    "utf8",
  );
  const css = readFileSync(
    new URL("../apps/fleet-web-fe/src/network.css", import.meta.url),
    "utf8",
  );
  // The wrap sits at the far right at ≤760px; the absolute menu must open leftward.
  assert.match(
    mobile,
    /@media \(\(min-width:481px\) and \(max-width:760px\)\) \{\.creation-menu \{right:0;left:auto\}\}/,
    "at 481–760px the menu flips to right:0 within the ≤760px block",
  );
  // The ≤480px fixed fallback must remain the sole positioning rule there.
  assert.match(css, /@media \(max-width: 480px\) \{ \.creation-menu \{ position: fixed; top: 60px; left: 12px; right: 12px; width: auto; \} \}/);
  assert.doesNotMatch(
    mobile.replace(/@media \(\(min-width:481px\) and \(max-width:760px\)\)\s*\{[^}]*\}/g, ""),
    /\.creation-menu \{right:0;left:auto\}/,
    "no unscoped right:0 rule may override the ≤480px fixed fallback in mobile.css",
  );
});
