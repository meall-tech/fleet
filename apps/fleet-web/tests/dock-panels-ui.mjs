// Real scoped panel bodies + mux feeds, two isolated faux backends. Only the
// pack catalog/module are HTTP fixtures; no production pack is installed.
import { disposableProcesses } from "./disposable-processes.mjs";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:net";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { randomBytes } from "node:crypto";
const app = resolve(import.meta.dirname, "..");
const backendDir = resolve(app, "../fleet-backend");
const tmp = mkdtempSync(join(tmpdir(), "fleet-panel-context-"));
const { run, close } = disposableProcesses(tmp);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(done => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });
async function ready(url) { for (let i=0;i<200;i++) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(100); } throw Error(`Unreachable: ${url}`); }
let browser;
let checks = 0;
async function step(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }
try {
  const devices = {};
  for (const id of ["north", "south"]) {
    const port = await freePort(), token = randomBytes(24).toString("hex");
    const home = join(tmp, id); mkdirSync(home);
    const work = join(home, "workspace"); mkdirSync(work);
    run([resolve(backendDir, "src/main.ts"), "--port", String(port), "--host", "127.0.0.1"], {FLEET_HOME:home,FLEET_DATA_DIR:home,FLEET_ENV_FILE:join(home,"none.env"),FLEET_TOKEN:token,FLEET_PROVIDER:"faux",FLEET_START_DIRS:work}, backendDir);
    await ready(`http://127.0.0.1:${port}/healthz`);
    const request = async (path, method="GET", body) => {
      const r = await fetch(`http://127.0.0.1:${port}/v1/${path}`, {method,headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},...(body ? {body:JSON.stringify(body)} : {})});
      if (!r.ok) throw Error(`${path}: ${await r.text()}`);
      return r.json();
    };
    const session = await request("sessions", "POST", {name:id === "north" ? "North workspace" : "South workspace",cwd:work,model:{provider:"faux",modelId:"echo"}});
    const [agent] = await request(`sessions/${session.id}/agents`);
    const sibling = await request(`sessions/${session.id}/agents`, "POST", {name:`${id} sibling`});
    await request(`sessions/${session.id}/agents/${agent.id}/state`, "POST", {operation:"update",path:"",value:{ownerMarker:id}});
    devices[id] = {port,token,request,session,agent,sibling,work,key:`chat:${id}/${session.id}/${agent.id}`};
  }
  const port = await freePort();
  const network = join(tmp,"network.yaml");
  writeFileSync(network, `devices:\n${Object.entries(devices).map(([id,d]) => `  ${id}:\n    kind: url\n    url: http://127.0.0.1:${d.port}\n    token_env: TOKEN_${id.toUpperCase()}\n`).join("")}`);
  const hubHome = join(tmp,"hub"); mkdirSync(hubHome);
  run([resolve(app,"apps/fleet-web-hub/src/main.ts"),"--port",String(port),...(process.env.DOCK_DEV ? ["--dev"] : [])],{FLEET_HOME:hubHome,FLEET_NETWORK_FILE:network,TOKEN_NORTH:devices.north.token,TOKEN_SOUTH:devices.south.token},app);
  const base = `http://localhost:${port}`;
  await ready(`${base}/api/network`);
  await fetch(`${base}/api/ui-state/layout.dock`,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({value:true})});
  browser = await chromium.launch({...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {channel:"chrome"}),headless:true});
  const page = await browser.newPage({viewport:{width:1700,height:1100}});
  const errors = []; page.on("pageerror",e=>errors.push(e.message));
  const manifest = (broken=false) => ({id:broken ? "broken-fixture" : "context-fixture",version:"1.0.0",title:broken?"Broken fixture":"Context fixture",activation:"core",active:true,runtime:{uiEntry:broken?"broken.js":"owner.js"},components:{extensions:[],tools:[],jobs:[],ui:[{id:"owner",title:broken?"Broken panel":"Owner panel",icon:"puzzle"}]}});
  await page.route("**/api/devices/*/v1/packs", async route => {
    await sleep(120); // Exercises catalog-before-module sequencing.
    await route.fulfill({json:[manifest(),manifest(true)]});
  });
  await page.route("**/api/devices/*/v1/packs/*/assets/*", async route => {
    if (route.request().url().includes("broken.js")) { await route.fulfill({status:500,body:"fixture module failure"}); return; }
    await sleep(120);
    await route.fulfill({contentType:"text/javascript",body:`
      class OwnerFixture extends HTMLElement {
        static get observedAttributes() { return ['device-id','session-id','agent-id']; }
        connectedCallback() { this.paint(); }
        attributeChangedCallback() { this.paint(); }
        paint() { this.textContent = ['device-id','session-id','agent-id'].map(k => k + '=' + this.getAttribute(k)).join(' | '); }
      }
      if (!customElements.get('fleet-owner-fixture')) customElements.define('fleet-owner-fixture', OwnerFixture);
      export const panels = { owner: 'fleet-owner-fixture' };
    `});
  });
  const chat = () => page.locator(".chat-panel:visible");
  const north = devices.north, south = devices.south;
  const panel = (kind,d) => page.locator(`.${kind}-panel[data-panel-owner="${d.key}"]`);
  const tab = name => {
    const [label, conversation] = name.includes(" · ") ? name.split(" · ") : [undefined, name];
    const [workspace, agent] = conversation.split(" — ");
    return page.getByRole("tab",{name:`${name.includes("North workspace") ? "north" : "south"} > ${workspace} > ${label ? `${label} · ${agent}` : agent}`,exact:true});
  };
  const switchChat = async name => {
    const t = tab(name);
    await t.click();
    const key = await t.getAttribute("data-tab-panel-id");
    await expect(t).toHaveClass(/dv-active-tab/);
    await expect(page.locator(`[data-chat-key="${key}"] .chat-panel`)).toBeVisible();
  };
  const open = async name => {
    const key = await page.locator('.dv-active-tab[data-tab-panel-id^="chat:"]').getAttribute("data-tab-panel-id");
    const owner = page.locator(`[data-chat-key="${key}"] .chat-panel`);
    await expect(owner).toBeVisible();
    const inline = owner.locator(".conversation-panels > .panel-shortcut").filter({hasText:new RegExp(`^${name}$`)});
    if (await inline.count()) await inline.click();
    else {
      await owner.locator(".panels-trigger").click();
      await page.locator(".panels-menu:visible button").filter({hasText:new RegExp(`^${name}$`)}).click();
    }
  };
  await page.goto(base);
  await expect(chat()).toBeVisible({timeout:30000});
  await step("panel picker belongs to the conversation, not the global toolbar",async()=>{
    await expect(page.locator(".top-actions .panels-trigger")).toHaveCount(0);
    await expect(chat().locator(".conversation-panels")).toBeVisible();
  });
  await step("Session populates with the correct session, directory, model and agent details",async()=>{
    await open("Session");
    const session = panel("session",north);
    await expect(session).toBeVisible();
    await expect(session.locator(".session-heading h1")).toHaveText("North workspace",{timeout:15000});
    await expect(session.locator(".cwd-button")).toContainText(north.work);
    await expect(session.locator(".model-button strong")).toHaveText("Faux Echo",{timeout:15000});
    await expect(session.locator(".dock-panel-context")).toHaveCount(0);
    await expect(tab("Session · North workspace — Main")).toHaveCount(1);
  });
  await step("Session stays pinned when another device's conversation is selected",async()=>{
    await page.locator(".tree-row.device").filter({hasText:"south"}).locator("button.chev").click();
    await page.locator(".tree-row.session .name").filter({hasText:"South workspace"}).click();
    await expect(tab("South workspace — Main")).toHaveClass(/dv-active-tab/);
    await expect(chat().locator(".conversation-heading")).toHaveText("Main");
    await expect(panel("session",north).locator(".session-heading h1")).toHaveText("North workspace");
    await open("Session");
    await expect(panel("session",south).locator(".session-heading h1")).toHaveText("South workspace",{timeout:15000});
    await expect(tab("Session · North workspace — Main")).toHaveCount(1);
    await expect(tab("Session · South workspace — Main")).toHaveCount(1);
  });
  await step("Session configuration changes only its owning agent",async()=>{
    await tab("Session · North workspace — Main").click();
    await panel("session",north).locator("select[aria-label='Thinking level']").selectOption("high");
    await expect.poll(async()=> (await north.request(`sessions/${north.session.id}/agents/${north.agent.id}/config`)).thinkingLevel).toBe("high");
    const other = await south.request(`sessions/${south.session.id}/agents/${south.agent.id}/config`);
    expect(other.thinkingLevel).not.toBe("high");
  });
  await step("Session's model picker inherits its owner, not the global selection",async()=>{
    await switchChat("South workspace — Main");
    await panel("session",north).locator(".model-button").click();
    const picker = page.locator("dialog.model-dialog:visible");
    await expect(picker.locator(".eyebrow")).toContainText("north");
    const changed = page.waitForResponse(r => r.url().includes(`/api/devices/north/v1/sessions/${north.session.id}/agents/${north.agent.id}/config`) && r.request().method() === "PATCH");
    await picker.locator(".model-list button").filter({hasText:"Faux Echo"}).click();
    expect((await changed).ok()).toBe(true);
    await expect(picker).toHaveCount(0);
  });
  await step("Tools contents and writes remain scoped to their opener",async()=>{
    await switchChat("South workspace — Main");
    await open("Tools");
    const tools = page.locator(`[data-panel-owner="${south.key}"]`).filter({has:page.locator(".tool-row")});
    await expect(tools.locator(".tool-row").first()).toBeVisible({timeout:15000});
    await switchChat("North workspace — Main");
    await tools.getByRole("switch",{name:"Read only"}).click();
    await expect.poll(async()=> (await south.request(`sessions/${south.session.id}/agents/${south.agent.id}/config`)).readOnly).toBe(true);
    expect((await north.request(`sessions/${north.session.id}/agents/${north.agent.id}/config`)).readOnly).not.toBe(true);
  });
  await step("State loads the owning device's shared state rather than the globally selected device",async()=>{
    await switchChat("North workspace — Main"); await open("State");
    const state = page.locator(`[data-panel-owner="${north.key}"]`).filter({has:page.locator(".state-workspace")});
    await expect(state.locator("textarea")).toHaveValue(/north/, {timeout:15000});
    await switchChat("South workspace — Main");
    await expect(state.locator("textarea")).toHaveValue(/north/);
    await open("State");
    const other = page.locator(`[data-panel-owner="${south.key}"]`).filter({has:page.locator(".state-workspace")});
    await expect(other.locator("textarea")).toHaveValue(/south/, {timeout:15000});
  });
  await step("State saves through its owning device even after another conversation is selected",async()=>{
    await tab("State · North workspace — Main").click();
    const state = page.locator(`[data-panel-owner="${north.key}"]`).filter({has:page.locator(".state-workspace")});
    await switchChat("South workspace — Main");
    await state.locator("textarea").fill(JSON.stringify({ownerMarker:"north-edited"}));
    const saved = page.waitForResponse(r => r.url().includes(`/api/devices/north/v1/sessions/${north.session.id}/agents/${north.agent.id}/state`) && r.request().method() === "POST");
    await state.getByRole("button",{name:"Save JSON"}).click();
    expect((await saved).ok()).toBe(true);
    await expect(state.getByRole("button",{name:"Save JSON"})).toBeDisabled();
    await tab("State · South workspace — Main").click();
    await expect(page.locator(`[data-panel-owner="${south.key}"]`).filter({has:page.locator(".state-workspace")}).locator("textarea")).toHaveValue(/south/);
  });
  await step("Tasks starts jobs on its owner, not the last selected conversation",async()=>{
    await switchChat("North workspace — Main"); await open("Tasks");
    const tasks = page.locator(`[data-panel-owner="${north.key}"]`).filter({has:page.locator(".tasks-panel")});
    const run = tasks.locator('[data-job="workspace-snapshot"] .job-def-run');
    await expect(run).toBeEnabled({timeout:15000});
    await switchChat("South workspace — Main");
    const started = page.waitForResponse(r => r.url().includes(`/api/devices/north/v1/sessions/${north.session.id}/agents/${north.agent.id}/jobs`) && r.request().method() === "POST");
    await run.click();
    const response = await started; expect(response.ok()).toBe(true);
    const { taskId } = await response.json();
    await expect(page.locator(`[data-chat-key="${north.key}"] [data-job-run="${taskId}"]`)).toContainText("Completed",{timeout:30000});
  });
  await step("Extend fetches the owning agent's extensions and renders its device's pack catalog",async()=>{
    await switchChat("South workspace — Main");
    const loaded = page.waitForResponse(r => r.url().includes(`/api/devices/south/v1/sessions/${south.session.id}/agents/${south.agent.id}/extensions`) && r.request().method() === "GET");
    await open("Extend");
    expect((await loaded).ok()).toBe(true);
    const ext = page.locator(`[data-panel-owner="${south.key}"]`).filter({has:page.locator(".extensions-panel")});
    await expect(ext).toContainText("Context fixture");
    await expect(ext).not.toContainText("Loading agent extensions");
    await switchChat("North workspace — Main");
    await expect(tab("Extend · South workspace — Main")).toHaveCount(1);
  });
  await step("custom modules load after delayed catalogs and receive explicit device/session/agent attributes",async()=>{
    await switchChat("North workspace — Main"); await open("Owner panel");
    const owner = panel("pack",north).locator("fleet-owner-fixture");
    await expect(owner).toContainText(`session-id=${north.session.id}`,{timeout:15000});
    await expect(owner).toContainText("device-id=north");
    await expect(owner).toContainText(`agent-id=${north.agent.id}`);
    const header = page.locator(".dock-inspector-pane:visible > .panel-context-header");
    await expect(header.locator(".panel-crumb")).toHaveText("Owner panel");
    await expect(header.locator(".panel-crumb svg")).toHaveCount(1);
    await expect(header.locator(".chat-header-actions, .conversation-panels")).toHaveCount(0);
    await expect(header.locator(".conversation-heading")).not.toContainText("North workspace");
    await switchChat("South workspace — Main");
    await expect(owner).toContainText("device-id=north");
    await open("Owner panel");
    await expect(panel("pack",south).locator("fleet-owner-fixture")).toContainText("device-id=south",{timeout:15000});
    await tab("Owner panel · North workspace — Main").click();
    await expect(owner).toContainText("device-id=north");
  });
  await step("a failed custom module shows an error instead of an endless loading panel",async()=>{
    await switchChat("North workspace — Main"); await open("Broken panel");
    await expect(page.locator(".pack-panel:visible [role=alert]")).toBeVisible({timeout:15000});
    await expect(page.locator(".pack-panel:visible")).not.toContainText("Loading panel…");
  });
  await step("same-session agents get distinct inspector instances",async()=>{
    await switchChat("North workspace — Main");
    await page.locator(".tree-row.agent .name").filter({hasText:"north sibling"}).click();
    await expect(chat().locator(".chat-header")).toContainText("north sibling");
    await open("Session");
    const siblingKey = `chat:north/${north.session.id}/${north.sibling.id}`;
    const session = page.locator(`.session-panel[data-panel-owner="${siblingKey}"]`);
    await expect(tab("Session · North workspace — north sibling")).toHaveCount(1);
    await expect(session.locator("select[aria-label='Thinking level']")).not.toHaveValue("high");
    await expect(tab("Session · North workspace — Main")).toHaveCount(1);
  });
  await step("contextual panels survive reload and closing their originating chat",async()=>{
    await sleep(1000); await page.reload();
    await expect(tab("Session · North workspace — north sibling")).toBeVisible({timeout:20000});
    await tab("Session · North workspace — Main").click();
    await expect(panel("session",north).locator(".session-heading h1")).toHaveText("North workspace");
    const original = tab("North workspace — Main"); await original.hover(); await original.locator(".dv-default-tab-action").click();
    await expect(panel("session",north).locator(".cwd-button")).toContainText(north.work);
    await tab("Owner panel · South workspace — Main").click();
    await expect(panel("pack",south).locator("fleet-owner-fixture")).toContainText("device-id=south",{timeout:15000});
  });
  await step("device tabs remain independent and New session targets the displayed device", async()=>{
    const count = await page.locator('.dv-tab[data-tab-panel-id^="chat:"]').count();
    for (const id of ["north", "south"]) {
      await page.locator(".dock-locked-sidebar .tree-row.device .name").filter({hasText:new RegExp(`^${id}$`)}).click();
      await expect(page.getByRole("region",{name:"Device overview"}).locator("h1")).toHaveText(id);
    }
    const northTab = page.getByRole("tab",{name:"north > Device",exact:true});
    const southTab = page.getByRole("tab",{name:"south > Device",exact:true});
    await northTab.click();
    const overview = page.getByRole("region",{name:"Device overview"});
    await expect(overview.locator("h1")).toHaveText("north");
    await overview.getByRole("button",{name:"New session",exact:true}).click();
    await expect(page.getByLabel("Device",{exact:true})).toHaveValue("north");
    await page.getByRole("button",{name:"Close new session",exact:true}).click();
    await expect(southTab).toHaveCount(1);
    await expect(page.locator('.dv-tab[data-tab-panel-id^="chat:"]')).toHaveCount(count);
  });
  expect(errors).toEqual([]);
  console.log(`ALL PASS (${checks} contextual panel checks; no runtime errors)`);
} catch(e) { console.error(e); process.exitCode=1; }
finally { await browser?.close(); await close(); }
