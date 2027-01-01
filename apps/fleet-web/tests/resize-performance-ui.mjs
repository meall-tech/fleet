// Real isolated hub/core + populated side-by-side chats. Reports A/B layout cost
// without timing-sensitive pass/fail thresholds; guards reader position and drafts.
import { disposableProcesses } from "./disposable-processes.mjs";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:net";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
const app = resolve(import.meta.dirname, "..");
const backendDir = resolve(app, "../fleet-backend");
const tmp = mkdtempSync(join(tmpdir(), "fleet-resize-performance-"));
const { run, close } = disposableProcesses(tmp);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const freePort = () => new Promise(resolve => { const s = createServer().listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => resolve(port)); }); });
async function ready(url) { for (let i=0;i<200;i++) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(100); } throw Error(url); }
let browser;
try {
  const port = await freePort(), hubPort = await freePort(), token = randomBytes(24).toString("hex");
  const home = join(tmp, "backend"), work = join(tmp, "work"), hubHome = join(tmp, "hub");
  for (const dir of [home, work, hubHome]) mkdirSync(dir);
  run([resolve(backendDir, "src/main.ts"), "--port", String(port), "--host", "127.0.0.1"], {FLEET_HOME:home,FLEET_DATA_DIR:home,FLEET_ENV_FILE:join(home,"none.env"),FLEET_TOKEN:token,FLEET_PROVIDER:"faux",FLEET_START_DIRS:work}, backendDir);
  await ready(`http://127.0.0.1:${port}/healthz`);
  async function post(path, body) {
    const r = await fetch(`http://127.0.0.1:${port}/v1/${path}`, {method:"POST",headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},body:JSON.stringify(body)});
    if (!r.ok) throw Error(await r.text()); return r.json();
  }
  const session = await post("sessions", {name:"Resize performance",cwd:work,model:{provider:"faux",modelId:"echo"}});
  const root = session.agents.find(a => a.kind === "root");
  const sibling = await post(`sessions/${session.id}/agents`, {name:"Performance sibling"});
  for (const agent of [root, sibling]) for (let i=0;i<24;i++) await post(`sessions/${session.id}/agents/${agent.id}/messages`, {
    content:`Resize sample ${i}\n\n` + "A paragraph that wraps when the conversation width changes. ".repeat(25), requestId:randomBytes(16).toString("hex"), waitMs:1000,
  });
  const network = join(tmp,"network.yaml");
  writeFileSync(network, `devices:\n  box:\n    kind: url\n    url: http://127.0.0.1:${port}\n    token_env: TOKEN\n`);
  run([resolve(app,"apps/fleet-web-hub/src/main.ts"),"--port",String(hubPort),...(process.env.DOCK_DEV ? ["--dev"] : [])], {FLEET_HOME:hubHome,FLEET_NETWORK_FILE:network,TOKEN:token}, app);
  const base = `http://localhost:${hubPort}`; await ready(`${base}/api/network`);
  await fetch(`${base}/api/ui-state/layout.dock`, {method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({value:true})});
  browser = await chromium.launch({...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {channel:"chrome"}),headless:true});
  const page = await browser.newPage({viewport:{width:1700,height:1000}});
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto(base);
  await expect(page.locator(".composer textarea:visible")).toBeEnabled({timeout:20000});
  await expect(page.locator(".boot-overlay")).toHaveCount(0);
  await page.getByRole("tab", {name:"box > Resize performance > Session · Main",exact:true}).locator(".dv-default-tab-action").click();
  await page.locator(".network-sidebar .tree-row.agent .name").filter({hasText:/^Performance sibling$/}).click();
  const tab = page.getByRole("tab", {name:"box > Resize performance > Main",exact:true});
  const source = await tab.boundingBox(), target = await page.locator(".chat-panel:visible").boundingBox();
  await page.mouse.move(source.x + source.width/2, source.y + source.height/2); await page.mouse.down();
  await page.mouse.move(target.x + target.width - 30, target.y + target.height/2, {steps:30}); await sleep(500); await page.mouse.up();
  await expect(page.locator(".chat-panel:visible")).toHaveCount(2);
  await expect.poll(() => page.locator(".chat-scroll > .entry").count()).toBeGreaterThanOrEqual(90);
  const inputs = page.locator(".composer textarea:visible"); await inputs.nth(0).fill("left draft"); await inputs.nth(1).fill("right draft");
  const cdp = await page.context().newCDPSession(page); await cdp.send("Performance.enable");
  const reports = [];
  for (const mode of (process.env.SKIP_RESIZE_PROFILE ? [] : ["full-layout", "optimized", "optimized", "full-layout"])) {
    const style = mode === "full-layout" ? await page.addStyleTag({content:".chat-scroll > .entry {content-visibility:visible;contain-intrinsic-size:none;}"}) : null;
    await page.evaluate(() => document.querySelectorAll(".chat-scroll").forEach(el => { el.scrollTop = el.scrollHeight; })); await sleep(1200);
    const before = (await cdp.send("Performance.getMetrics")).metrics;
    const frames = await page.evaluate(async () => {
      const sidebar = document.querySelector(".dock-row > .network-sidebar"); const original = sidebar.style.width;
      const times = []; let last = performance.now();
      try { for (let i=0;i<90;i++) { await new Promise(requestAnimationFrame); const now = performance.now(); times.push(now-last); last=now; sidebar.style.width = `${300+Math.sin(i/15)*100}px`; } }
      finally { sidebar.style.width = original; }
      return times;
    });
    const after = (await cdp.send("Performance.getMetrics")).metrics;
    const delta = name => after.find(m => m.name === name).value - before.find(m => m.name === name).value;
    frames.sort((a,b) => a-b);
    reports.push({mode,layoutMs:Math.round(delta("LayoutDuration")*1000),layoutCount:delta("LayoutCount"),medianFrameMs:Math.round(frames[45]*10)/10,p95FrameMs:Math.round(frames[85]*10)/10});
    if (style) await style.evaluate(el => el.remove());
  }
  console.log(JSON.stringify(reports, null, 2));
  // Pin a concrete history entry, then change wrapping. Its viewport position
  // must survive native off-screen skipping rather than jumping to the bottom.
  const reader = page.locator(".chat-scroll:visible").first();
  await reader.evaluate(el => { const entry = el.querySelectorAll(".entry")[20]; entry.scrollIntoView({block:"start",behavior:"instant"}); }); await sleep(500);
  const beforeAnchor = await reader.evaluate(el => { const entry=el.querySelectorAll(".entry")[20]; return entry.getBoundingClientRect().top - el.getBoundingClientRect().top; });
  await page.locator(".dock-row > .network-sidebar").evaluate(el => { el.style.width="450px"; }); await sleep(500);
  const afterAnchor = await reader.evaluate(el => { const entry=el.querySelectorAll(".entry")[20]; return {offset:entry.getBoundingClientRect().top-el.getBoundingClientRect().top,gap:el.scrollHeight-el.scrollTop-el.clientHeight}; });
  expect(Math.abs(afterAnchor.offset-beforeAnchor)).toBeLessThan(3); expect(afterAnchor.gap).toBeGreaterThan(120);
  const sash = page.locator(".dv-split-view-container.dv-horizontal > .dv-sash-container > .dv-sash.dv-enabled:visible").first();
  const sashBox = await sash.boundingBox(), widthBefore = (await reader.boundingBox()).width;
  await page.mouse.move(sashBox.x+sashBox.width/2, sashBox.y+sashBox.height/2); await page.mouse.down();
  await page.mouse.move(sashBox.x+80, sashBox.y+sashBox.height/2, {steps:20}); await page.mouse.up(); await sleep(500);
  expect(Math.abs((await reader.boundingBox()).width-widthBefore)).toBeGreaterThan(50);
  const readerOffset = () => reader.evaluate(el => el.querySelectorAll(".entry")[20].getBoundingClientRect().top-el.getBoundingClientRect().top);
  expect(Math.abs(await readerOffset()-beforeAnchor)).toBeLessThan(3);
  const follower = page.locator(".chat-scroll:visible").nth(1);
  await follower.locator(".entry").nth(20).evaluate(el => el.scrollIntoView({block:"start",behavior:"instant"})); await sleep(300);
  await page.locator(".chat-panel:visible").nth(1).getByRole("button", {name:"Jump to latest",exact:true}).click();
  await expect.poll(() => follower.evaluate(el => el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(3);
  for (const agent of [root, sibling]) await post(`sessions/${session.id}/agents/${agent.id}/messages`, {content:"Background feed after resizing",requestId:randomBytes(16).toString("hex"),waitMs:1000});
  await expect(reader.locator(".entry").last()).toContainText("Background feed after resizing");
  await expect(follower.locator(".entry").last()).toContainText("Background feed after resizing");
  await sleep(500);
  expect(Math.abs(await readerOffset()-beforeAnchor)).toBeLessThan(3);
  expect(await follower.evaluate(el => el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(120);
  await expect(inputs.nth(0)).toHaveValue("left draft"); await expect(inputs.nth(1)).toHaveValue("right draft");
  await reader.locator(".entry").last().scrollIntoViewIfNeeded();
  await expect(reader.locator(".entry").last()).toContainText("Background feed after resizing");
  expect(errors).toEqual([]);
  console.log("PASS populated resize benchmark; reader anchor, history, drafts and runtime checks");
} finally { await browser?.close(); await close(); }
