// Run from apps/fleet-web: node --import tsx tests/title-runtime.mjs
// Disposable real core + hub + Chrome. No production state or credentials.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const { chromium, expect } = createRequire(import.meta.url)("@playwright/test");
import { createServer } from "node:net";
const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
const corePort = await freePort();
const hubPort = await freePort();
const root = mkdtempSync(tmpdir() + "/i15-web-");
const repo = resolve("../..");
const env = {
  ...process.env,
  FLEET_HOME: root,
  FLEET_DATA_DIR: root + "/data",
  FLEET_NETWORK_FILE: root + "/network.yaml",
  FLEET_ENV_FILE: root + "/none.env",
  FLEET_TOKEN: "a".repeat(48),
  FLEET_PROVIDER: "faux",
  FLEET_START_DIRS: root,
  FLEET_DEVICE_NAME: "local",
};
writeFileSync(root + "/network.yaml", "devices: {}\n");
const children = [];
const start = (cwd, args) => {
  const p = spawn(process.execPath, ["--import", "tsx", ...args], {
    cwd,
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  children.push(p);
  return p;
};
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
try {
  start(repo + "/apps/fleet-backend", [
    "src/main.ts",
    "--port",
    String(corePort),
    "--host",
    "127.0.0.1",
  ]);
  let client;
  const { DpiClient } = await import("../../fleet-sdk/src/client.ts");
  client = new DpiClient(`http://127.0.0.1:${corePort}`, env.FLEET_TOKEN);
  for (let i = 0; i < 100; i++) {
    try {
      await client.device();
      break;
    } catch {
      await delay(200);
    }
  }
  const { NetworkRegistry } = await import(
    "../../fleet-sdk/src/node/registry.ts"
  );
  process.env.FLEET_HOME = root;
  new NetworkRegistry().upsert({
    id: "local",
    url: `http://127.0.0.1:${corePort}`,
    token: env.FLEET_TOKEN,
  });
  const build = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/build-pack.ts",
      "tests/fixtures/subagent-title",
      "--out",
      root + "/fixture.zip",
    ],
    { cwd: repo + "/apps/fleet-backend", encoding: "utf8" },
  );
  if (build.status !== 0) throw Error(build.stderr);
  const { readFileSync } = await import("node:fs");
  await client.installPack(new Uint8Array(readFileSync(root + "/fixture.zip")));
  await client.activatePack("title-smoke-fixture");
  const info = await client.device();
  const session = await client.createSession({
    name: "Title runtime proof",
    cwd: root,
    model: { provider: info.models[0].provider, modelId: info.models[0].id },
  });
  const agents = await client.session(session.id).agents();
  await client.agent(session.id, agents[0].id).startJob("title-smoke");
  let rows;
  for (let i = 0; i < 100; i++) {
    rows = await client.session(session.id).agents();
    if (rows.length >= 3) break;
    await delay(200);
  }
  console.log("ROWS", JSON.stringify(rows));
  start(repo + "/apps/fleet-web", [
    "apps/fleet-web-hub/src/main.ts",
    "--dev",
    "--port",
    String(hubPort),
    "--host",
    "127.0.0.1",
  ]);
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${hubPort}/api/network`)).ok) break;
    } catch {}
    await delay(200);
  }
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
  });
  await page.goto(`http://127.0.0.1:${hubPort}`);
  await page.getByText("Title runtime proof", { exact: true }).first().click();
  await page.getByText("Reviewer title proof", { exact: true }).first().click();
  await expect(page.locator(".crumb-name").last()).toHaveText(
    "Reviewer title proof",
  );
  console.log("PASS actual Web titled navigation");
  await page.getByRole("button", { name: "Rename agent", exact: true }).click();
  await page
    .getByLabel("Agent name", { exact: true })
    .fill("Operator reviewer");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(page.locator(".crumb-name").last()).toHaveText(
    "Operator reviewer",
  );
  await page.reload();
  await expect(page.locator(".crumb-name").last()).toHaveText(
    "Operator reviewer",
  );
  console.log("PASS operator rename persists after reload");
  const stopped = new Promise((resolve) => children[0].once("exit", resolve));
  children[0].kill();
  await stopped;
  start(repo + "/apps/fleet-backend", [
    "src/main.ts",
    "--port",
    String(corePort),
    "--host",
    "127.0.0.1",
  ]);
  for (let i = 0; i < 100; i++) {
    try {
      await client.device();
      break;
    } catch {
      await delay(200);
    }
  }
  await page.reload();
  await expect(page.locator(".crumb-name").last()).toHaveText(
    "Operator reviewer",
    { timeout: 20000 },
  );
  console.log("PASS operator rename persists after core restart");

  const fallback = rows.find((r) => r.kind === "subagent" && !r.named);
  await page.getByText(fallback.name, { exact: true }).first().click();
  await expect(page.locator(".crumb-name").last()).toHaveText(fallback.name);
  console.log("PASS untitled fallback navigation");
  await page.getByText("Main", { exact: true }).first().click();
  await expect(page.locator(".crumb-name").last()).toHaveText("Main");
  console.log("PASS root fallback navigation");
  await page.screenshot({ path: root + "/web.png" });
} finally {
  await browser?.close();
  for (const p of children) p.kill();
  console.log("ROOT", root);
}
