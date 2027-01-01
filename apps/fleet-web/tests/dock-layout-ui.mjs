import { assertToolPreviews } from "./tool-preview-ui.mjs";
import { assertWorkspaceSelection } from "./workspace-selection-ui.mjs";
import { disposableProcesses } from "./disposable-processes.mjs";
// End-to-end check of the dock layout (beta): a hub plus one faux-provider Fleet
// backend, driven by a headless browser with the dock layout enabled. Covers the
// dock shell mounting with its default panels, opening additional panels from
// the header panels menu, and layout persistence across a reload.
//   npm run build:fe && node tests/dock-layout-ui.mjs   (HEADED=1 to watch)
import { createServer } from "node:net";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, expect } = require("@playwright/test");
const app = resolve(import.meta.dirname, "..");
const backendDir = resolve(app, "../fleet-backend");
const tmp = mkdtempSync(join(tmpdir(), "fleet-dock-"));
const work = join(tmp, "work"); mkdirSync(work);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(done => { const s = createServer().listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => done(port)); }); });
const { run, close } = disposableProcesses(tmp);
async function waitHttp(url) { for (let i=0;i<150;i++) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(100); } throw Error(url); }
let browser;
let failures = 0;
const step = async (name, fn) => {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (e) { failures++; console.log(`FAIL ${name}:`, String(e)); }
};
try {
const port = await freePort(), hubPort = await freePort(), tok = randomBytes(24).toString("hex");
const home = join(tmp,"backend"); mkdirSync(home);
const backend = run([resolve(backendDir,"src/main.ts"),"--port",String(port),"--host","127.0.0.1"], {FLEET_HOME:home,FLEET_DATA_DIR:home,FLEET_ENV_FILE:join(home,"none.env"),FLEET_TOKEN:tok,FLEET_PROVIDER:"faux",FLEET_START_DIRS:work}, backendDir);
await waitHttp(`http://127.0.0.1:${port}/healthz`).catch(e=>{console.error(backend.log());throw e;});
async function post(path, body) { const r = await fetch(`http://127.0.0.1:${port}/v1/${path}`, {method:"POST",headers:{authorization:`Bearer ${tok}`,"content-type":"application/json"},body:JSON.stringify(body)}); if(!r.ok) throw Error(await r.text()); return r.json(); }
const dockedSession = await post("sessions", {name:"Docked",cwd:work,model:{provider:"faux",modelId:"echo"}});
const archivedFixture = await post(`sessions/${dockedSession.id}/agents`, {name:"Archived fixture"});
await post(`sessions/${dockedSession.id}/agents/${archivedFixture.id}/archive`, {});
writeFileSync(join(tmp,"network.yaml"),`devices:\n  box:\n    kind: url\n    url: http://127.0.0.1:${port}\n    token_env: TOKEN\n`);
mkdirSync(join(tmp,"hub"));
run([resolve(app,"apps/fleet-web-hub/src/main.ts"),"--port",String(hubPort),...(process.env.DOCK_DEV ? ["--dev"] : [])],{FLEET_HOME:join(tmp,"hub"),FLEET_NETWORK_FILE:join(tmp,"network.yaml"),TOKEN:tok},app);
const base=`http://localhost:${hubPort}`; await waitHttp(`${base}/api/network`);
// Enable the dock layout before the page loads.
await fetch(`${base}/api/ui-state/layout.dock`, {method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({value:true})});
browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"}),headless:!process.env.HEADED});
const page=await browser.newPage({viewport:{width:1500,height:1000}});
let siblingOne;
let siblingTwo;
const errors = [];
page.on("pageerror", e => errors.push(e.message));
await page.goto(base);
const tab = name => page.getByRole("tab", {name:`box > ${name.replace(" — ", " > ")}`, exact:true});
async function openPanel(name) {
  const owner = page.locator(".chat-panel:visible");
  const inline = owner.locator(".conversation-panels > .panel-shortcut").filter({hasText:new RegExp(`^${name}$`)});
  if (await inline.count()) await inline.click();
  else { await owner.locator(".panels-trigger").click(); await page.locator(".panels-menu:visible button").filter({hasText:new RegExp(`^${name}$`)}).click(); }
}
const header = page.locator(".chat-panel:visible .chat-header");
const input = page.locator(".dock-workspace .composer textarea:visible");
const agentRow = name => page.locator(".dock-locked-sidebar .tree-row.agent .name").filter({hasText:name}).first();
const closeTab = async name => {
  const t = tab(name);
  await t.hover();
  await t.locator(".dv-default-tab-action").click();
};

await step("dock shell replaces the fixed columns", async () => {
  await expect(page.locator(".dock-workspace")).toBeVisible({timeout:20000});
  await expect(page.locator(".dock-row .network-sidebar")).toBeVisible();
  await expect(page.locator(".dock-workspace .chat-panel")).toBeVisible();
  await expect(page.getByRole("tab", {name:"box > Docked > Main", exact:true})).toBeVisible();
});
await step("session panel is open as a tab", async () => {
  await expect(page.locator(".fleet-dock .dv-tab", {hasText:"Session"})).toBeVisible();
});
await step("conversation, panel and two-row Network headers align", async () => {
  const conversation = page.locator(".chat-panel:visible .chat-header");
  const panelHeader = page.locator(".dock-inspector-pane:visible > .panel-context-header");
  await expect(panelHeader.locator(".panel-crumb")).toHaveText("Session");
  await expect(panelHeader.locator(".panel-crumb")).toContainText("Session");
  await expect(panelHeader.locator(".chat-header-actions, .conversation-panels")).toHaveCount(0);
  await expect(conversation.getByRole("button", {name:"Browse conversations",exact:true})).toHaveCount(0);
  expect(await conversation.locator(".chat-header-actions button").evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")))).toEqual([
    "Rename agent", "Notification options for this thread", "Archive agent"]);
  const chatBox = await conversation.boundingBox(), panelBox = await panelHeader.boundingBox();
  const networkBox = await page.locator(".dock-locked-sidebar .tree-head").boundingBox();
  expect(chatBox.height).toBe(44);expect(panelBox.height).toBe(chatBox.height);
  expect(Math.abs(chatBox.y - panelBox.y)).toBeLessThan(1);
  expect(networkBox.height).toBe(80);
  expect(Math.abs(networkBox.y + networkBox.height - chatBox.y - chatBox.height)).toBeLessThan(1);
  await expect(page.locator(".network-heading")).toContainText("NETWORK");
  for (const label of ["Everything", "Active", "Archive"])
    await expect(page.locator(".network-header-actions")).toContainText(label);
});
await step("boot splash leaves before interaction", async () => {
  await expect(page.locator(".boot-overlay")).toHaveCount(0, {timeout:20000});
});
await step("tools share compact headers, filter-style JSON views, and Pending/Running shimmer", async () => {
  await assertToolPreviews(page);
  try {
    await page.setViewportSize({width:390,height:844});
    await expect(page.locator(".mobile-conversations")).toBeVisible();
    await assertToolPreviews(page);
  } finally { await page.setViewportSize({width:1500,height:1000}); }
});
await step("Hub operations is before settings and opens independently of the Network drawer", async () => {
  const trigger = page.getByRole("button", {name:"Hub operations", exact:true});
  await expect(trigger).toBeVisible();
  await expect(trigger.locator(".lucide-waypoints")).toHaveCount(1);
  expect(await trigger.evaluate(el => el.nextElementSibling?.getAttribute("aria-label"))).toBe("About and settings");
  await expect(page.locator(".network-sidebar .manage-trigger")).toHaveCount(0);
  await trigger.click();
  const dialog = page.getByRole("dialog", {name:"Manage devices", exact:true});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("navigation", {name:"Device actions"})).toBeVisible();
  for (const [title, heading] of [["Attach endpoint", "Attach an existing endpoint"], ["Saved connections", "Saved connections"], ["Local Docker", "Local Docker cores"], ["Provision device", "Provision a device"], ["Workspace desktop", "Workspace desktop"]]) {
    await dialog.locator(".management-tile").filter({hasText:title}).click();
    await expect(dialog.locator(".management-card:visible h3")).toHaveText(heading);
    await dialog.getByRole("button", {name:"← All device actions"}).click();
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
await step("Network filters are exclusive, keyboard navigable and retain one horizontal row", async () => {
  const switcher = page.getByRole("radiogroup", {name:"Network views"});
  const all = switcher.getByRole("radio", {name:"Everything", exact:true});
  const active = switcher.getByRole("radio", {name:"Active", exact:true});
  const archive = switcher.getByRole("radio", {name:"Archive", exact:true});
  const archived = page.locator(`.tree-row[data-key="box/s/${dockedSession.id}/a/${archivedFixture.id}"]`);
  await expect(all).toHaveAttribute("aria-checked", "true");
  await expect(archived).toHaveCount(0);
  await active.click();
  await expect(switcher.locator('[aria-checked="true"]')).toHaveCount(1);
  await expect(page.locator(".network-sidebar .tree-row.agent")).toHaveCount(0);
  await archive.click();
  await expect(switcher.locator('[aria-checked="true"]')).toHaveText("Archive");
  await expect(archived).toBeVisible();
  await archive.press("ArrowLeft");
  await expect(active).toBeFocused();
  await expect(active).toHaveAttribute("aria-checked", "true");
  await expect(archived).toHaveCount(0);
  await active.press("Home");
  await expect(all).toBeFocused();
  await expect(all).toHaveAttribute("aria-checked", "true");
  const sidebar = page.locator(".dock-locked-sidebar");
  for (const width of [220, 300]) {
    await sidebar.evaluate((el, width) => { el.style.width = `${width}px`; }, width);
    const boxes = await switcher.getByRole("radio").evaluateAll(els => els.map(el => ({ y:el.getBoundingClientRect().y, width:el.clientWidth, content:el.scrollWidth })));
    expect(new Set(boxes.map(box => box.y)).size).toBe(1);
    for (const box of boxes) expect(box.content).toBeLessThanOrEqual(box.width);
  }
  await sidebar.evaluate(el => { el.style.width = ""; });
});
await step("desktop Network collapses to a rail and restores without losing conversations or drafts", async () => {
  const sidebar = page.locator(".dock-locked-sidebar");
  const before = await sidebar.boundingBox();
  const count = await page.locator('.dv-tab[data-tab-panel-id^="chat:"]').count();
  await input.fill("draft-through-network-collapse");
  await page.getByRole("button", {name:"Collapse network", exact:true}).click();
  await expect(sidebar).toHaveClass(/collapsed/);
  await expect(page.getByRole("separator", {name:"Resize network tree"})).toHaveCount(0);
  expect((await sidebar.boundingBox()).width).toBe(52);
  const expand = page.getByRole("button", {name:"Expand network", exact:true});
  await expect(expand).toBeFocused();
  await expect(sidebar.locator(".rail-device")).toHaveCount(1);
  await expect(input).toHaveValue("draft-through-network-collapse");
  await expand.click();
  await expect(sidebar).not.toHaveClass(/collapsed/);
  expect((await sidebar.boundingBox()).width).toBe(before.width);
  await expect(page.getByRole("button", {name:"Collapse network", exact:true})).toBeFocused();
  await expect(page.locator('.dv-tab[data-tab-panel-id^="chat:"]')).toHaveCount(count);
  await expect(input).toHaveValue("draft-through-network-collapse");
  await input.fill("");
});
await step("desktop Network resize supports drag, keyboard and persisted widths beyond the old cap", async () => {
  const sidebar = page.locator(".dock-locked-sidebar");
  const separator = page.getByRole("separator", {name:"Resize network tree", exact:true});
  await expect(separator).toBeVisible();
  await input.fill("draft-during-network-resize");
  const edge = await separator.boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 150);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 350, edge.y + 150, {steps:12});
  await page.mouse.up();
  expect((await sidebar.boundingBox()).width).toBe(650);
  await expect(input).toHaveValue("draft-during-network-resize");
  await separator.focus(); await separator.press("ArrowLeft");
  expect((await sidebar.boundingBox()).width).toBe(630);
  await separator.press("Shift+ArrowRight");
  expect((await sidebar.boundingBox()).width).toBe(680);
  await input.fill("");
  await sleep(900); await page.reload();
  await expect(separator).toBeVisible({timeout:20000});
  await expect.poll(async () => (await sidebar.boundingBox()).width).toBe(680);
  await separator.focus(); await separator.press("Home");
  expect((await sidebar.boundingBox()).width).toBe(220);
  for (let i=0;i<4;i++) await separator.press("ArrowRight");
  expect((await sidebar.boundingBox()).width).toBe(300);
});
await step("header shortcuts fit all, some or none, with only remaining options in overflow", async () => {
  const owner = page.locator(".chat-panel:visible .chat-header");
  const shortcuts = owner.locator(".conversation-panels > .panel-shortcut");
  const trigger = owner.locator(".panels-trigger");
  const all = ["Session", "State", "Tasks", "Tools", "Extend"];
  await expect.poll(() => shortcuts.count()).toBeGreaterThan(0);
  const initialCount = await shortcuts.count();
  for (const [width, mode] of [[1200, "all"], [400, "some"], [230, "none"]]) {
    await owner.evaluate((el, width) => { el.style.width = `${width}px`; }, width);
    await expect.poll(async () => {
      const n = await shortcuts.count();
      return mode === "all" ? n === all.length : mode === "none" ? n === 0 : n > 0 && n < all.length;
    }).toBe(true);
    const inline = (await shortcuts.allTextContents()).map(s => s.trim());
    if (mode === "all") await expect(trigger).toHaveCount(0);
    else {
      await expect(trigger).toHaveText("More");
      await expect(trigger).toHaveAccessibleName("More");
      await trigger.click();
      const overflow = (await page.locator(".panels-menu:visible button").allTextContents()).map(s => s.trim());
      expect([...inline, ...overflow]).toEqual(all);
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    await expect(owner.locator(".conversation-heading")).toHaveText("Main");
    await expect(owner.locator(".crumb-sep, .crumb-kind")).toHaveCount(0);
  }
  await owner.evaluate(el => { el.style.width = ""; });
  await expect.poll(() => shortcuts.count()).toBe(initialCount);
});
await step("panels menu opens the tools panel", async () => {
  await openPanel("Tools");
  await expect(page.locator(".fleet-dock .dv-tab", {hasText:"Tools"})).toBeVisible({timeout:10000});
  // Give the debounced layout save time to flush before reloading.
  await sleep(1500);
});
await step("tools panel shows the agent's tools", async () => {
  await expect(page.locator(".fleet-dock .tool-row").first()).toBeVisible({timeout:10000});
});
await step("layout persists across a reload", async () => {
  await page.reload();
  await expect(page.locator(".boot-overlay")).toHaveCount(0, {timeout:20000});
  await expect(page.locator(".dock-workspace")).toBeVisible({timeout:20000});
  await expect(page.locator(".fleet-dock .dv-tab", {hasText:"Tools"})).toBeVisible({timeout:10000});
});
await step("selecting another agent opens a second conversation tab", async () => {
  // In dev there is no SW: the first presence heartbeat must not wedge the mux queue.
  if (process.env.DOCK_DEV) await page.waitForTimeout(13_000);
  await post("sessions", {name:"Second",cwd:work,model:{provider:"faux",modelId:"echo"}});
  await sleep(1500);
  const second = page.locator(".dock-locked-sidebar .tree-row.session").filter({hasText:"Second"});
  await expect(second).toBeVisible({timeout:15000});
    await second.locator(".name").click();
    await expect(page.locator(".fleet-dock .dv-tab", {hasText:"Second"})).toBeVisible({timeout:10000});
    await expect(tab("Second — Main")).toHaveClass(/dv-active-tab/);
  await expect(header.locator(".conversation-heading")).toHaveText("Main");
  // Both conversations stay open as tabs of the conversation group.
  const first = page.locator(".dock-locked-sidebar .tree-row.session").filter({hasText:"Docked"});
  await first.locator(".name").click();
  await expect(tab("Docked — Main")).toHaveClass(/dv-active-tab/);
  await expect(header.locator(".conversation-heading")).toHaveText("Main");
  await expect(page.getByRole("tab", {name:"box > Docked > Main", exact:true})).toBeVisible({timeout:10000});
  await expect(page.locator(".fleet-dock .dv-tab", {hasText:"Second"})).toBeVisible();
});
await step("active headings and complete tab paths follow the selected theme; panel shortcuts stay neutral", async () => {
  await assertWorkspaceSelection(page, {header, activeTab:tab("Docked — Main"), inactiveTab:tab("Second — Main")});
});
await step("panels menu reflects open state", async () => {
  const inline = page.locator(".chat-panel:visible .conversation-panels > .panel-shortcut").filter({hasText:/^Tools$/});
  if (await inline.count()) await expect(inline).toHaveClass(/active/);
  else {
    await page.locator(".chat-panel:visible .panels-trigger").click();
    await expect(page.locator(".panels-menu:visible button").filter({hasText:/^Tools$/})).toHaveClass(/active/);
    await page.keyboard.press("Escape");
  }
});
await step("conversations load independently and sends reach the right transcript", async () => {
  const tab = name => page.getByRole("tab", {name:`box > ${name.replace(" — ", " > ")}`, exact:true});
  const input = page.locator(".dock-workspace .composer textarea:visible");
  await tab("Second — Main").click();
  await expect(input).toBeEnabled({timeout:15000});
  await input.fill("unique-second-conversation-message");
  await input.press("Enter");
  await expect(page.locator(".chat-panel:visible")).toContainText("unique-second-conversation-message", {timeout:20000});
  await tab("Docked — Main").click();
  await expect(input).toBeEnabled({timeout:15000});
  await expect(input).toHaveValue("");
  await expect(page.locator(".chat-panel:visible")).not.toContainText("unique-second-conversation-message");
  await input.fill("draft-only-in-first");
  await tab("Second — Main").click();
  await expect(input).toHaveValue("");
  await expect(page.locator(".chat-panel:visible")).toContainText("unique-second-conversation-message");
  await tab("Docked — Main").click();
  await expect(input).toHaveValue("draft-only-in-first");
});
await step("same-session agents stay open and tree selection activates the requested tab", async () => {
  siblingOne = await post(`sessions/${dockedSession.id}/agents`, { name:"Sibling One" });
  siblingTwo = await post(`sessions/${dockedSession.id}/agents`, { name:"Sibling Two" });
  for (const name of ["Sibling One", "Sibling Two", "Sibling One", "Sibling Two"]) {
    await expect(agentRow(name)).toBeVisible({timeout:15000});
    await agentRow(name).click();
    await expect(header).toContainText(name);
    await expect(tab(`Docked — ${name}`)).toHaveClass(/dv-active-tab/);
    await expect(input).toBeEnabled({timeout:15000});
  }
  await expect(tab("Docked — Sibling One")).toHaveCount(1);
  await expect(tab("Docked — Sibling Two")).toHaveCount(1);
  await input.fill("sibling-two-draft");
  await tab("Docked — Sibling One").click();
  await expect(header).toContainText("Sibling One");
  await input.fill("message-only-in-sibling-one");
  await input.press("Enter");
  await expect(page.locator(".chat-panel:visible")).toContainText("message-only-in-sibling-one", {timeout:20000});
  await tab("Docked — Sibling Two").click();
  await expect(header).toContainText("Sibling Two");
  await expect(input).toHaveValue("sibling-two-draft");
  await expect(page.locator(".chat-panel:visible")).not.toContainText("message-only-in-sibling-one");
});
await step("a background conversation continues receiving messages while another is active", async () => {
  await post(`sessions/${dockedSession.id}/agents/${siblingOne.id}/messages`, {
    content:"background-sibling-one-update", requestId:randomBytes(16).toString("hex"), waitMs:1000,
  });
  await expect(header).toContainText("Sibling Two");
  await expect(input).toHaveValue("sibling-two-draft");
  await tab("Docked — Sibling One").click();
  await expect(header).toContainText("Sibling One");
  await expect(page.locator(".chat-panel:visible")).toContainText("background-sibling-one-update", {timeout:20000});
  await tab("Docked — Sibling Two").click();
  await expect(header).toContainText("Sibling Two");
});
await step("closing an inactive tab does not disturb the active conversation; reopening is fresh", async () => {
  await closeTab("Docked — Sibling One");
  await expect(tab("Docked — Sibling One")).toHaveCount(0);
  await expect(header).toContainText("Sibling Two");
  await expect(input).toHaveValue("sibling-two-draft");
  await agentRow("Sibling One").click();
  await expect(header).toContainText("Sibling One");
  await expect(input).toBeEnabled({timeout:15000});
  await expect(page.locator(".chat-panel:visible")).toContainText("message-only-in-sibling-one");
});
await step("closing the active tab does not reopen it or lose the other tabs", async () => {
  await closeTab("Docked — Sibling One");
  await expect(tab("Docked — Sibling One")).toHaveCount(0);
  await expect(tab("Docked — Sibling Two")).toHaveCount(1);
  await tab("Docked — Sibling Two").click();
  await expect(header).toContainText("Sibling Two");
  await expect(input).toHaveValue("sibling-two-draft");
});
await step("reload restores multiple conversations and each loads its own history", async () => {
  await sleep(900);
  await page.reload();
  await expect(tab("Docked — Sibling Two")).toBeVisible({timeout:20000});
  await tab("Second — Main").click();
  await expect(tab("Second — Main")).toHaveClass(/dv-active-tab/);
  await expect(header.locator(".conversation-heading")).toHaveText("Main");
  await expect(page.locator(".chat-panel:visible")).toContainText("unique-second-conversation-message", {timeout:20000});
  await tab("Docked — Sibling Two").click();
  await expect(header).toContainText("Sibling Two");
  await expect(input).toBeEnabled({timeout:15000});
  await expect(page.locator(".chat-panel:visible")).not.toContainText("unique-second-conversation-message");
});
await step("stream reconnect preserves both tabs and independent histories", async () => {
  await page.context().setOffline(true);
  await sleep(600);
  await page.context().setOffline(false);
  await tab("Second — Main").click();
  await expect(tab("Second — Main")).toHaveClass(/dv-active-tab/);
  await expect(header.locator(".conversation-heading")).toHaveText("Main");
  await expect(page.locator(".chat-panel:visible")).toContainText("unique-second-conversation-message", {timeout:25000});
  await expect(input).toBeEnabled({timeout:25000});
  await tab("Docked — Sibling Two").click();
  await expect(header).toContainText("Sibling Two");
  await expect(input).toBeEnabled({timeout:25000});
});
await step("two visible split conversations keep independent composers", async () => {
  // Drag a conversation tab to the right edge of the conversation group's body.
  const source = await tab("Second — Main").boundingBox();
  const target = await page.locator(".chat-panel:visible").boundingBox();
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width - 35, target.y + target.height / 2, {steps:30});
  await sleep(600);
  await page.mouse.up();
  await expect(page.locator(".chat-panel:visible")).toHaveCount(2, {timeout:10000});
  const secondKey = await tab("Second — Main").getAttribute("data-tab-panel-id");
  const second = page.locator(`[data-chat-key="${secondKey}"] .chat-panel:visible`);
  const sibling = page.locator(".chat-panel:visible").filter({has:page.locator(".chat-header", {hasText:"Sibling Two"})});
  await second.locator("textarea").fill("visible-second-draft");
  await sibling.locator("textarea").fill("visible-sibling-draft");
  await expect(second.locator("textarea")).toHaveValue("visible-second-draft");
  await expect(sibling.locator("textarea")).toHaveValue("visible-sibling-draft");
  await second.locator("textarea").press("Enter");
  await expect(second).toContainText("visible-second-draft");
  await expect(sibling).not.toContainText("visible-second-draft");
  await expect(sibling.locator("textarea")).toHaveValue("visible-sibling-draft");
});
await step("job details keep their originating conversation after selection changes and chat closes", async () => {
  const { taskId } = await post(`sessions/${dockedSession.id}/agents/${siblingTwo.id}/jobs`, {job:"workspace-snapshot"});
  const sibling = page.locator(".chat-panel:visible").filter({has:page.locator(".chat-header", {hasText:"Sibling Two"})});
  const card = sibling.locator(`[data-job-run="${taskId}"]`);
  await expect(card).toContainText("Completed", {timeout:30000});
  await card.locator("[data-job-zoom]").click();
  await expect(page.locator(".job-details-pane [role=status]")).toHaveText("Loading run details…");
  await expect(page.locator(".job-details-pane")).not.toContainText("no longer in its conversation");
  await expect(page.locator(".job-details-pane").locator("..").locator(".panel-context-header .conversation-panels")).toHaveCount(0);
  const details = page.locator("[data-job-details]");
  await expect(details).toBeVisible({timeout:15000});
  await expect(details).toContainText(`task #${taskId}`);
  await tab("Second — Main").click();
  await expect(details).toBeVisible();
  await expect(details).toContainText(`task #${taskId}`);
  await closeTab("Docked — Sibling Two");
  await expect(details).toBeVisible();
  await expect(details).toContainText(`task #${taskId}`);
});
await step("inactive tabs and overflow menus use Fleet tokens in both themes", async () => {
  for (const mode of ["dark", "light"]) {
    await page.evaluate(mode => { document.documentElement.dataset.themeMode = mode; }, mode);
    const trigger = page.locator(".dv-tabs-overflow-dropdown-default:visible").first();
    await expect(trigger).toBeVisible();
    await trigger.click();
    const menu = page.locator(".dv-tabs-overflow-container:visible");
    await expect(menu).toBeVisible();
    const styles = await menu.evaluate(el => {
      const token = name => {
        const probe = document.createElement("div");
        probe.style.background = `var(${name})`; el.append(probe);
        const value = getComputedStyle(probe).backgroundColor; probe.remove(); return value;
      };
      const row = el.querySelector(".dv-tab");
      const inactiveGroupTab = document.querySelector(".dv-groupview.dv-inactive-group .dv-active-tab");
      return { background: getComputedStyle(el).backgroundColor, panel: token("--panel"),
        border: getComputedStyle(el).borderTopWidth, padding: parseFloat(getComputedStyle(row).paddingTop),
        height: row.getBoundingClientRect().height,
        inactive: inactiveGroupTab ? getComputedStyle(inactiveGroupTab).backgroundColor : null,
        selected: (() => { const p = document.createElement("div"); p.style.background="rgb(var(--accent-rgb) / 0.08)"; el.append(p); const c=getComputedStyle(p).backgroundColor; p.remove(); return c; })() };
    });
    expect(styles.background).toBe(styles.panel);
    expect(styles.border).toBe("1px");
    expect(styles.padding).toBeGreaterThanOrEqual(8);
    expect(styles.height).toBeGreaterThanOrEqual(36);
    if (styles.inactive) expect(styles.inactive).toBe(styles.selected);
    await menu.locator(".dv-tab").first().click();
    await expect(menu).toHaveCount(0);
  }
});
await step("clicking a device opens its page as a persistent tab without closing conversations", async () => {
  const before = await page.locator('.dv-tab[data-tab-panel-id^="chat:"]').count();
  await page.locator(".dock-locked-sidebar .tree-row.device .name").first().click();
  const deviceTab = page.getByRole("tab", { name: "box > Device", exact: true });
  await expect(deviceTab).toHaveClass(/dv-active-tab/);
  const overview = page.getByRole("region", { name: "Device overview" });
  await expect(overview).toBeVisible();
  await expect(overview.locator("h1")).toHaveText("box");
  await expect(page.locator('.dv-tab[data-tab-panel-id^="chat:"]')).toHaveCount(before);
  await page.locator(".dock-locked-sidebar .tree-row.device .name").first().click();
  await expect(deviceTab).toHaveCount(1);
  await page.waitForTimeout(800); // Layout writes are debounced.
  await page.reload();
  await expect(overview).toBeVisible({timeout:20000});
  await expect(deviceTab).toHaveClass(/dv-active-tab/);
  await overview.getByRole("button", {name:"New session",exact:true}).click();
  await expect(page.getByLabel("Device", {exact:true})).toHaveValue("box");
  await page.getByRole("button",{name:"Close new session",exact:true}).click();
  await overview.locator(".session-row").filter({has:page.locator("h3",{hasText:"Docked"})}).getByRole("button",{name:"Sibling Two",exact:true}).click();
  await expect(tab("Docked — Sibling Two")).toHaveClass(/dv-active-tab/);
  await expect(page.locator(`[data-chat-key="chat:box/${dockedSession.id}/${siblingTwo.id}"] textarea`)).toBeEnabled({timeout:15000});
  await expect(deviceTab).toHaveCount(1);
});
await step("closing every panel leaves the network usable and panels can be reopened", async () => {
  while (await page.locator(".dv-tab").count()) {
    const t = page.locator(".dv-tab").first();
    await t.hover();
    await t.locator(".dv-default-tab-action").click();
  }
  await expect(page.locator(".dock-row .network-sidebar")).toBeVisible();
  await agentRow("Sibling Two").click();
  await expect(header).toContainText("Sibling Two");
  await expect(input).toBeEnabled({timeout:15000});
  await openPanel("Session");
  await expect(page.locator(".session-panel:visible")).toBeVisible();
  await expect(page.locator(".chat-panel:visible")).toBeVisible();
});
await step("classic desktop Network also resizes beyond the former 27vw limit", async () => {
  await fetch(`${base}/api/ui-state/layout.dock`, {method:"PUT", headers:{"content-type":"application/json"}, body:JSON.stringify({value:false})});
  await page.reload();
  await expect(page.locator(".boot-overlay")).toHaveCount(0, {timeout:20000});
  await expect(page.locator(".dock-workspace")).toHaveCount(0);
  await expect(page.locator(".chat-panel .composer textarea:visible")).toBeEnabled({timeout:15000});
  const separator = page.getByRole("separator", {name:"Resize network tree", exact:true});
  await expect(separator).toBeVisible({timeout:20000});
  const edge = await separator.boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 150); await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 350, edge.y + 150, {steps:12}); await page.mouse.up();
  expect((await page.locator(".net-workspace > .network-sidebar").boundingBox()).width).toBe(650);
});
await step("no browser runtime errors", async () => expect(errors).toEqual([]));
console.log(failures ? `FAILURES: ${failures}` : "ALL PASS");
process.exitCode = failures ? 1 : 0;
} catch (e) { console.error(e); process.exitCode = 1; }
finally { await browser?.close(); await close(); }
