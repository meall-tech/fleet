// Chat auto-scroll: a long transcript lands at the bottom on first load, after a reconnect
// re-snapshot and when switching conversations; manual upward scrolling is respected and a
// jump-to-latest control returns to the newest messages.
//   npm run build && node tests/chat-scroll.mjs        (HEADED=1 to watch)
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, expect } = require("@playwright/test");
const app = resolve(import.meta.dirname, "..");
const backendDir = resolve(app, "../fleet-backend");
const tmp = mkdtempSync(join(tmpdir(), "dpi-scroll-ui-"));
const work = join(tmp, "work");
mkdirSync(work, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = () => randomBytes(24).toString("hex");
const freePort = () =>
  new Promise((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });
const children = new Set();
function run(args, env, cwd) {
  const child = spawn(process.execPath, ["--import", "tsx", ...args], {
    cwd,
    env: { ...process.env, NODE_NO_WARNINGS: "1", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  children.add(child);
  child.on("exit", () => children.delete(child));
  child.log = () => log;
  return child;
}
async function waitHttp(url) {
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(100);
  }
  throw Error(`${url} never came up`);
}
async function backend(port, tok) {
  const home = join(tmp, "box-home");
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
      FLEET_DEVICE_NAME: "box-a",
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

const deviceToken = token();
const [port, hubPort] = [await freePort(), await freePort()];
let box = await backend(port, deviceToken);
mkdirSync(join(tmp, "hub"));
writeFileSync(
  join(tmp, "fleet-network.yaml"),
  `devices:\n  box-a:\n    kind: url\n    url: http://127.0.0.1:${port}\n    token_env: TOKEN_A\n`,
);
const hub = run(
  [resolve(app, "apps/fleet-web-hub/src/main.ts"), "--port", String(hubPort)],
  { FLEET_HOME: join(tmp, "hub"), FLEET_NETWORK_FILE: join(tmp, "fleet-network.yaml"), TOKEN_A: deviceToken },
  app,
);
const base = `http://localhost:${hubPort}`;
await waitHttp(`${base}/api/network`);

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chrome" }),
  headless: !process.env.HEADED,
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const pass = (msg) => console.log(`PASS ${msg}`);

const api = `http://127.0.0.1:${port}/v1`;
async function call(method, path, body) {
  const r = await fetch(api + path, {
    method,
    headers: { authorization: `Bearer ${deviceToken}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json().catch(() => undefined);
  if (!r.ok) throw Error(`${method} ${path}: ${r.status} ${JSON.stringify(data)}`);
  return data;
}
async function until(fn, timeout = 60000, label = "condition") {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(300);
  }
  throw Error(`Timed out waiting for ${label}`);
}
const bottomGap = () =>
  page.getByTestId("chat").evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);

try {
  // Seed a long transcript through the API before the browser ever sees it.
  const info = await call("GET", "/device");
  const session = await call("POST", "/sessions", {
    name: "Scroll test",
    cwd: (await call("GET", "/fs/dirs?path=")).dirs[0]?.path ?? work,
    model: { provider: "faux", modelId: info.models[0].id },
  });
  const a = `/sessions/${session.id}/agents/main`;
  const pad = "seed line. ".repeat(260);
  const seeded = 30;
  for (let i = 0; i < seeded; i++) {
    await call("POST", `${a}/messages`, { content: `Seed entry ${i}: ${pad}`, requestId: crypto.randomUUID() });
    await until(async () => !(await call("GET", a)).busy, 60000, `seed ${i} idle`);
  }

  await page.goto(base);
  await page.locator('.tree-row.session').filter({ hasText: "Scroll test" }).click();
  await page.locator('.tree-row.agent').filter({ hasText: "main" }).first().click();
  await page.waitForTimeout(3000);
  await expect(page.getByTestId("chat").locator(".entry").first()).toBeVisible({ timeout: 30000 });
  await until(async () => (await bottomGap()) < 120, 15000, "first load at bottom");
  pass("long transcript on first load opens at the bottom");

  // Reading history: scroll up, then an incremental frame must not yank the reader down.
  await page.getByTestId("chat").evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
  await sleep(300);
  await call("POST", `${a}/messages`, { content: "incremental frame probe", requestId: crypto.randomUUID() });
  const lastReply = page.getByTestId("chat").locator(".entry").last();
  await expect(lastReply).toContainText("Echo: incremental frame probe", { timeout: 30000 });
  const gap = await bottomGap();
  expect(gap).toBeGreaterThan(120);
  pass("scrolled-up reader is not force-scrolled by an incremental frame");

  // Jump to latest affordance while scrolled up.
  const jump = page.getByTestId("jump-latest");
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const fraction of [0.5, 0.01]) {
      await page.getByTestId("chat").evaluate((el, fraction) =>
        el.scrollTo({ top: (el.scrollHeight - el.clientHeight) * fraction, behavior: "instant" }), fraction);
      await expect(jump).toBeVisible();
      await expect(jump).toBeInViewport({ ratio: 1 });
      await expect.poll(() => jump.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
      await jump.click();
      await until(async () => (await bottomGap()) < 120, 10000, "jump to latest");
      await expect(jump).toHaveCount(0);
    }
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  pass("jump is fully in viewport and hit-testable at middle/top on desktop/mobile; clicking reaches bottom");

  // A fork conversation from the picker also lands at the bottom.
  const entries = (await call("GET", `${a}/entries?scope=active&limit=1000`)).items;
  const fork = await call("POST", `${a}/fork`, { name: "Scroll fork", entryId: entries.at(-1).id });
  await page.locator(".conversation-menu-toggle").click();
  await page.locator(".conversation-choice").filter({ hasText: "Scroll fork" }).click();
  await expect(page.locator(".conversation-picker")).toHaveCount(0);
  await until(async () => (await bottomGap()) < 120, 15000, "fork at bottom");
  pass("switching conversations via the lineage picker lands at the bottom");
  await sleep(2300); // let the post-switch settle window expire before reading history again

  // Reconnect re-snapshot: restart the device backend; the browser reconnects and the fresh
  // snapshot of the same conversation must scroll back to the bottom even after scrolling up.
  await page.getByTestId("chat").evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
  await sleep(300);
  const beforeTop = await page.getByTestId("chat").evaluate((el) => el.scrollTop);
  expect(beforeTop).toBeLessThan(50);
  await stop(box);
  box = await backend(port, deviceToken);
  await until(async () => (await bottomGap()) < 120, 60000, "reconnect re-snapshot at bottom");
  pass("reconnect re-snapshot of a long transcript auto-scrolls to the bottom");

  expect(errors, `browser page errors: ${errors.join(" | ")}`).toEqual([]);
  pass("no browser runtime errors");
  console.log("CHAT SCROLL E2E OK");
} finally {
  for (const child of [...children]) child.kill("SIGKILL");
  await sleep(200);
  rmSync(tmp, { recursive: true, force: true });
  await browser.close().catch(() => {});
}
