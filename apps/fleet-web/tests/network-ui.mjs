import { disposableProcesses } from "./disposable-processes.mjs";
// End-to-end check of the web client: a hub plus two faux-provider Fleet backends, driven by a
// headless browser. Covers the network tree, sessions, streaming, agent features and recovery.
//   npm run build && node tests/network-ui.mjs        (HEADED=1 to watch)
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, expect } = require("@playwright/test");
const app = resolve(import.meta.dirname, "..");
const backendDir = resolve(app, "../fleet-backend");
// The hub serves dist, not Vue sources. Direct invocation must also prepare the
// current checkout: tracked dist may belong to a different revision.
for (const [cwd, args] of [[app, ["run", "build"]], [backendDir, ["run", "pack:proactive"]]]) {
  const prepared = spawnSync("npm", args, { cwd, stdio: "inherit" });
  if (prepared.error) throw prepared.error;
  if (prepared.status !== 0) throw new Error(`Browser fixture preparation failed: ${cwd} (${prepared.status})`);
}
const tmp = mkdtempSync(join(tmpdir(), "dpi-net-ui-"));
// Keep real checksum phases observable without mutating browser state.
const bin = join(tmp, "bin");
mkdirSync(bin);
const cksum = spawnSync("which", ["cksum"], { encoding: "utf8" }).stdout.trim();
writeFileSync(join(bin, "cksum"), `#!/bin/sh\nsleep 8\nexec "${cksum}" "$@"\n`);
chmodSync(join(bin, "cksum"), 0o755);
const work = join(tmp, "work");
mkdirSync(join(work, "project-alpha"), { recursive: true });
writeFileSync(join(work, "project-alpha", "checksum-fixture.txt"), "real checksum phase fixture\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = () => randomBytes(24).toString("hex");
const freePort = () =>
  new Promise((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });
const dockerId = `ui-test-${randomBytes(6).toString("hex")}`;
const {run, children, close} = disposableProcesses(tmp);
async function waitHttp(url) {
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(100);
  }
  throw Error(`${url} never came up`);
}
async function backend(name, port, tok) {
  const home = join(tmp, name);
  mkdirSync(home, { recursive: true });
  const child = run(
    [resolve(backendDir, "src/main.ts"), "--port", String(port), "--host", "127.0.0.1"],
    {
      FLEET_HOME: home,
      FLEET_DATA_DIR: home,
      FLEET_ENV_FILE: join(home, "none.env"),
      FLEET_TOKEN: tok,
      FLEET_PROVIDER: "faux",
      FLEET_START_DIRS: work,
      FLEET_DEVICE_NAME: name,
      PATH: `${bin}:${process.env.PATH}`,
    },
    backendDir,
  );
  await waitHttp(`http://127.0.0.1:${port}/healthz`).catch((error) => {
    console.error(child.log());
    throw error;
  });
  return child;
}
const stop = (child) =>
  new Promise((done) => {
    if (!child || child.exitCode !== null) return done();
    child.once("exit", done);
    child.kill("SIGKILL");
  });

try {
const tokenA = token(),
  tokenB = token();
const [portA, portB, hubPort] = [await freePort(), await freePort(), await freePort()];
await backend("box-a", portA, tokenA);
let b = await backend("box-b", portB, tokenB);
// Packs are independent archives, not implicitly installed core features.
for (const [path, body, contentType] of [
  ["packs/install", readFileSync(resolve(app, "../../dist/fleet-proactive-ops.zip")), "application/zip"],
  ["packs/fleet-proactive-ops/activate", "{}", "application/json"],
]) {
  const response = await fetch(`http://127.0.0.1:${portB}/v1/${path}`, {
    method: "POST", headers: { authorization: `Bearer ${tokenB}`, "content-type": contentType }, body,
  });
  if (!response.ok) throw Error(`Proactive fixture setup failed: ${await response.text()}`);
}
// Install a genuine multi-panel pack archive; exercise registry/module loading, not DOM clones.
const stressPack = join(tmp, "stress-pack");
mkdirSync(join(stressPack, "ui"), { recursive: true });
const stressPanels = Array.from({ length: 24 }, (_, i) => ({
  id: `stress-${i}`, title: `Stress panel ${i} with a deliberately long discoverable label`,
  description: "Responsive navigation fixture", element: "fleet-stress-panel",
}));
writeFileSync(join(stressPack, "fleet-pack.json"), JSON.stringify({
  schemaVersion: 1, compatibility: { sdk: 1, fleetApi: { min: 1, max: 1 }, piDurable: ">=1.6.0 <1.7.0" },
  id: "fleet-ui-stress", version: "1.0.0", title: "UI stress fixture", description: "Real panel registry stress",
  activation: "core", access: [], runtime: { uiEntry: "ui/index.js" }, components: { extensions: [], tools: [], jobs: [], triggers: [], ui: stressPanels },
}));
writeFileSync(join(stressPack, "ui/index.js"), `
class StressPanel extends HTMLElement { connectedCallback() { this.textContent = "Real stress panel loaded"; } }
customElements.define("fleet-stress-panel", StressPanel);
export const panels = ${JSON.stringify(Object.fromEntries(stressPanels.map(p => [p.id, p.element])))};
`);
// Minimal stored ZIP keeps the fixture independent of host/container zip binaries.
const records = [], directory = [];
let zipOffset = 0;
for (const name of ["fleet-pack.json", "ui/index.js"]) {
  const data = readFileSync(join(stressPack, name)), filename = Buffer.from(name);
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  crc = (crc ^ 0xffffffff) >>> 0;
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(filename.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(filename.length, 28); central.writeUInt32LE(zipOffset, 42);
  records.push(local, filename, data); directory.push(central, filename); zipOffset += local.length + filename.length + data.length;
}
const centralBytes = Buffer.concat(directory), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50); end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(zipOffset, 16);
writeFileSync(join(tmp, "stress.zip"), Buffer.concat([...records, centralBytes, end]));
for (const [path, body, type] of [
  ["packs/install", readFileSync(join(tmp, "stress.zip")), "application/zip"],
  ["packs/fleet-ui-stress/activate", "{}", "application/json"],
]) {
  const response = await fetch(`http://127.0.0.1:${portB}/v1/${path}`, {
    method: "POST", headers: { authorization: `Bearer ${tokenB}`, "content-type": type }, body,
  });
  if (!response.ok) throw Error(`Stress pack setup failed: ${await response.text()}`);
}
writeFileSync(
  join(tmp, "fleet-network.yaml"),
  `devices:\n  box-a:\n    kind: url\n    url: http://127.0.0.1:${portA}\n    token_env: TOKEN_A\n` +
    `  box-b:\n    kind: url\n    url: http://127.0.0.1:${portB}\n    token_env: TOKEN_B\n`,
);
mkdirSync(join(tmp, "hub"));
const hub = run(
  [resolve(app, "apps/fleet-web-hub/src/main.ts"), "--port", String(hubPort)],
  // box-b starts with a wrong token: device setup happens in the terminal, not in the UI.
  {
    FLEET_HOME: join(tmp, "hub"),
    FLEET_NETWORK_FILE: join(tmp, "fleet-network.yaml"),
    TOKEN_A: tokenA,
    TOKEN_B: "w".repeat(40),
  },
  app,
);
const base = `http://localhost:${hubPort}`;
await waitHttp(`${base}/api/network`);

if (process.env.FLEET_DEVICE_FIXTURE === "1") {
  try {
    const child = run([resolve(app, "tests/device-ui.mjs")], { FLEET_DISPOSABLE_UI: "1", FLEET_URL: base, FLEET_DEVICE: "box-a" }, app);
    child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
    const code = await new Promise(resolve => child.once("close", resolve));
    if (code !== 0) throw Error(`Device fixture failed: ${code}`);
  } catch (error) {
    await close();
    throw error;
  }
  // The device fixture supplements, rather than replaces, the network suite.
  // Keep the disposable hub alive for unread lifecycle and sidebar assertions.
}
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chrome" }), headless: !process.env.HEADED });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const errors = [];
const watch = (p) => p.on("pageerror", (e) => errors.push(e.message));
let page = await context.newPage();
watch(page);
const pass = (msg) => console.log(`PASS ${msg}`);
const row = (key) => page.locator(`.tree-row[data-key="${key}"]`);
const composer = () => page.getByLabel("Message your agent");
async function send(text, mode = "followUp") {
  await page.getByLabel("When busy").selectOption(mode);
  await composer().fill(text);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
}
const chat = () => page.getByTestId("chat");
/** Register a device with fleet-sdk against the test hub's registry. */
async function register(id, tok) {
  const tokenFile = join(tmp, `${id}.token`);
  writeFileSync(tokenFile, tok, { mode: 0o600 });
  const child = run(
    [resolve(app, "../fleet-sdk/scripts/net.ts"), "register", id, "--token-file", tokenFile],
    { FLEET_HOME: join(tmp, "hub"), FLEET_NETWORK_FILE: join(tmp, "fleet-network.yaml") },
    resolve(app, "../fleet-sdk"),
  );
  const code = await new Promise((done) => child.on("exit", done));
  if (code !== 0) throw Error(`net register ${id} failed:\n${child.log()}`);
}
async function check(id) {
  await row(id).hover();
  await row(id)
    .getByRole("button", { name: `Check ${id}` })
    .click();
}
const tab = (name) => page.getByRole("tab", { name, exact: true }).click();

try {
  await page.goto(base);
  await expect(row("box-a").locator(".dot.on")).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".tree-head .network-device-count")).toContainText("(1 online)");
  pass("config device from fleet-network.yaml is online in the tree");
  // Fresh isolated network has no selected session.
  await expect(page.locator(".tree-row.session.sel")).toHaveCount(0);
  await page.getByRole("button", { name: "Create new session or agent", exact: true }).click();
  await expect(page.locator(".creation-menu button").filter({ hasText: "New Agent" })).toBeDisabled();
  await expect(page.locator(".creation-menu button").filter({ hasText: "New Session" })).toBeEnabled();
  await page.keyboard.press("Escape");

  // No device configuration in the UI: box-b is declared in the YAML with a wrong token.
  await expect(page.getByRole("button", { name: "Add device" })).toHaveCount(0);
  await expect(row("box-b").locator(".dot.err")).toBeVisible({ timeout: 15000 });
  await expect(row("box-b")).toContainText("token rejected");
  await register("box-b", tokenB);
  await check("box-b");
  await expect(row("box-b").locator(".dot.on")).toBeVisible({ timeout: 15000 });
  pass("YAML device with a bad token: unauthorized, fixed with net register + check");

  // A real unavailable exe.dev provider fails asynchronously; a fresh submission
  // must remain possible, with its own operation rather than stale success UI.
  await page.getByRole("button", { name: "Manage devices", exact: true }).click();
  await page.locator(".management-action-grid").getByRole("button").filter({ hasText: "Provision" }).click();
  const provisionSection = page.locator(".management-card").filter({ has: page.getByRole("heading", { name: "Provision a device", exact: true }) });
  for (const id of ["unavailable-provider-first", "unavailable-provider-retry"]) {
    await provisionSection.locator('select[name="kind"]').selectOption("exe-dev");
    await provisionSection.locator('input[name="id"]').fill(id);
    await provisionSection.getByRole("button", { name: "Provision device", exact: true }).click();
    await expect(provisionSection.getByRole("status")).toContainText(`${id}: failed`, { timeout: 60000 });
    await expect(provisionSection.getByRole("button", { name: "Provision device", exact: true })).toBeEnabled();
  }
  await page.getByRole("button", { name: "Close device management" }).click();
  pass("real provisioning provider failure and fresh-operation retry feedback");

  // New session on box-b through the directory browser.
  await page.getByRole("button", { name: "Create new session or agent", exact: true }).click();
  await page.locator(".creation-menu button").filter({ hasText: "New Session" }).click();
  await page.getByLabel("Device", { exact: true }).selectOption("box-b");
  await page.getByLabel("Session name").fill("UI on B");
  await page.getByRole("option", { name: "project-alpha" }).click();
  await expect(page.getByLabel("Working directory", { exact: true })).toHaveValue(/project-alpha$/);
  await page.getByRole("button", { name: "Create session", exact: true }).click();
  await expect(page.locator(".device-chip")).toHaveText("box-b");
  await expect(page.getByText("A conversation with continuity.")).toBeVisible();
  await expect(page.locator(".tree-row.session").filter({ hasText: "UI on B" })).toBeVisible();
  pass("session created on box-b via the dir browser and selected");

  // Selection must not mutate expansion, on desktop or narrow mobile layouts.
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const sessionRow = page.locator('.tree-row.session').filter({ hasText: 'UI on B' });
    if (width < 760) await page.getByLabel('Toggle network', { exact: true }).click();
    for (const expanded of ['false', 'true']) {
      if (await sessionRow.getAttribute('aria-expanded') !== expanded)
        await sessionRow.locator('.chev').click();
      await sessionRow.click();
      await expect(sessionRow).toHaveAttribute('aria-expanded', expanded);
      if (width < 760) await page.getByLabel('Toggle network', { exact: true }).click();
      await page.getByRole('tree', { name: 'Devices, sessions and agents' }).focus();
      await page.keyboard.press('Enter');
      if (width < 760) await page.getByLabel('Toggle network', { exact: true }).click();
      await expect(sessionRow).toHaveAttribute('aria-expanded', expanded);
    }
    await page.getByRole('tree', { name: 'Devices, sessions and agents' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(sessionRow).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('ArrowRight');
    await expect(sessionRow).toHaveAttribute('aria-expanded', 'true');
  }
  await page.getByLabel('Toggle network', { exact: true }).click();
  await page.setViewportSize({ width: 1600, height: 1000 });

  await page.locator('.tree-row.session').filter({ hasText: 'UI on B' }).click();
  await page.keyboard.press('Escape');
  pass("session selection and explicit keyboard expansion on desktop/mobile");
  // Exercise native cards inside the real application shell (only input API is mocked).
  let inputPolls = 0;
  await page.route('**/*operator-inputs**', async route => {
    inputPolls++;
    await sleep(inputPolls % 2 ? 150 : 700);
    await route.fulfill({json: [
      {id:'shell-text',state:'pending',agentId:'1',title:'Shell request',prompt:'Long prompt '.repeat(80)},
      {id:'shell-choice',state:'pending',agentId:'1',title:'Shell choices',prompt:'Choose',choices:['Long choice '.repeat(30),'Decline']},
    ]});
  });
  await page.locator('.operator-input-card').first().waitFor({timeout:15000});
  const shellDraft = page.getByRole('textbox',{name:'Reply',exact:true});
  await shellDraft.fill('ordinary shell draft');
  for (const width of [390,1440]) {
    await page.setViewportSize({width,height:1000});
    await shellDraft.focus();
    const geometry = () => page.locator('.operator-input-card, .composer').evaluateAll(nodes=>nodes.map(n=>{const b=n.getBoundingClientRect();return [b.x,b.width,b.y,b.height]}));
    const before = await geometry();
    expect(before.length).toBe(3);
    expect(before[0].slice(0,2)).toEqual(before[2].slice(0,2));
    for(let sample=0;sample<90;sample++) {
      await sleep(100);
      expect(await geometry()).toEqual(before);
    }
    expect(await shellDraft.inputValue()).toBe('ordinary shell draft');
    expect(await shellDraft.evaluate(n=>n===document.activeElement)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
    await page.screenshot({path:`test-results/operator-input/shell-${width}.png`,fullPage:true});
  }
  expect(inputPolls).toBeGreaterThan(4);
  // Drain delayed polling handlers before removing their interception; otherwise
  // Playwright falls through the request while its fixture still calls fulfill.

  await page.unrouteAll({ behavior: 'wait' });
  await page.setViewportSize({width:1600,height:1000});
  pass('native operator cards align and remain stable in actual desktop/mobile application shell');

  await tab("Proactive Ops");
  await expect(page.getByRole("button", { name: "Activate automation", exact: true })).toBeVisible();
  await expect(page.getByText("No demo log entries yet.")).toBeVisible();
  const selectedTab = page.getByRole("tab", { name: "Proactive Ops", exact: true });
  await selectedTab.focus();
  for (const key of ["Home", "ArrowRight", "End", "ArrowLeft"]) {
    await page.keyboard.press(key);
    await expect(page.locator('[role="tab"]:focus')).toHaveAttribute("aria-selected", "true");
    await expect(selectedTab.locator('..').locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
  }
  await tab("Proactive Ops");
  expect(await page.getByRole("tab").count()).toBeGreaterThanOrEqual(24);
  for (const panel of stressPanels) {
    await tab(panel.title);
    await expect(page.getByText("Real stress panel loaded", { exact: true })).toBeVisible();
  }
  await tab("Proactive Ops");
  pass("24 real installed long-label pack panels load and remain reachable");
  pass("installed pack panel and roving keyboard tab navigation");
  await page.getByRole("button", { name: "Open Ops manager agent" }).click();
  await expect(page.locator(".tree-row.agent").filter({ hasText: "Proactive Ops Desk" })).toBeVisible();
  await send("Respond with OPS_DESK_CHAT_TEST.");
  await expect(chat().locator(".markdown").filter({ hasText: "OPS_DESK_CHAT_TEST" })).toBeVisible({ timeout: 15000 });
  await page.locator(".tree-row.agent").filter({ hasText: "main" }).first().click();
  pass("Ops Desk opens a normal sidebar agent and streams in the main chat");
  // Complete a real reply while another conversation is selected; never inject store state.
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    if (width <= 760) await page.getByRole("button", { name: "Toggle network" }).click();
    const ops = page.locator(".tree-row.agent").filter({ hasText: "Proactive Ops Desk" });
    await ops.click();
    await send(`unread lifecycle ${width}`);
    if (width <= 760) await page.getByRole("button", { name: "Toggle network" }).click();
    await page.locator(".tree-row.agent").filter({ hasText: "main" }).first().click();
    if (width <= 760) await page.getByRole("button", { name: "Toggle network" }).click();
    const badge = ops.getByRole("img", { name: "Unread completed reply", exact: true });
    await expect(badge).toBeVisible({ timeout: 15000 });
    await expect(page.locator(".tree-row.agent").filter({ hasText: "main" }).first().getByRole("img", { name: "Unread completed reply", exact: true })).toHaveCount(0);
    await page.waitForTimeout(1200);
    await expect(badge).toBeVisible();
    // Pending operator input suppresses an existing unread completion without
    // consuming it. Exercise the real polling/row rendering on both viewports.
    const opsKey = await ops.getAttribute("data-key");
    const [, , opsSession, , opsAgent] = opsKey.split("/");
    await page.route("**/operator-inputs**", route => {
      const url = decodeURIComponent(route.request().url());
      return route.fulfill({ json: url.includes(`/sessions/${opsSession}/`)
        ? [{ id: "unread-attention", agentId: opsAgent, title: "Reply required", prompt: "Continue?", state: "pending" }] : [] });
    });
    await expect(ops).toHaveClass(/needsInput/);
    await expect(badge).toHaveCount(0);
    await page.unrouteAll({ behavior: "wait" });
    await expect(ops).not.toHaveClass(/needsInput/);
    await expect(badge).toBeVisible();
    await ops.click();
    await expect(badge).toHaveCount(0);
    if (width <= 760) await page.getByRole("button", { name: "Toggle network" }).click();
    await page.locator(".tree-row.agent").filter({ hasText: "main" }).first().click();
    await expect(badge).toHaveCount(0);
  }
  if (await page.locator(".network-sidebar.open").count()) await page.getByRole("button", { name: "Toggle network" }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Closing the mobile drawer also collapses the desktop sidebar. Restore it
  // before asserting rendered working indicators (attached rows can be hidden).
  if (await page.locator(".network-sidebar.collapsed").count()) {
    await page.getByRole("button", { name: "Toggle network" }).click();
  }
  await expect(page.locator(".tree-row.agent.sel")).toBeVisible();
  pass("desktop/mobile unread completion persists on correct agent and clears on view");

  await tab("Session");

  await send("hello there");
  await expect(chat().locator(".markdown").filter({ hasText: "Echo: hello there" })).toBeVisible();
  await send("!echo TOOL_OK");
  await expect(chat().locator(".tool-call").filter({ hasText: "bash" }).last()).toContainText(
    "Done",
    { timeout: 15000 },
  );
  await expect(chat().getByText("Tool finished: TOOL_OK")).toBeVisible();
  pass("streamed turns: text reply and a bash tool round");

  // Busy: queue + withdraw, reject-if-busy, steer, Escape interrupt.
  await send("!sleep 6");
  const interrupt = page.getByRole("button", { name: "Abort", exact: true });
  await expect(interrupt).toBeEnabled({ timeout: 10000 });
  const workingRow = page.locator(".tree-row.agent.sel");
  // Working remains visible even when row actions are exposed by hover/focus.
  await workingRow.hover();
  await expect(workingRow.locator('[title="Working"]')).toBeVisible();
  await expect(workingRow.getByRole("img", { name: "Unread completed reply", exact: true })).toHaveCount(0);
  await send("queued one");
  await expect(page.locator(".queue")).toContainText("Queued: queued one");
  await page
    .locator(".queue")
    .getByRole("button", { name: /Withdraw submission/ })
    .click();
  await expect(page.locator(".queue")).toHaveCount(0);
  await send("do not admit", "reject");
  await expect(page.locator(".error-banner")).toContainText(/busy/i);
  await page.getByRole("button", { name: "Dismiss error" }).click();
  await send("steer this", "steer");
  await expect(chat().locator(".markdown").filter({ hasText: "Echo: steer this" })).toBeVisible({
    timeout: 20000,
  });
  await expect(chat().getByText("queued one")).toHaveCount(0);
  pass("follow-up withdraw, reject-if-busy, steer after the tool round");
  await send("!sleep 30");
  await expect(interrupt).toBeEnabled({ timeout: 10000 });
  await page.setViewportSize({ width: 360, height: 460 });
  const modelShortcut = page.locator('.mini-model');
  if (!await modelShortcut.isVisible()) await page.getByRole('button', {name: 'Collapse inspector'}).click();
  await composer().fill('Unsent toolbar probe');
  // Stress the rendered label independently of the installed provider catalog.
  const label = modelShortcut.locator('span');
  const originalLabel = await label.textContent();
  await label.evaluate(el => { el.textContent = 'Long-provider-model-identifier-'.repeat(8); });
  for (const control of [page.getByRole('button', {name: 'Open Session context and usage'}), modelShortcut,
    page.getByLabel('When busy'), page.getByRole('button', {name: 'Send message'}), interrupt]) {
    await expect(control).toBeInViewport({ratio: 1});
    await control.click({trial: true}); // hit test without submitting or interrupting
  }
  async function expectSendPair() {
    const [mode, send, toolbar] = await Promise.all(['.queue-mode', '.composer-toolbar .send', '.composer-toolbar'].map(s => page.locator(s).boundingBox()));
    expect(Math.abs(mode.y + mode.height / 2 - send.y - send.height / 2)).toBeLessThan(1);
    expect(send.x - mode.x - mode.width).toBeCloseTo(page.viewportSize().width <= 760 ? 3 : 6, 0);
    const padding = await page.locator('.composer-toolbar').evaluate(el => parseFloat(getComputedStyle(el).paddingRight));
    expect(toolbar.x + toolbar.width - send.x - send.width).toBeCloseTo(padding, 0);
  }
  await expectSendPair();
  await label.evaluate((el, text) => { el.textContent = text; }, originalLabel);
  await composer().fill('');
  await page.getByLabel('Toggle network', { exact: true }).click();
  await page.setViewportSize({ width: 1600, height: 1000 });
  pass('360x460 active toolbar: all five controls fully visible and actionable with long label');
  await page.locator("body").press("Escape");
  await expect(interrupt).toHaveCount(0, { timeout: 15000 });
  pass("Escape interrupts foreground work");

  // Fork at the first assistant entry with a name.
  const firstAgent = chat().locator(".entry.pi-assistant").first();
  await firstAgent.getByRole("button", { name: /Fork at entry/ }).click();
  await page.getByLabel("Fork name").fill("Alt path");
  await page.getByRole("button", { name: "Create fork", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Conversation lineage" }).locator('[aria-current="page"]'),
  ).toContainText("Alt path");
  await expect(page.locator(".tree-row.agent.sel")).toContainText("Alt path");
  await expect(chat().locator(".markdown").filter({ hasText: "Echo: hello there" })).toBeVisible();
  await expect(chat().getByText("Tool finished: TOOL_OK")).toHaveCount(0);
  pass("fork at an entry: lineage breadcrumb, tree row, truncated history");
  await page.getByRole("button", { name: "Browse conversations" }).click();
  await page.locator(".conversation-choice").filter({ hasText: "Main" }).first().click();
  await expect(
    page.getByRole("navigation", { name: "Conversation lineage" }).locator('[aria-current="page"]'),
  ).toContainText("Main");
  pass("roots & forks picker switches agents");

  // Rename session (inspector) and agent (header).
  await page.getByRole("button", { name: "Rename session", exact: true }).click();
  await page.getByLabel("Session name").fill("Renamed B");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.locator(".tree-row.session").filter({ hasText: "Renamed B" })).toBeVisible();
  await page.getByRole("button", { name: "Rename agent", exact: true }).click();
  await page.getByLabel("Agent name").fill("Lead");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.locator(".tree-row.agent.sel")).toContainText("Lead");
  pass("rename session and agent");

  // Model picker, thinking level, instructions; they persist on the device.
  await page.locator(".model-button").click();
  await page.getByLabel("Search models").fill("echo");
  await page.locator(".model-list button").filter({ hasText: "Faux Echo" }).click();
  await expect(page.locator(".model-modal")).toHaveCount(0);
  await page.getByLabel("Thinking level").selectOption("minimal");
  await expect(page.locator(".toast")).toContainText("Thinking minimal");
  // Core capabilities are not pack switches; optional activation retains its real scope.
  await tab("Extend");
  await expect(page.getByRole("region", { name: "Always-on Fleet core" }).getByRole("switch")).toHaveCount(0);
  await expect(page.locator('.ext-card[data-pack="fleet-workspace"]')).toHaveCount(0);
  const proactivePack = page.locator('.ext-card[data-pack="fleet-proactive-ops"]');
  await expect(proactivePack.getByText("Device-wide", { exact: true })).toBeVisible();
  await expect(proactivePack.getByRole("switch", { name: /device-wide/ })).toHaveCount(1);
  pass("core capabilities stay always on; optional core pack exposes device-wide activation");
  await tab("Tools");
  await expect(page.locator(".tool-row").filter({ has: page.locator("summary strong", { hasText: /^bash$/ }) })).toBeVisible();
  await page.locator(".tool-row summary").filter({ hasText: "start_session" }).click();
  await expect(page.getByLabel("start_session TypeScript definition")).toContainText(
    "function start_session(args: {",
  );
  await expect(page.getByLabel("start_session TypeScript definition")).toContainText("model?: string;");
  pass("model and thinking level saved; tool signatures render");

  // Read only: the tools that write fade out as disabled and leave the agent's requests.
  const toolRow = (name) => page.locator(".tool-row").filter({ has: page.locator("summary strong", { hasText: new RegExp(`^${name}$`) }) });
  await page.getByRole("switch", { name: "Read only" }).click();
  await expect(page.getByRole("switch", { name: "Read only" })).toHaveAttribute("aria-checked", "true");
  await expect(toolRow("bash")).toHaveClass(/disabled/);
  await expect(toolRow("bash")).toContainText("disabled");
  await expect(toolRow("read")).not.toHaveClass(/disabled/);
  await send("!pwd");
  await expect(chat()).toContainText("Tool bash is not available", { timeout: 15000 });
  await page.getByRole("switch", { name: "Read only" }).click();
  await expect(page.getByRole("switch", { name: "Read only" })).toHaveAttribute("aria-checked", "false");
  await expect(toolRow("bash")).not.toHaveClass(/disabled/);
  pass("read only disables the tools that write, then restores them");

  // Safety owns its optional rows; a partial group disables all, rather than silently completing it.
  await tab("Extend");
  const safetyPack = page.locator('.ext-card[data-pack="fleet-agent-safety"]');
  const safetyToggle = safetyPack.getByRole("checkbox", { name: /Fleet Agent Safety/ });
  await expect(safetyPack.locator("[data-extension]")).toHaveCount(2);
  await expect(page.locator('[data-extension="jev-damage-control"]')).toHaveCount(1);
  await expect(page.locator('[data-extension="system-prompts"]')).toHaveCount(1);
  await expect(safetyToggle).toHaveAttribute("aria-checked", "false");
  const jevSwitch = page.getByRole("switch", { name: "Jev damage control" });
  await expect(jevSwitch).toHaveAttribute("aria-checked", "false");
  await jevSwitch.click();
  await expect(jevSwitch).toHaveAttribute("aria-checked", "true");
  await send("!rm -rf nothing-here");
  await expect(chat()).toContainText("jev-damage-control blocked this command", { timeout: 15000 });
  await expect(safetyToggle).toHaveAttribute("aria-checked", "mixed");
  await expect(safetyPack).toContainText("1/2 extensions enabled");
  await safetyToggle.click();
  await expect(jevSwitch).toHaveAttribute("aria-checked", "false");
  await expect(safetyToggle).toHaveAttribute("aria-checked", "false");
  await page.getByRole("switch", { name: "System prompts" }).click();
  await jevSwitch.click();
  await expect(page.getByRole("switch", { name: "System prompts" })).toHaveAttribute("aria-checked", "true");
  await expect(jevSwitch).toHaveAttribute("aria-checked", "true");
  await jevSwitch.click();
  await expect(safetyToggle).toHaveAttribute("aria-checked", "mixed");
  await safetyPack.getByRole("button", { name: "Enable all Fleet Agent Safety extensions" }).click();
  await expect(safetyToggle).toHaveAttribute("aria-checked", "true");
  await expect(jevSwitch).toHaveAttribute("aria-checked", "true");
  await jevSwitch.click();
  await page.getByRole("checkbox", { name: "one_sentence.md" }).check();
  await page.reload();
  await tab("Extend");
  await expect(page.getByRole("switch", { name: "System prompts" })).toHaveAttribute("aria-checked", "true", { timeout: 10000 });
  await expect(page.getByRole("checkbox", { name: "one_sentence.md" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "clear_concise.md" })).toBeChecked();
  await page.getByRole("switch", { name: "System prompts" }).click();
  await expect(page.getByRole("switch", { name: "System prompts" })).toHaveAttribute("aria-checked", "false");
  pass("extensions: jev-damage-control blocks rm -rf while on; both stack; the prompt checklist persists");

  // App State: live controls and the JSON editor with its revision guard.
  await tab("State");
  await tab("Editor");
  await page.getByRole("button", { name: "Increment /counter", exact: true }).click();
  await expect(
    page.getByRole("spinbutton", { name: "Value of /counter", exact: true }),
  ).toHaveValue("1");
  await tab("Raw JSON");
  const json = page.getByLabel("App State JSON");
  const current = JSON.parse(await json.inputValue());
  await json.fill(JSON.stringify({ ...current, goal: "From the JSON editor" }, null, 2));
  await page.getByRole("button", { name: "Save JSON" }).click();
  await expect(page.locator(".toast")).toContainText("Shared App State saved.");
  await tab("Editor");
  await expect(page.getByLabel("Value of /goal")).toHaveValue("From the JSON editor");
  await tab("Raw JSON");
  await json.fill(JSON.stringify({ ...current, goal: "stale edit" }, null, 2));
  await fetch(`${base}/api/devices/box-b/v1/sessions/Renamed B/agents/main/state`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ operation: "increment", path: "/counter", value: 1 }),
  });
  await expect(page.getByText("State changed elsewhere")).toBeVisible();
  await page.getByRole("button", { name: "Load latest" }).click();
  await tab("Editor");
  await expect(
    page.getByRole("spinbutton", { name: "Value of /counter", exact: true }),
  ).toHaveValue("2");
  pass("App State controls, JSON save and the stale-revision guard");

  // Durable jobs: the list in Tasks, run cards in the chat with named phases and their steps, stop, an approval that
  // survives a reload, a run the agent starts with its tool, the task tree, stop all and runtime details.
  await tab("Tasks");
  await expect(page.locator(".job-def")).toHaveCount(3);
  await page.getByRole("button", { name: "Run Workspace snapshot" }).click();
  const snapshot = chat().locator(".job-run").filter({ hasText: "Workspace snapshot" }).first();
  await expect(snapshot).toContainText("Completed", { timeout: 20000 });
  await expect(snapshot.locator(".job-stepper .ph-done")).toHaveCount(4);
  await expect(snapshot.locator(".job-steps code").filter({ hasText: "git status --short" })).toHaveCount(1);
  const sidebarSnapshot = page.locator(".sidebar-job").filter({ hasText: "Workspace snapshot" }).first();
  await expect(sidebarSnapshot).toBeVisible({ timeout: 15000 });
  await expect(sidebarSnapshot.locator('[role="img"]')).toHaveCount(4);
  await expect(sidebarSnapshot.locator(".job-stop")).toHaveCount(0);
  await expect(sidebarSnapshot).toHaveAttribute("role", "treeitem");
  await sidebarSnapshot.locator(".job-link").focus();
  await page.keyboard.press("Enter");
  await expect(snapshot).toBeInViewport();
  await page.getByRole("button", { name: "Run Change watch" }).click();
  const watching = chat().locator(".job-run").filter({ hasText: "Change watch" }).first();
  const sidebarWatch = page.locator(".sidebar-job").filter({ hasText: "Change watch" }).first();
  const runningDot = sidebarWatch.locator("i.running").first();
  await expect(runningDot).toBeVisible({ timeout: 15000 });
  expect(await runningDot.evaluate(el => {
    const s = getComputedStyle(el);
    return [s.backgroundColor, s.animationName, s.animationDuration, s.animationTimingFunction];
  })).toEqual(["rgb(0, 216, 127)", "dpi-pulse", "1.1s", "ease-in-out"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(runningDot).toBeVisible();
  expect(await runningDot.evaluate(el => getComputedStyle(el).animationName)).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await sidebarWatch.locator(".job-link").evaluate(el => getComputedStyle(el).fontSize)).toBe("15px");
  expect((await sidebarWatch.boundingBox()).height).toBe(34);
  await sidebarWatch.getByRole("button", { name: "Stop Change watch", exact: true }).click();
  await expect(watching).toContainText("Stopped", { timeout: 15000 });
  await page.getByRole("button", { name: "Run Release check" }).click();
  const release = chat().locator(".job-run").filter({ hasText: "Release check" }).first();
  await expect(release.getByRole("button", { name: /Approve/ })).toBeVisible({ timeout: 30000 });
  await expect(release.locator(".job-steps .k-tool code").filter({ hasText: "bash" })).toHaveCount(1);
  await page.reload();
  await release.getByRole("button", { name: /Approve/ }).click();
  await expect(release).toContainText("Completed", { timeout: 20000 });
  await send("job: workspace-snapshot");
  const byAgent = chat().locator(".job-run").filter({ hasText: "started by the agent" }).first();
  await expect(byAgent).toContainText("Completed", { timeout: 30000 });
  await expect(byAgent).toContainText("run #2");
  await tab("Tasks");
  await page.getByRole("button", { name: "Run Change watch" }).click();
  await expect(page.locator(".task-row").filter({ hasText: "Change watch #2" })).toBeVisible({ timeout: 10000 });
  await page.getByRole("button", { name: "Stop all" }).click();
  await expect(page.locator(".task-row")).toHaveCount(0, { timeout: 15000 });
  await page.locator("summary").filter({ hasText: "Runtime details" }).click();
  await expect(page.locator("summary").filter({ hasText: "Recovery inspection" })).toBeVisible();
  await expect(
    page
      .locator(".tasks-panel details.raw details.raw summary")
      .filter({ hasText: /#\d+/ })
      .first(),
  ).toBeVisible({ timeout: 10000 });
  // A transcript can arrive much later than the sidebar. Navigation must not expire.
  const revealRow = page.locator(".sidebar-job").filter({ hasText: "Workspace snapshot" }).first();
  await expect(revealRow).toBeVisible();
  await page.evaluate(() => {
    window.__revealedRuns = [];
    window.__originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (...args) {
      if (this.dataset.jobRun) window.__revealedRuns.push(this.dataset.jobRun);
      return window.__originalScrollIntoView.apply(this, args);
    };
    document.querySelectorAll("[data-job-run]").forEach(el => {
      el.dataset.delayedRun = el.dataset.jobRun;
      delete el.dataset.jobRun;
    });
  });
  await revealRow.locator(".job-link").click();
  await page.waitForTimeout(7100);
  await page.evaluate(() => document.querySelectorAll("[data-delayed-run]").forEach(el => {
    el.dataset.jobRun = el.dataset.delayedRun;
    delete el.dataset.delayedRun;
  }));
  await expect.poll(() => page.evaluate(() => window.__revealedRuns.length)).toBeGreaterThan(0);
  // Reconnect/render delays beyond ten seconds must still reveal the card.
  await page.evaluate(() => {
    window.__revealedRuns = [];
    document.querySelectorAll("[data-job-run]").forEach(el => {
      el.dataset.delayedRun = el.dataset.jobRun;
      delete el.dataset.jobRun;
    });
  });
  await revealRow.locator(".job-link").click();
  await page.waitForTimeout(10400);
  await page.evaluate(() => document.querySelectorAll("[data-delayed-run]").forEach(el => {
    el.dataset.jobRun = el.dataset.delayedRun;
    delete el.dataset.delayedRun;
  }));
  await expect.poll(() => page.evaluate(() => window.__revealedRuns.length)).toBeGreaterThan(0);
  // A newer job selection supersedes an outstanding reveal of another run.
  await page.evaluate(() => {
    window.__revealedRuns = [];
    document.querySelectorAll("[data-job-run]").forEach(el => {
      el.dataset.delayedRun = el.dataset.jobRun;
      delete el.dataset.jobRun;
    });
  });
  await revealRow.locator(".job-link").click();
  const releaseRow = page.locator(".sidebar-job").filter({ hasText: "Release check" }).first();
  await releaseRow.locator(".job-link").click();
  const releaseId = await release.getAttribute("data-delayed-run");
  await page.evaluate(() => document.querySelectorAll("[data-delayed-run]").forEach(el => {
    el.dataset.jobRun = el.dataset.delayedRun;
    delete el.dataset.delayedRun;
  }));
  await expect.poll(() => page.evaluate(() => window.__revealedRuns.length)).toBeGreaterThan(0);
  await page.waitForTimeout(350);
  expect(await page.evaluate(() => window.__revealedRuns)).toEqual([releaseId]);
  const jobLinks = page.locator('[role="tree"] .job-link');
  await jobLinks.first().focus();
  await page.keyboard.press("ArrowLeft");
  const ownerRow = page.locator('.tree-row.focus');
  await expect(ownerRow).toHaveCount(1);
  const ownerKey = await ownerRow.getAttribute('data-key');
  await page.keyboard.press("ArrowLeft");
  await expect(ownerRow).toHaveAttribute('aria-expanded', 'false');
  await expect(revealRow).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(ownerRow).toHaveAttribute('aria-expanded', 'true');
  await expect(revealRow).toBeVisible();
  const visibleRows = await page.locator('[role="tree"] .tree-row, [role="tree"] .sidebar-job').count();
  for (let i = 0; i < visibleRows && !await jobLinks.first().evaluate(el => el === document.activeElement); i++) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(jobLinks.first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator('.tree-row.focus')).toHaveAttribute('data-key', ownerKey);
  // Navigate to another device/session while a reveal is pending, then
  // immediately choose the original job. The newest owner must win.
  await page.getByRole("button", { name: "Create new session or agent", exact: true }).click();
  await page.locator(".creation-menu button").filter({ hasText: "New Session" }).click();
  await page.getByLabel("Device", { exact: true }).selectOption("box-a");
  await page.getByLabel("Session name").fill("Job navigation A");
  await page.getByRole("button", { name: "Create session", exact: true }).click();
  await expect(page.locator(".device-chip")).toHaveText("box-a");
  await revealRow.locator(".job-link").click();
  await expect(page.locator(".device-chip")).toHaveText("box-b");
  await expect.poll(() => page.evaluate(() => window.__revealedRuns.length)).toBeGreaterThan(1);
  // Unmounting the sidebar must cancel an outstanding reveal, even if the
  // same run card becomes available after the sidebar is mounted again.
  await page.evaluate(() => {
    window.__revealedRuns = [];
    document.querySelectorAll("[data-job-run]").forEach(el => {
      el.dataset.delayedRun = el.dataset.jobRun;
      delete el.dataset.jobRun;
    });
  });
  await revealRow.locator(".job-link").click();
  await page.getByRole("button", { name: "Collapse network" }).click();
  await page.getByRole("button", { name: "Expand network" }).click();
  await page.evaluate(() => document.querySelectorAll("[data-delayed-run]").forEach(el => {
    el.dataset.jobRun = el.dataset.delayedRun;
    delete el.dataset.delayedRun;
  }));
  await page.waitForTimeout(350);
  expect(await page.evaluate(() => window.__revealedRuns)).toEqual([]);
  await page.evaluate(() => { Element.prototype.scrollIntoView = window.__originalScrollIntoView; });
  pass("durable jobs: run cards with phases and steps, stop, approval across reload, agent run, task tree, stop all");

  // Archive is presentation-only: history remains available in the transcript,
  // but live job rows and activity must not leak into the archive tree.
  const archivedJobOwner = page.locator(".tree-row.agent.sel");
  const archivedJobKey = await archivedJobOwner.getAttribute("data-key");
  await archivedJobOwner.hover();
  await archivedJobOwner.getByRole("button", { name: /Archive agent/ }).click();
  await page.locator(".modal").getByRole("button", { name: "Archive agent", exact: true }).click();
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 900 });
    const toggle = page.getByRole("button", { name: "Show archived agents", exact: true });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(toggle).toHaveAttribute("title", "Show archived agents");
    await expect(toggle).toHaveText("");
    expect(await toggle.evaluate(el => el.nextElementSibling?.getAttribute("aria-label"))).toBe("Manage devices");
    await toggle.click();
    const activeToggle = page.getByRole("button", { name: "Show active agents", exact: true });
    await expect(activeToggle).toHaveAttribute("aria-pressed", "true");
    await expect(activeToggle).toHaveAttribute("title", "Show active agents");
    const sessions = await page.locator(".tree-row.session").count();
    await expect(page.locator(".tree-head")).toContainText(`Archive (${sessions} sessions)`);
    await expect(page.locator(".network-device-count")).toHaveCount(0);
    await expect(page.locator(`.tree-row[data-key="${archivedJobKey}"]`)).toBeVisible();
    await expect(page.locator(".tree-row .bg-count, .tree-row .dot.work, .tree-row.needsInput, .tree-row [aria-label='Unread completed reply'], .job-link")).toHaveCount(0);
    await activeToggle.click();
    await expect(page.locator(".tree-head")).toContainText("NETWORK");
    await expect(page.locator(".network-device-count")).toContainText("online");
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByRole("button", { name: "Show archived agents", exact: true }).click();
  const restoredOwner = page.locator(`.tree-row[data-key="${archivedJobKey}"]`);
  await restoredOwner.hover();
  await restoredOwner.getByRole("button", { name: /Unarchive agent/ }).click();
  await page.getByRole("button", { name: "Show active agents", exact: true }).click();
  await expect(restoredOwner).toBeVisible();
  // Archiving clears the selected owner. Unarchiving restores the row, not
  // selection: explicitly restore it before the private-input fixture reload.
  await restoredOwner.click();
  await expect(restoredOwner).toHaveClass(/\bsel\b/);
  await expect(page.locator(".device-chip")).toHaveText("box-b");
  pass("archive presentation: accessible toggle, session count, hidden live details, desktop/narrow switching");

  // Controlled network fixtures exercise actual private form rendering and draft isolation.
  const inputs = [
    { id: "ui-first", agentId: "1", title: "First private request", prompt: "First private prompt", state: "pending" },
    { id: "ui-second", agentId: "1", title: "Second private request", prompt: "Second private prompt", state: "pending", secret: true },
    { id: "ui-other", agentId: "999", title: "Hidden private request", prompt: "Never render this prompt", state: "pending" },
  ];
  let privateOwnerUrl;
  let inputOffline = false;
  await page.route("**/operator-inputs**", async route => {
    if (inputOffline) { await route.abort(); return; }
    const url = decodeURIComponent(route.request().url());
    if (!privateOwnerUrl && url.includes("/devices/box-b/")) privateOwnerUrl = url.split("/operator-inputs")[0];
    if (url.split("/operator-inputs")[0] !== privateOwnerUrl) {
      await route.fulfill({ json: [{ id: "foreign-private", agentId: "1", title: "Foreign private request", prompt: "Never render foreign session prompt", state: "pending" }] });
      return;
    }
    const id = /operator-inputs\/([^/]+)\/(?:reply|cancel)/.exec(url)?.[1];
    if (id) {
      inputs.splice(inputs.findIndex(r => r.id === id), 1);
      await route.fulfill({ json: { ok: true } });
    } else await route.fulfill({ json: inputs });
  });
  await page.reload();
  const cards = page.locator(".operator-input-card");
  await expect(cards).toHaveCount(2, { timeout: 15000 });
  await expect(page.getByText("Never render foreign session prompt", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Never render this prompt", { exact: true })).toHaveCount(0);
  await expect(page.locator(".input-pill").filter({ hasText: "999" })).toBeVisible();
  inputOffline = true;
  await expect(page.locator(".input-pill").filter({ hasText: "999" })).toHaveCount(0, { timeout: 15000 });
  inputOffline = false;
  await expect(page.locator(".input-pill").filter({ hasText: "999" })).toBeVisible({ timeout: 15000 });
  await cards.nth(0).getByRole("textbox").fill("first answer");
  await cards.nth(1).getByLabel("Secret reply", { exact: true }).fill("second draft");
  await stop(b);
  await expect(row("box-b").locator(".dot.off")).toBeVisible({ timeout: 20000 });
  await expect(cards).toHaveCount(0);
  b = await backend("box-b", portB, tokenB);
  await expect(row("box-b").locator(".dot.on")).toBeVisible({ timeout: 40000 });
  await expect(cards).toHaveCount(2, { timeout: 15000 });
  await expect(cards.nth(1).getByLabel("Secret reply", { exact: true })).toHaveValue("");
  await cards.nth(0).getByRole("textbox").fill("first answer");
  await cards.nth(1).getByLabel("Secret reply", { exact: true }).fill("second draft");
  await cards.nth(0).getByRole("button", { name: "Send reply" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.getByLabel("Secret reply", { exact: true })).toHaveValue("second draft");
  await cards.getByRole("button", { name: "Cancel request" }).click();
  await expect(cards).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  pass("operator input: private ownership, attention pill, independent secret draft, reply and cancel resolution (network fixtures)");

  // Context bar: the auto-compaction marker moves with the keyboard and the session keeps it.
  await tab("Session");
  const autoMarker = page.getByRole("slider", { name: "Automatic compaction starts at" });
  await expect(autoMarker).toHaveAttribute("aria-valuenow", "78848");
  await autoMarker.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(autoMarker).toContainText("Auto-compact at 77.8k");
  await page.reload();
  await expect(page.getByRole("slider", { name: "Automatic compaction starts at" })).toHaveAttribute(
    "aria-valuenow",
    "77824",
    { timeout: 10000 },
  );
  await page.getByRole("button", { name: "Details" }).click();
  const details = page.getByRole("dialog", { name: "Context compaction" });
  await expect(details.getByRole("checkbox", { name: "Automatic compaction" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  pass("context bar: compaction markers save per session; Details opens the compaction settings");

  // Commands are discoverable without pinning the total as new capabilities ship.
  await composer().fill("/");
  const commands = page.getByRole("listbox", { name: "Slash commands" });
  await expect(commands.getByRole("option", { name: /\/continue/ })).toBeVisible();
  await expect(commands.getByRole("option", { name: /\/max-turns/ })).toBeVisible();
  await composer().fill("/max-turns 1");
  await composer().press("Enter");
  await expect(page.getByLabel("Maximum tool rounds per run")).toHaveValue("1");
  await send("!echo TURN_LIMIT_SMOKE");
  await expect(chat().getByText("Run stopped: turn limit", { exact: true })).toBeVisible({ timeout: 15000 });
  const userEntries = await chat().locator(".entry.pi-user").count();
  await chat().getByRole("button", { name: "Continue without a new message" }).click();
  await expect(chat().getByText("Tool finished: TURN_LIMIT_SMOKE", { exact: true })).toBeVisible({ timeout: 15000 });
  expect(await chat().locator(".entry.pi-user").count()).toBe(userEntries);
  await composer().fill("/max-turns off");
  await composer().press("Enter");
  await expect(page.getByLabel("Maximum tool rounds per run")).toHaveValue("");
  pass("turn limit exposes an unanswered run; Continue finishes without another user message");
  // A click proves the menu is on screen: a clipped option cannot receive the pointer.
  await composer().fill("/ta");
  await page.getByRole("option", { name: /\/tasks/ }).click();
  await expect(page.getByRole("tab", { name: "Tasks", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(composer()).toHaveValue("");
  await composer().fill("/compact");
  await composer().press("Enter");
  await expect(page.locator(".toast")).toContainText("Compaction requested");
  await composer().fill("/reset Carry on from the handoff.");
  await composer().press("Enter");
  await expect(
    chat()
      .getByText(/New context started|Carry on from the handoff/)
      .first(),
  ).toBeVisible({ timeout: 15000 });
  await expect(chat().locator(".markdown").filter({ hasText: "Echo: hello there" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "History" })).toHaveCount(0);
  pass("slash commands: menu, /tasks, /compact, /reset with a handoff note");

  // Session tab usage; implementation details (storage paths) have no tab.
  await tab("Session");
  await expect(page.locator(".usage-breakdown")).toBeVisible();
  await expect(page.getByLabel("Thinking level")).toHaveValue("minimal");
  await expect(page.getByRole("tab", { name: "Storage" })).toHaveCount(0);
  pass("usage table, no storage tab");

  // Every creation must finish and select a distinct agent before the next click.
  const createHeaderAgent = async () => {
    const selected = page.locator(".tree-row.agent.sel");
    const previous = await selected.getAttribute("data-key");
    await page.getByRole("button", { name: "Create new session or agent", exact: true }).click();
    const action = page.locator(".creation-menu button").filter({ hasText: "New Agent" });
    await expect(action).toBeEnabled();
    await action.click();
    await expect(page.locator(".creation-menu")).toHaveCount(0);
    await expect(selected).not.toHaveAttribute("data-key", previous);
    await expect(page.getByText("A conversation with continuity.")).toBeVisible();
  };
  await createHeaderAgent();
  pass("new agent in the session");

  // Real API-created siblings stress the tree rather than synthetic DOM clones.
  for (let i = 0; i < 20; i++) await createHeaderAgent();
  expect(await page.locator(".tree-row.agent").count()).toBeGreaterThanOrEqual(20);
  pass("twenty real sibling agents preserve selection and tree rendering");

  await page.getByRole("button", { name: "Rename agent", exact: true }).click();
  await page.getByLabel("Agent name").fill("Long agent name ".repeat(30));
  await page.getByRole("button", { name: "Save name" }).click();
  await send("Long message stress ".repeat(250));
  await expect(chat().locator(".markdown").last()).toContainText("Long message stress");

  for (let i = 0; i < 12; i++) {
    await send(`delegate: Child ${i} long nested label ${"stress ".repeat(10)}`);
    await expect(chat().locator(".entry.pi-assistant").last()).toContainText("Tool finished", { timeout: 15000 });
  }
  pass("twelve real task-owned subagents with long labels");
  // A real owner with twelve subagents also owns a durable job.
  const mixedOwner = page.locator(`.tree-row.agent[data-key="${await page.locator(".tree-row.agent.sel").getAttribute("data-key")}"]`);
  const mixedOwnerKey = await mixedOwner.getAttribute("data-key");
  await send("job: workspace-snapshot");
  await expect(chat().locator(".job-run").first()).toContainText("Completed", { timeout: 30000 });
  await expect(mixedOwner).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => page.locator(".sidebar-job").count()).toBeGreaterThan(5);
  const mixedJobCount = await page.locator(".sidebar-job").count();
  // Actual creation order: twelve children, their owner's job, then a new child.
  const earlierChildren = await page.locator('.tree-row.agent').evaluateAll(rows => rows.filter(r => r.textContent.includes('long nested label')).map(r => r.dataset.key));
  const interleavedJobKey = await page.locator('.sidebar-job').last().getAttribute('data-key');
  await send('delegate: Chronological child after owner job');
  await expect(chat().locator('.entry.pi-assistant').last()).toContainText('Tool finished', { timeout: 15000 });
  const laterChild = page.locator('.tree-row.agent').filter({ hasText: 'Chronological child after owner job' });
  await expect(laterChild).toBeVisible();
  const laterKey = await laterChild.getAttribute('data-key');
  const orderedKeys = await page.locator('.tree-row.agent, .sidebar-job').evaluateAll(rows => rows.map(r => r.dataset.key));
  expect(earlierChildren).toHaveLength(12);
  for (const key of earlierChildren) expect(orderedKeys.indexOf(key)).toBeLessThan(orderedKeys.indexOf(interleavedJobKey));
  expect(orderedKeys.indexOf(interleavedJobKey)).toBeLessThan(orderedKeys.indexOf(laterKey));

  // Real subagent, production shell and navigation: not an isolated markup fixture.
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await laterChild.scrollIntoViewIfNeeded();
    await laterChild.dispatchEvent('click');
    await expect(laterChild).toHaveClass(/sel/);
    const ownership = page.locator('.chat-panel > .ownership-bar');
    await expect(ownership).toBeVisible();
    await page.setViewportSize({ width, height: 900 });
    await expect(ownership).toBeVisible();
    await expect(ownership.locator('svg')).toHaveCount(1);
    await expect(ownership).toContainText('Subagent Spawned and Owned by');
    await expect.poll(() => ownership.evaluate(bar => {
      const panel = bar.parentElement.getBoundingClientRect();
      const header = bar.previousElementSibling.getBoundingClientRect();
      const row = bar.getBoundingClientRect();
      return row.y >= header.bottom - 1 && Math.abs(row.width - panel.width) <= 2 &&
        bar.scrollWidth <= bar.clientWidth + 1 && row.right <= innerWidth + 1;
    })).toBe(true);
    await ownership.locator('.ownership-link').click();
    await expect(page.locator('.tree-row.agent.sel')).toHaveAttribute('data-key', mixedOwnerKey);
    await expect(ownership).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  pass('real ownership bar geometry and owner navigation at 320/375/1280px');

  const metrics = await page.evaluate(() => {
    const agent = [...document.querySelectorAll('.tree-row.agent')].find(row => row.textContent.includes('Chronological child after owner job'));
    const job = [...document.querySelectorAll('.sidebar-job')].at(-1);
    return [agent, job].map(row => {
      const icon = row.querySelector('svg');
      const label = row.querySelector('.name, .job-link>span');
      const style = getComputedStyle(label);
      return { height: row.getBoundingClientRect().height,
        level: row.getAttribute('aria-level'),
        iconX: icon.getBoundingClientRect().x,
        iconWidth: icon.getBoundingClientRect().width,
        iconHeight: icon.getBoundingClientRect().height,
        labelX: label.getBoundingClientRect().x,
        fontSize: style.fontSize, fontFamily: style.fontFamily,
        fontWeight: style.fontWeight, lineHeight: style.lineHeight };
    });
  });
  expect(metrics[0]).toEqual(metrics[1]);

  await page.locator(".sidebar-job").filter({ hasText: "Workspace snapshot" }).last().locator(".job-link").click();
  await expect(page.locator(".tree-row.agent.sel")).toHaveAttribute("data-key", mixedOwnerKey);
  for (const ancestor of [mixedOwner, page.locator(".tree-row.session").filter({ hasText: "Renamed B" }), page.locator('.tree-row.device[data-key="box-b"]')]) {
    await ancestor.locator("button.chev").click();
    await expect(page.locator(".sidebar-job")).toHaveCount(ancestor === mixedOwner ? mixedJobCount - 1 : 0);
    await ancestor.locator("button.chev").click();
    await expect(page.locator(".sidebar-job")).toHaveCount(mixedJobCount);
  }
  pass("mixed subagent/job owner collapse and job navigation");
  // Recursive ownership: A(J1, B(J2, C), J3), never a session-flat list.
  await laterChild.locator('.name').click();
  await expect(laterChild).toHaveClass(/sel/);
  await expect(chat()).toContainText('Chronological child after owner job');
  await page.waitForTimeout(500);
  await send('job: workspace-snapshot');
  await expect(chat().locator('.job-run').first()).toContainText('Completed', { timeout: 30000 });
  await expect(chat().locator('.entry.pi-assistant').filter({ hasText: 'Tool finished' }).last()).toContainText('Tool finished', { timeout: 15000 });
  await page.waitForTimeout(500);
  // Test-only transport fixture: task children intentionally cannot delegate.
  // Transform network SSE snapshots, leaving production restrictions intact.
  const nestedOwnerId = Number((await laterChild.getAttribute('data-key')).split('/').at(-1));
  await page.evaluate((ownerId) => {
    const parse = JSON.parse;
    window.restoreRecursiveFixture = () => { JSON.parse = parse; };
    JSON.parse = function (...args) {
      const value = parse.apply(this, args);
      const visit = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node.agents)) {
          const owner = node.agents.find(agent => agent.id === ownerId);
          if (owner && !node.agents.some(agent => agent.id === 999999))
            node.agents.push({ ...owner, id: 999999, name: 'Recursive grandchild C', ownerAgentId: owner.id, parentId: undefined, createdAt: Date.now() });
        }
        for (const child of Object.values(node)) if (child && typeof child === 'object') visit(child);
      };
      visit(value);
      return value;
    };
  }, nestedOwnerId);
  await page.getByRole('button', { name: 'Rename agent', exact: true }).click();
  await page.getByLabel('Agent name', { exact: true }).fill('Chronological child after owner job B');
  await page.getByRole('button', { name: 'Save name' }).click();
  if (await laterChild.getAttribute('aria-expanded') !== 'true') await laterChild.locator('button.chev').click();
  const grandchild = page.locator('.tree-row.agent').filter({ hasText: 'Recursive grandchild C' });
  await expect(grandchild).toBeVisible({ timeout: 15000 });
  expect(Number(await grandchild.getAttribute('aria-level'))).toBe(Number(await laterChild.getAttribute('aria-level')) + 1);
  // Selecting branch and leaf agents never changes disclosure state.
  for (const width of [1600, 390]) {
    await page.setViewportSize({width, height:1000});
    if (width < 760) await page.getByLabel('Toggle network', {exact:true}).click();
    for (const expanded of ['true', 'false']) {
      if (await laterChild.getAttribute('aria-expanded') !== expanded) await laterChild.locator('.chev').click();
      await laterChild.locator('.name').click();
      if (width < 760) await page.getByLabel('Toggle network', {exact:true}).click();
      await expect(laterChild).toHaveAttribute('aria-expanded', expanded);
      await page.getByRole('tree', {name:'Devices, sessions and agents'}).focus();
      await page.keyboard.press('Space');
      if (width < 760) await page.getByLabel('Toggle network', {exact:true}).click();
      await expect(laterChild).toHaveAttribute('aria-expanded', expanded);
    }
    const selectedBeforeChevron = await page.locator('.tree-row.sel').getAttribute('data-key');
    await laterChild.locator('.chev').click();
    await expect(page.locator('.tree-row.sel')).toHaveAttribute('data-key', selectedBeforeChevron);
    await expect(grandchild.locator('button.chev')).toHaveCount(0);
    await grandchild.locator('.name').click();
    if (width < 760) await page.getByLabel('Toggle network', {exact:true}).click();
    await expect(grandchild).toHaveClass(/sel/);
    await expect(laterChild).toHaveAttribute('aria-expanded', 'true');
  }
  await page.getByLabel('Toggle network', {exact:true}).click();
  await page.setViewportSize({width:1600,height:1000});
  const nestedJob = page.locator('.sidebar-job').last();
  expect(await nestedJob.getAttribute('aria-level')).toBe(await grandchild.getAttribute('aria-level'));
  await laterChild.locator('button.chev').click();
  await expect(grandchild).toBeHidden();
  await expect(page.locator('.sidebar-job')).toHaveCount(mixedJobCount);
  await laterChild.locator('button.chev').click();
  await expect(grandchild).toBeVisible();
  await mixedOwner.locator('.name').click();
  await send('job: workspace-snapshot');
  await expect(chat().locator('.job-run').last()).toContainText('Completed', { timeout: 30000 });
  await expect(page.locator('.sidebar-job')).toHaveCount(mixedJobCount + 2);
  const recursiveKeys = await page.locator('.tree-row.agent, .sidebar-job').evaluateAll(rows => rows.map(row => row.dataset.key));
  const bKey = await laterChild.getAttribute('data-key');
  const cKey = await grandchild.getAttribute('data-key');
  const jobKeys = await page.locator('.sidebar-job').evaluateAll(rows => rows.map(row => row.dataset.key));
  const j2Key = jobKeys[jobKeys.length - 2];
  const j3Key = jobKeys[jobKeys.length - 1];
  expect(recursiveKeys.indexOf(interleavedJobKey)).toBeLessThan(recursiveKeys.indexOf(bKey));
  expect(recursiveKeys.indexOf(bKey)).toBeLessThan(recursiveKeys.indexOf(j2Key));
  expect(recursiveKeys.indexOf(j2Key)).toBeLessThan(recursiveKeys.indexOf(cKey));
  expect(recursiveKeys.indexOf(cKey)).toBeLessThan(recursiveKeys.indexOf(j3Key));
  await laterChild.click();
  await page.keyboard.press('ArrowLeft');
  await expect(grandchild).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(grandchild).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.sidebar-job').filter({ has: page.locator(':focus') })).toHaveAttribute('data-key', j2Key);
  await page.keyboard.press('ArrowLeft');
  await expect(laterChild).toHaveClass(/focus/);
  await page.screenshot({ path: '/tmp/issue33-recursive.png' });
  await laterChild.locator('button.chev').click();
  await expect(grandchild).toBeHidden();
  await page.screenshot({ path: '/tmp/issue33-recursive-collapsed.png' });
  await laterChild.locator('button.chev').click();
  pass('recursive owner nesting, nested metrics and independent collapse');

  await laterChild.click();
  await send('job: change-watch');
  const nestedWatch = page.locator(`.sidebar-job[data-key^="${bKey}/job/"]`).filter({ hasText: 'Change watch' }).last();
  await expect(nestedWatch).toBeVisible({ timeout: 15000 });
  expect(await nestedWatch.getAttribute('data-key')).toContain(`${bKey}/job/`);
  await nestedWatch.locator('.job-link').click();
  await expect(page.locator('.tree-row.agent.sel')).toHaveAttribute('data-key', bKey);
  await nestedWatch.getByRole('button', { name: 'Stop Change watch', exact: true }).click();
  await expect(chat().locator('.job-run').filter({ hasText: 'Change watch' }).last()).toContainText('Stopped', { timeout: 15000 });
  await page.evaluate(() => window.restoreRecursiveFixture());

  // Agent archive: abort-then-archive a subagent, cascade counts, archived-only view, unarchive.
  // Match the agent label, not aggregate row text (owner summaries include child names).
  const agentRowByText = (text) => page.locator(".tree-row.agent").filter({
    has: page.locator(".name").filter({ hasText: text }),
  });
  const beforeArchivedInput = await page.locator(".tree-row.agent.sel").getAttribute("data-key");
  await expect(agentRowByText("Child 0")).toHaveCount(1);
  // Hover the stable label, not the row center: revealing actions can move
  // the center into a different row when the sidebar is scrolled/reflowed.
  // Selection gives the row persistent keyboard focus styling. Unlike hover,
  // it survives the action strip reflow and subsequent SSE tree refreshes.
  await agentRowByText("Child 0").locator('.name').click();
  await expect(agentRowByText("Child 0")).toHaveClass(/focus/);
  await agentRowByText("Child 0").locator('.name').hover();
  await agentRowByText("Child 0").getByRole("button", { name: /Archive agent/ }).click();
  await page.locator(".modal").getByRole("button", { name: "Archive agent", exact: true }).click();
  await expect(agentRowByText("Child 0")).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator(".tree-row.session").filter({ hasText: "archived" }).first()).toBeVisible({ timeout: 10000 });
  await page.getByRole("button", { name: "Show archived agents", exact: true }).click();
  const archivedRow = agentRowByText("Child 0");
  await expect(archivedRow).toBeVisible({ timeout: 10000 });
  const archivedKey = await archivedRow.getAttribute("data-key");
  const [, , archivedSession, , archivedAgent] = archivedKey.split("/");
  await page.route("**/operator-inputs**", route => route.fulfill({ json:
    decodeURIComponent(route.request().url()).includes(`/sessions/${archivedSession}/`)
      ? [{ id: "archived-input", agentId: archivedAgent, title: "Archived owner request", prompt: "Archived owner prompt", state: "pending" }] : []
  }));
  await expect(page.locator(".input-pill").filter({ hasText: `#${archivedAgent} needs input` })).toBeVisible({ timeout: 15000 });
  await page.locator(".input-pill").filter({ hasText: `#${archivedAgent} needs input` }).click();
  await expect(page.locator(".operator-input-card")).toContainText("Archived owner prompt", { timeout: 15000 });
  await expect(archivedRow).toHaveClass(/sel/);
  await page.unrouteAll({ behavior: "wait" });
  pass("archived input owner: attention navigates to archived owner without unarchiving");
  await archivedRow.hover();
  await archivedRow.getByRole("button", { name: /Unarchive agent/ }).click();
  await page.getByRole("button", { name: "Show active agents", exact: true }).click();
  await expect(agentRowByText("Child 0")).toBeVisible({ timeout: 10000 });
  await page.locator(`.tree-row[data-key="${beforeArchivedInput}"]`).click();
  pass("agent archive: hide, archived-only view, unarchive with history intact");

  // Reload: selection and fold state come back from the hub's ui_state.
  const selectedKey = await page.locator(".tree-row.agent.sel").getAttribute("data-key");
  await page.reload();
  await expect(page.locator(".tree-row.agent.sel")).toHaveAttribute("data-key", selectedKey, {
    timeout: 10000,
  });
  pass("selection restored from ui_state after reload");

  // Two tabs on one agent: both stream.
  const second = await context.newPage();
  watch(second);
  await second.goto(base);
  await expect(second.locator(".tree-row.agent.sel")).toHaveAttribute("data-key", selectedKey);
  await send("from tab one");
  await expect(
    second.getByTestId("chat").locator(".markdown").filter({ hasText: "Echo: from tab one" }),
  ).toBeVisible();
  await second.close();
  pass("two tabs on the same agent both stream");

  // Keyboard: move through the tree and select with Enter.
  await page.locator(".tree-list").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  pass("tree keyboard navigation");

  // Offline: kill box-b → dimmed cached tree + offline panel; restart → recovers on its own.
  const agentKey = selectedKey;
  await page.locator(`.tree-row[data-key="${agentKey}"]`).click();
  await stop(b);
  await expect(row("box-b").locator(".dot.off")).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".offline-panel")).toContainText("box-b is offline");
  await page.getByRole("button", { name: "Create new session or agent", exact: true }).click();
  await expect(page.locator(".creation-menu button").filter({ hasText: "New Agent" })).toBeDisabled();
  await expect(page.locator(".creation-menu button").filter({ hasText: "New Session" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.locator(`.tree-row[data-key="${agentKey}"]`)).toHaveClass(/stale/);
  b = await backend("box-b", portB, tokenB);
  await expect(row("box-b").locator(".dot.on")).toBeVisible({ timeout: 40000 });
  await expect(page.locator(".offline-panel")).toHaveCount(0);
  await expect(chat().locator(".markdown").filter({ hasText: "Echo: from tab one" })).toBeVisible({
    timeout: 15000,
  });
  pass("offline panel, cached tree, automatic recovery");

  // Token rejected → the offline panel shows the terminal fix; Check now recovers.
  await register("box-b", "z".repeat(40));
  await check("box-b");
  await expect(page.locator(".offline-panel")).toContainText("rejected its token", {
    timeout: 15000,
  });
  await expect(page.locator(".offline-command")).toContainText("fleet-sdk");
  await register("box-b", tokenB);
  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.locator(".offline-panel")).toHaveCount(0, { timeout: 15000 });
  pass("unauthorized device: offline panel shows registration instructions, Check now recovers");

  // Collapse both side panels to their rails, then expand from the rails.
  await page.getByRole("button", { name: "Collapse network" }).click();
  await page.getByRole("button", { name: "Collapse inspector" }).click();
  await expect(page.locator(".network-sidebar.collapsed .rail-device")).toHaveCount(2);
  await page.getByRole("button", { name: "Open Tasks" }).click();
  await expect(page.getByRole("tab", { name: "Tasks", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("button", { name: "Expand network" }).click();
  await expect(page.locator(".tree-list")).toBeVisible();
  // Hotkeys toggle both panels: Ctrl on macOS, Alt+Shift elsewhere.
  const mod = process.platform === "darwin" ? "Control" : "Alt+Shift";
  await page.keyboard.press(`${mod}+KeyN`);
  await expect(page.locator(".network-sidebar.collapsed")).toHaveCount(1);
  await page.keyboard.press(`${mod}+KeyN`);
  await expect(page.locator(".tree-list")).toBeVisible();
  await page.keyboard.press(`${mod}+KeyT`);
  await expect(page.getByRole("button", { name: "Expand inspector" })).toBeVisible();
  await page.keyboard.press(`${mod}+KeyT`);
  await expect(page.getByRole("button", { name: "Collapse inspector" })).toBeVisible();
  pass("network and inspector collapse to rails, expand again, and toggle by hotkey");

  // Breadcrumb: device › workspace › agent levels.
  const crumbs = page.getByRole("navigation", { name: "Conversation lineage" });
  await expect(crumbs.locator(".crumb-kind")).toHaveText(["device", "workspace", /^(sub)?agent$/]);
  await expect(crumbs.locator(".device-icon")).toHaveCount(1);
  pass("breadcrumb labels device, workspace and agent");

  // Adversarial content exercises intrinsic sizing, not just normal transcripts.
  await chat().evaluate(el => {
    const probe = document.createElement('div');
    probe.id = 'responsive-probe'; probe.className = 'markdown';
    const prose = document.createElement('p'); prose.textContent = 'https://example.test/' + 'unbroken'.repeat(300);
    const pre = document.createElement('pre'); pre.textContent = 'wide-code'.repeat(300);
    const table = document.createElement('table');
    table.innerHTML = '<tr>' + '<td>wide column content</td>'.repeat(60) + '</tr>';
    const img = document.createElement('img'); img.width = 2400; img.height = 200;
    img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="200"/>');
    probe.append(prose, pre, table, img); el.append(probe);
  });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({width, height: 844});
    await composer().focus();
    expect(await composer().evaluate(el => getComputedStyle(el).fontSize)).toBe('12px');
    expect(await page.locator('.chat-header').evaluate(el => el.getBoundingClientRect().height)).toBeLessThan(50);
    const modeSelect = page.getByRole('combobox', {name:'When busy'});
    await modeSelect.selectOption('steer');
    const steerWidth = await modeSelect.evaluate(el => el.getBoundingClientRect().width);
    await modeSelect.selectOption('reject');
    const rejectWidth = await modeSelect.evaluate(el => el.getBoundingClientRect().width);
    expect(steerWidth).toBeLessThan(rejectWidth);
    expect(rejectWidth).toBeLessThan(150);
    await modeSelect.selectOption('followUp');
    expect(await page.locator('.composer-toolbar .send').evaluate(el => el.getBoundingClientRect().height)).toBe(24);
    expect(await page.locator('.send-actions select').evaluate(el => el.getBoundingClientRect().height)).toBe(24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    for (const selector of ['pre', 'table']) {
      expect(await page.locator('#responsive-probe ' + selector).evaluate(el => {
        el.scrollLeft = el.scrollWidth;
        return el.scrollLeft > 0 && el.clientWidth <= innerWidth;
      })).toBe(true);
    }
    for (const [name, selector] of [['Toggle network', '.network-sidebar.open'], ['Toggle inspector', '.inspector.overlay']]) {
      await page.getByRole('button', {name, exact:true}).click();
      const bounds = await page.locator(selector).boundingBox();
      const workspace = await page.locator('.net-workspace').boundingBox();
      expect(bounds.width).toBeCloseTo(workspace.width, 0);
      expect(bounds.height).toBeCloseTo(workspace.height, 0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', {name, exact:true})).toBeFocused();
    }
  }
  await page.locator('#responsive-probe').evaluate(el => el.remove());
  pass('phone adversarial overflow, full panels, dismissal and composer focus');

  // Compare computed styles with the mobile stylesheet disabled: this tests
  // density and desktop non-interference against the same live application.
  for (const width of [320, 390, 430, 760, 761, 1280, 1440]) {
    await page.setViewportSize({width, height:900});
    const measurements = await page.evaluate(() => {
      const read = () => Object.fromEntries(['.brand strong', '.tree-head', '.chat-scroll', '.composer-region'].map(selector => {
        const style = getComputedStyle(document.querySelector(selector));
        return [selector, [style.fontSize, style.paddingTop, style.paddingLeft]];
      }));
      const actual = read();
      const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]);
      const mobile = rules.filter(rule => /760px/.test(rule.conditionText || ''));
      const saved = mobile.map(rule => rule.conditionText);
      mobile.forEach(rule => rule.media.mediaText = 'not all');
      const baseline = read();
      mobile.forEach((rule, index) => rule.media.mediaText = saved[index]);
      return {actual, baseline};
    });
    if (width > 760) {
      expect(measurements.actual).toEqual(measurements.baseline);
      expect(await page.locator('.desktop-panel-icon').first().evaluate(el => getComputedStyle(el).display)).not.toBe('none');
      await expect(page.locator('.mobile-panel-icon').first()).toBeHidden();
      if (width >= 1280) {
        const separator = page.getByRole('separator', {name:'Resize network tree'});
        const bounds = await separator.boundingBox();
        const before = await page.locator('.network-sidebar').evaluate(el => el.getBoundingClientRect().width);
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 20);
        await page.mouse.down();
        await page.mouse.move(bounds.x + 30, bounds.y + 20);
        await page.mouse.up();
        expect(await page.locator('.network-sidebar').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(before);
      }
    }
    else {
      for (const selector of ['.brand strong', '.tree-head']) {
        expect(parseFloat(measurements.actual[selector][0])).toBeCloseTo(parseFloat(measurements.baseline[selector][0]) / 2, 1);
      }
    }
  }
  // Explicit mobile spacing contracts cover all three workspace views, including
  // their mobile baseline overrides (not the wider desktop baseline).
  for (const width of [320, 390, 430, 760]) {
    await page.setViewportSize({width, height:900});
    await page.getByRole('button', {name:'Toggle inspector', exact:true}).click();
    const contracts = [
      ['.chat-scroll', 'paddingTop', 12],
      ['.chat-scroll', 'paddingLeft', 11],
      ['.composer-region', 'paddingTop', 4],
      ['.tree-head', 'paddingTop', 5],
      ['.tree-head', 'paddingLeft', 8],
      ['.tree-list', 'paddingTop', 2],
      ['.inspector-tabs', 'paddingLeft', 2],
    ];
    for (const [selector, property, expected] of contracts) {
      expect(await page.locator(selector).first().evaluate((el, property) =>
        parseFloat(getComputedStyle(el)[property]), property), `${width}: ${selector} ${property}`).toBe(expected);
    }
    await page.keyboard.press('Escape');
  }
  pass('computed mobile half typography, cross-view spacing and desktop stylesheet non-interference');

  // Breakpoints and reduced motion must preserve essential controls and page bounds.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 360, 390, 430, 759, 760, 761, 768, 1024, 1099, 1100, 1101, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator(".composer")).toBeVisible();
    if (width > 760 && width <= 1100) {
      await expect(page.getByRole("button", { name: "Toggle inspector", exact: true })).toBeHidden();
    }
  }
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.keyboard.press(`${mod}+KeyT`);
  await expect(page.locator(".inspector-backdrop")).toBeVisible();
  await page.setViewportSize({ width: 1101, height: 900 });
  await expect(page.locator(".inspector-backdrop")).toHaveCount(0);
  await composer().focus();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".composer"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Collapse inspector" })).toBeVisible();
  pass("responsive breakpoint matrix and reduced motion preserve composer and page bounds");

  // Model a keyboard-shortened viewport with a large draft; the telemetry is a
  // footer in normal flow, not an overlay. Controls must remain usable.
  await page.setViewportSize({ width: 390, height: 460 });
  const editor = page.locator("#message-editor");
  const draft = "A long draft line.\n".repeat(240);
  const collapse = page.getByRole("button", { name: "Collapse editor" });
  await editor.fill("a\nb\nc");
  await expect(collapse).toBeHidden();
  await editor.fill("a\nb\nc\nd");
  await expect(collapse).toBeVisible();
  // Derive soft-wrap boundaries from Chromium's actual layout, not character counts.
  for (const rows of [3, 4]) {
    const text = await editor.evaluate((el, rows) => {
      const clone = el.cloneNode(); el.after(clone); clone.style.height = '0';
      const css = getComputedStyle(clone);
      const target = rows * parseFloat(css.lineHeight) + parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
      let text = '';
      while (clone.scrollHeight < target && text.length < 2048) clone.value = text += 'x';
      clone.remove(); return text;
    }, rows);
    await editor.fill(text);
    if (rows === 3) await expect(collapse).toBeHidden(); else await expect(collapse).toBeVisible();
  }
  const expand = page.getByRole('button', {name: 'Expand editor'});
  await editor.evaluate(el => el.setSelectionRange(2, 9));
  await collapse.click();
  await expect(expand).toBeVisible();
  await page.setViewportSize({width: 600, height: 460});
  await expect(page.locator('.draft-size')).toBeHidden();
  await page.setViewportSize({width: 390, height: 460});
  await expect(expand).toBeVisible();
  expect(await editor.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([2, 9]);
  await expand.click();
  await editor.fill(draft);
  await page.getByRole("button", { name: "Collapse editor" }).click();
  await expect(editor).toBeFocused();
  const footer = page.locator(".composer-toolbar .mini-usage");
  await expect(footer).toBeVisible();
  expect((await footer.boundingBox()).y).toBeGreaterThanOrEqual((await editor.boundingBox()).y + (await editor.boundingBox()).height);
  await expect(page.getByRole("button", { name: "Send message" })).toBeInViewport();
  await page.getByRole("button", { name: "Expand editor" }).click();
  await expect(editor).toHaveValue(draft);
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({width, height: 700});
    if (!await footer.isVisible()) await page.getByRole('button', {name:'Collapse inspector'}).click();
    await expectSendPair();
    if (process.env.EVIDENCE && width !== 1280) await page.locator('.composer').screenshot({path:`${process.env.EVIDENCE}-${width}.png`});
    await footer.getByRole('button', {name:'Open Session context and usage'}).click();
    await expect(footer).toBeHidden();
    await expectSendPair();
    await page.getByRole('button',{name:'Collapse inspector'}).click();
    if (width === 390) await expect(footer.getByRole('button', {name:'Open Session context and usage'})).toBeFocused();
    await footer.locator('.mini-model').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Search models')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.model-button')).toBeFocused();
    await expect(editor).toHaveValue(draft);
  }
  await editor.fill("");

  // Narrow screen: no horizontal overflow; the tree is a drawer.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Toggle network" }).click();
  await expect(page.locator(".network-sidebar.open")).toBeVisible();
  const rename = page.locator('.network-sidebar button[title="Rename session"]:enabled').first();
  await page.locator(".network-sidebar .tree-row.session").first().hover();
  await rename.click();
  const prompt = page.getByRole('dialog');
  await expect(prompt.getByLabel('Session name')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(prompt.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(prompt.locator('footer button').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(rename).toBeFocused();
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press(i % 2 ? "Shift+Tab" : "Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".network-sidebar"))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Toggle network" })).toBeFocused();
  await page.getByRole("button", { name: "Toggle inspector", exact: true }).click();
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press(i % 2 ? "Shift+Tab" : "Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".inspector"))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Toggle inspector", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Toggle network" }).click();
  await page.screenshot({ path: "/tmp/dpi-net-mobile.png" });
  pass("narrow viewport: drawer tree, no horizontal overflow");

  // Archive the session from the tree.
  await page.getByLabel('Toggle network', { exact: true }).click();
  await page.setViewportSize({ width: 1600, height: 1000 });
  const session = page.locator(".tree-row.session").filter({ hasText: "Renamed B" });
  await session.hover();
  await session.getByRole("button", { name: /Archive session/ }).click();
  await page.getByRole("button", { name: "Archive session", exact: true }).click();
  await expect(page.locator(".tree-row.session").filter({ hasText: "Renamed B" })).toHaveCount(0, {
    timeout: 10000,
  });
  pass("archive session");

  if (process.env.FLEET_TEST_DOCKER === "1") {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Manage devices", exact: true }).click();
    await page.locator(".management-action-grid").getByRole("button").filter({ hasText: "Provision" }).click();
    await provisionSection.locator('select[name="kind"]').selectOption("docker");
    await provisionSection.locator('input[name="id"]').fill(dockerId);
    await provisionSection.getByRole("button", { name: "Provision device", exact: true }).click();
    await expect(provisionSection.getByRole("status")).toContainText(`${dockerId}: complete`, { timeout: 180000 });
    await expect(row(dockerId).locator(".dot.on")).toBeAttached({ timeout: 15000 });
    pass("Docker provisioning completes through the browser and device comes online");
  }
  expect(errors).toEqual([]);
  pass("no browser runtime errors");
  console.log("ALL NETWORK UI CHECKS PASSED");
} catch (e) {
  await page.screenshot({ path: "/tmp/dpi-net-failure.png" }).catch(() => {});
  console.error("hub log:\n" + hub.log().slice(-3000));
  throw e;
} finally {
  await browser.close();
  for (const child of children) await stop(child);
  if (process.env.FLEET_TEST_DOCKER === "1") {
    const name = `meall-fleet-${dockerId}`;
    for (const args of [["rm", "-f", name], ["volume", "rm", ...["data", "work", "tuxee-state", "tuxee-root", "tuxee-init"].map(s => `${name}-${s}`)], ["image", "rm", `meall-fleet-sandbox:${dockerId}`]]) spawnSync("docker", args);
  }
  await close();
}

} finally { await close(); }
