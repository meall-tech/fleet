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
// Focused inspector navigation matrix. Requires an already-built frontend.
const tmp = mkdtempSync(join(tmpdir(), "fleet-inspector-"));
const work = join(tmp, "work"); mkdirSync(work);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(done => { const s = createServer().listen(0, "127.0.0.1", () => { const port = s.address().port; s.close(() => done(port)); }); });
const { run, close } = disposableProcesses(tmp);
async function waitHttp(url) { for (let i=0;i<150;i++) { try { if ((await fetch(url)).ok) return; } catch {} await sleep(100); } throw Error(url); }
let browser;
try {
const port = await freePort(), hubPort = await freePort(), tok = randomBytes(24).toString("hex");
const home = join(tmp,"backend"); mkdirSync(home);
const backend = run([resolve(backendDir,"src/main.ts"),"--port",String(port),"--host","127.0.0.1"], {FLEET_HOME:home,FLEET_DATA_DIR:home,FLEET_ENV_FILE:join(home,"none.env"),FLEET_TOKEN:tok,FLEET_PROVIDER:"faux",FLEET_START_DIRS:work}, backendDir);
await waitHttp(`http://127.0.0.1:${port}/healthz`).catch(e=>{console.error(backend.log());throw e;});
async function post(path, body) { const r = await fetch(`http://127.0.0.1:${port}/v1/${path}`, {method:"POST",headers:{authorization:`Bearer ${tok}`,"content-type":"application/json"},body:JSON.stringify(body)}); if(!r.ok) throw Error(await r.text()); return r.json(); }
for (const name of ["First", "Second", "Empty"]) await post("sessions", {name,cwd:work,model:{provider:"faux",modelId:"echo"}});
writeFileSync(join(tmp,"network.yaml"),`devices:\n  box:\n    kind: url\n    url: http://127.0.0.1:${port}\n    token_env: TOKEN\n`);
mkdirSync(join(tmp,"hub"));
run([resolve(app,"apps/fleet-web-hub/src/main.ts"),"--port",String(hubPort)],{FLEET_HOME:join(tmp,"hub"),FLEET_NETWORK_FILE:join(tmp,"network.yaml"),TOKEN:tok},app);
const base=`http://localhost:${hubPort}`; await waitHttp(`${base}/api/network`);
browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"}),headless:true});
for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:1000}});
 // Transport-only empty-session fixture; real UI/store still handles navigation.
 await page.route("**/api/network", async route => {
  const response=await route.fetch(); const data=await response.json();
  function visit(value) { if(!value || typeof value!=="object") return; if(value.name==="Empty" && Array.isArray(value.agents)) value.agents=[]; for(const child of Object.values(value)) visit(child); }
  visit(data); await route.fulfill({response,json:data});
 });
 await page.goto(base);
 const network=async()=>{if(!await page.locator(".network-sidebar").isVisible() || await page.locator(".network-sidebar.collapsed").count() || (width<760 && !await page.locator(".network-sidebar.open").count())) await page.getByLabel("Toggle network",{exact:true}).click();};
 await network();
 const first=page.locator(".tree-row.session").filter({hasText:"First"});
 const second=page.locator(".tree-row.session").filter({hasText:"Second"});
 await expect(first).toBeVisible({timeout:15000}); await first.locator(".name").click();
 const inspector=page.locator(".inspector");
 async function open(){ if(width<760) await page.getByLabel("Toggle inspector",{exact:true}).click(); else if(await inspector.locator(".panel-rail").count()) await page.getByLabel("Expand inspector",{exact:true}).click(); await expect(inspector).not.toHaveClass(/collapsed/); }
 for(const kind of ["session","agent"]) {
  await open(); await network();
  if(kind==="agent" && await second.getAttribute("aria-expanded")!=="true") await second.locator("button.chev").click();
  const target=kind==="session"?second:page.locator(".tree-row.agent").last();
  await target.locator(".name").click();
  if(width<760) {await expect(page.locator(".inspector.overlay")).toHaveCount(0);await expect(page.locator(".inspector-backdrop")).toHaveCount(0);} else await expect(inspector).not.toHaveClass(/collapsed/);
  console.log(`PASS changed ${kind} width=${width}`);
  await network(); await first.locator(".name").click();
 }
 await open(); await network(); await first.locator(".name").click();
 // Opening the network drawer closes the inspector (#80: one mobile sidebar).
 if(width<760) await expect(page.locator(".inspector.overlay")).toHaveCount(0); else await expect(inspector).not.toHaveClass(/collapsed/);
 console.log(`PASS unchanged conversation width=${width}`);
 await network(); await page.locator('.tree-row.device .name').click();
 await expect(page.getByRole("region",{name:"Device overview",exact:true})).toBeVisible();
 await page.getByRole("region",{name:"Device overview",exact:true}).getByRole("button",{name:"Main",exact:true}).first().click();
 // Opening the network drawer closes the inspector (#80: one mobile sidebar).
 if(width<760) await expect(page.locator(".inspector.overlay")).toHaveCount(0); else await expect(inspector).not.toHaveClass(/collapsed/);
 console.log(`PASS device overview width=${width}`);
 await network(); await page.locator(".tree-row.session").filter({hasText:"Empty"}).locator(".name").click();
 // Opening the network drawer closes the inspector (#80: one mobile sidebar).
 if(width<760) await expect(page.locator(".inspector.overlay")).toHaveCount(0); else await expect(inspector).not.toHaveClass(/collapsed/);
 console.log(`PASS empty session width=${width}`);
 await page.close();
}
} finally { await browser?.close(); await close(); }
