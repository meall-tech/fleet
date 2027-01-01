import { assertWorkspaceSelection } from "./workspace-selection-ui.mjs";
import { disposableProcesses } from "./disposable-processes.mjs";
import { createServer } from "node:net";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { chromium, expect } from "@playwright/test";
const app = resolve(import.meta.dirname, "..");
const backendDir = resolve(app, "../fleet-backend");
const tmp = mkdtempSync(join(tmpdir(), "fleet-mobile-tabs-"));
const work = join(tmp, "work"); mkdirSync(work);
const { run, close } = disposableProcesses(tmp);
const freePort = () => new Promise(done => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ready(url) { for(let i=0;i<200;i++){try{if((await fetch(url)).ok)return}catch{}await sleep(100)}throw Error(url); }
let browser;
let checks = 0;
const step = async (label, fn) => { await fn(); checks++; console.log(`PASS ${label}`); };
try {
 const port=await freePort(), hubPort=await freePort(), token=randomBytes(24).toString("hex");
 const home=join(tmp,"backend"); mkdirSync(home);
 const backend=run([resolve(backendDir,"src/main.ts"),"--port",String(port),"--host","127.0.0.1"],{FLEET_HOME:home,FLEET_DATA_DIR:home,FLEET_ENV_FILE:join(home,"none.env"),FLEET_TOKEN:token,FLEET_PROVIDER:"faux",FLEET_START_DIRS:work},backendDir);
 await ready(`http://127.0.0.1:${port}/healthz`).catch(e=>{console.error(backend.log());throw e});
 async function post(path,body) { const r=await fetch(`http://127.0.0.1:${port}/v1/${path}`,{method:"POST",headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},body:JSON.stringify(body)});if(!r.ok)throw Error(await r.text());return r.json(); }
 const first=await post("sessions",{name:"Mobile one",cwd:work,model:{provider:"faux",modelId:"echo"}});
 const second=await post("sessions",{name:"Mobile two",cwd:work,model:{provider:"faux",modelId:"echo"}});
 const root=first.agents.find(a=>a.kind==="root"), other=second.agents.find(a=>a.kind==="root");
 const sibling=await post(`sessions/${first.id}/agents`,{name:"Sibling"});
 writeFileSync(join(tmp,"network.yaml"),`devices:\n  box:\n    kind: url\n    url: http://127.0.0.1:${port}\n    token_env: TOKEN\n`);
 mkdirSync(join(tmp,"hub"));
 run([resolve(app,"apps/fleet-web-hub/src/main.ts"),"--port",String(hubPort),...(process.env.DOCK_DEV?["--dev"]:[])],{FLEET_HOME:join(tmp,"hub"),FLEET_NETWORK_FILE:join(tmp,"network.yaml"),TOKEN:token},app);
 const base=`http://localhost:${hubPort}`;await ready(`${base}/api/network`);
 for(const [key,value] of [["layout.dock",true],["tree.selected",{deviceId:"box",sessionId:first.id,agentId:root.id}]])
  await fetch(`${base}/api/ui-state/${key}`,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({value})});
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"}),headless:true});
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(base);
 const tab=name=>page.getByRole("tab",{name,exact:true});
 const firstTab=()=>tab("box > Mobile one > Main");
 const secondTab=()=>tab("box > Mobile two > Main");
 const siblingTab=()=>tab("box > Mobile one > Sibling");
 const chat=()=>page.locator(".mobile-conversation:visible .chat-panel");
 const input=()=>chat().locator(".composer textarea");
 const openTree=async()=>{await page.getByRole("button",{name:"Toggle network",exact:true}).click();};
 const agentRow=(session,id)=>page.locator(`.network-sidebar [data-key="box/s/${session}/a/${id}"] .name`);
 await step("mobile opens a flat conversation tab strip, never a dock grid",async()=>{
  await expect(firstTab()).toHaveAttribute("aria-selected","true",{timeout:20000});
  await expect(input()).toBeEnabled({timeout:20000});
  await expect(page.locator(".dock-workspace")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Browse conversations",exact:true})).toHaveCount(0);
 });
 await step("header actions have the requested order and stay right-aligned",async()=>{
  expect(await chat().locator(".chat-header-actions button").evaluateAll(els=>els.map(e=>e.getAttribute("aria-label")))).toEqual([
   "Rename agent","Notification options for this thread","Archive agent"]);
  const metrics=await chat().locator(".chat-header").evaluate(el=>({header:el.getBoundingClientRect().right,actions:el.querySelector(".chat-header-actions").getBoundingClientRect().right,height:el.getBoundingClientRect().height}));
  expect(metrics.header-metrics.actions).toBeLessThan(12);expect(metrics.height).toBe(44);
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
await step("sidebar selection adds tabs, closes the drawer, and preserves drafts",async()=>{
  await input().fill("first-only-draft");
  await openTree();
  await expect(page.locator(".network-sidebar.open")).toBeVisible();
  const sessionRow=page.locator(`[data-key="box/s/${second.id}"]`);
  await sessionRow.locator(".chev").click();
  await agentRow(second.id,other.id).click();
  await expect(secondTab()).toHaveAttribute("aria-selected","true");
  await expect(page.locator(".network-sidebar.open")).toHaveCount(0);
  await expect(input()).toBeEnabled({timeout:15000});await input().fill("second-only-draft");
  await firstTab().click();await expect(input()).toHaveValue("first-only-draft");
  await secondTab().click();await expect(input()).toHaveValue("second-only-draft");
 });
 await step("mobile headers highlight their title and active tabs highlight the full path in every theme", async()=>{
  await assertWorkspaceSelection(page, {header:chat().locator(".chat-header"), activeTab:secondTab(), inactiveTab:firstTab()});
 });
 await step("mobile Network exposes three exclusive filters side by side", async()=>{
  await openTree();
  const switcher = page.getByRole("radiogroup", {name:"Network views"});
  for (const name of ["Active", "Archive", "Everything"]) {
    await switcher.getByRole("radio", {name, exact:true}).click();
    await expect(switcher.locator('[aria-checked="true"]')).toHaveCount(1);
    await expect(switcher.locator('[aria-checked="true"]')).toHaveText(name);
  }
  const boxes = await switcher.getByRole("radio").evaluateAll(els=>els.map(el=>el.getBoundingClientRect().y));
  expect(new Set(boxes).size).toBe(1);
  await expect(page.getByRole("button", {name:"Collapse network", exact:true})).toHaveCount(0);
  await openTree();
 });
 await step("same-session agents are separate tabs; sends target the active agent",async()=>{
  await openTree();await agentRow(first.id,sibling.id).click();
  await expect(siblingTab()).toHaveAttribute("aria-selected","true");
  await expect(input()).toBeEnabled({timeout:15000});
  await input().fill("only-in-mobile-sibling");await input().press("Enter");
  await expect(chat().locator(".chat-scroll")).toContainText("only-in-mobile-sibling",{timeout:15000});
  await firstTab().click();await expect(input()).toHaveValue("first-only-draft");
  await expect(chat().locator(".chat-scroll")).not.toContainText("only-in-mobile-sibling");
 });
 await step("background tabs keep receiving updates without stealing selection",async()=>{
  await post(`sessions/${second.id}/agents/${other.id}/messages`,{content:"background-mobile-update",requestId:randomBytes(16).toString("hex"),waitMs:1000});
  await expect(firstTab()).toHaveAttribute("aria-selected","true");
  await secondTab().click();await expect(chat().locator(".chat-scroll")).toContainText("background-mobile-update",{timeout:15000});
  await expect(input()).toHaveValue("second-only-draft");
 });
 await step("mobile headers omit panel shortcuts; the right inspector follows the visible conversation",async()=>{
  await expect(chat().locator(".conversation-panels, .panels-trigger, .panel-shortcut")).toHaveCount(0);
  await page.getByRole("button",{name:"Toggle inspector",exact:true}).click();
  await page.getByRole("tablist",{name:"Session details",exact:true}).getByRole("tab",{name:"Session",exact:true}).click();
  await expect(page.locator(".inspector.overlay")).toBeVisible();
  await expect(page.locator(".inspector.overlay .session-heading h1")).toHaveText("Mobile two");
  await page.getByRole("button",{name:"Toggle inspector",exact:true}).click();
  await expect(page.locator('.mobile-conversation-tabs [role="tab"]')).toHaveCount(3);
 });
 await step("closing a tab preserves siblings and reopening reloads only that conversation",async()=>{
  await page.getByRole("button",{name:"Close box > Mobile one > Sibling",exact:true}).click();
  await expect(siblingTab()).toHaveCount(0);await expect(secondTab()).toHaveAttribute("aria-selected","true");
  await openTree();await agentRow(first.id,sibling.id).click();
  await expect(siblingTab()).toHaveAttribute("aria-selected","true");
  await expect(chat().locator(".chat-scroll")).toContainText("only-in-mobile-sibling",{timeout:15000});
 });
 await step("reload restores the flat tab list and selected conversation",async()=>{
  await sleep(900);await page.reload();
  await expect(siblingTab()).toHaveAttribute("aria-selected","true",{timeout:20000});
  await expect(firstTab()).toHaveCount(1);await expect(secondTab()).toHaveCount(1);
  await expect(input()).toBeEnabled({timeout:15000});
 });
 await step("owned subagents open their own mobile conversation tab",async()=>{
  await post(`sessions/${first.id}/agents/${root.id}/messages`,{content:"delegate: Mobile child",requestId:randomBytes(16).toString("hex"),waitMs:1000});
  let child;
  for(let i=0;i<100&&!child;i++) {
   const agents=await fetch(`http://127.0.0.1:${port}/v1/sessions/${first.id}/agents`,{headers:{authorization:`Bearer ${token}`}}).then(r=>r.json());
   child=agents.find(a=>a.kind==="subagent"&&a.ownerAgentId===root.id);
   if(!child)await sleep(100);
  }
  expect(child).toBeTruthy();
  await openTree();
  const parent=page.locator(`[data-key="box/s/${first.id}/a/${root.id}"]`);
  if(await parent.getAttribute("aria-expanded")==="false")await parent.locator(".chev").click();
  await agentRow(first.id,child.id).click();
  const childTab=tab(`box > Mobile one > ${child.name}`);
  await expect(childTab).toHaveAttribute("aria-selected","true");
  await expect(input()).toBeEnabled({timeout:15000});
  await expect(chat().locator(".conversation-heading")).toHaveText(child.name);
  await expect(chat().locator(".conversation-heading .lucide-corner-down-right")).toHaveCount(1);
  await page.getByRole("button",{name:`Close box > Mobile one > ${child.name}`,exact:true}).click();
  await expect(siblingTab()).toHaveAttribute("aria-selected","true");
 });
 await step("tabs are keyboard navigable and the mobile shell stays viewport-bounded",async()=>{
  await firstTab().focus();await page.keyboard.press("End");await expect(siblingTab()).toBeFocused();
  await page.keyboard.press("Home");await expect(firstTab()).toBeFocused();
  const metrics=await page.evaluate(()=>({document:document.documentElement.scrollWidth,width:innerWidth,height:document.documentElement.scrollHeight,viewport:innerHeight,composer:document.querySelector('.mobile-conversation:not([style*="display: none"]) .composer').getBoundingClientRect().bottom}));
  expect(metrics.document).toBeLessThanOrEqual(metrics.width+1);expect(metrics.height).toBeLessThanOrEqual(metrics.viewport+1);expect(metrics.composer).toBeLessThanOrEqual(metrics.viewport+1);
 });
 await step("device navigation keeps the open mobile conversations and drafts",async()=>{
  await firstTab().click();await input().fill("draft-through-device-page");
  await openTree();await page.locator(".network-sidebar .tree-row.device .name").first().click();
  await expect(page.getByRole("region",{name:"Device overview"})).toBeVisible();
  await openTree();await agentRow(first.id,root.id).click();
  await expect(firstTab()).toHaveAttribute("aria-selected","true");
  await expect(input()).toHaveValue("draft-through-device-page");
 });
 await step("narrow phones retain one horizontal tab row and no page-level overflow",async()=>{
  await page.setViewportSize({width:320,height:740});
  // ResizeObserver/Vue layout updates settle on the next animation frame in dev.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
  const metrics=await page.evaluate(()=>({document:document.documentElement.scrollWidth,width:innerWidth,
   tabs:document.querySelector('.mobile-conversation-tabs').getBoundingClientRect().height,
   height:document.documentElement.scrollHeight,viewport:innerHeight}));
  expect(metrics.document).toBeLessThanOrEqual(metrics.width+1);expect(metrics.tabs).toBe(36);expect(metrics.height).toBeLessThanOrEqual(metrics.viewport+1);
 });
 await step("closing all mobile tabs leaves the sidebar usable and conversations can be reopened",async()=>{
  while(await page.locator(".mobile-tab-close").count())await page.locator(".mobile-tab-close").first().click();
  await expect(page.locator(".mobile-conversation")).toHaveCount(0);
  await openTree();await agentRow(first.id,root.id).click();
  await expect(firstTab()).toHaveAttribute("aria-selected","true");
  await expect(input()).toBeEnabled({timeout:15000});
 });
 expect(errors).toEqual([]);console.log(`ALL PASS (${checks} mobile conversation checks)`);
} catch(e){console.error(e);process.exitCode=1;}
finally{await browser?.close();await close();}
