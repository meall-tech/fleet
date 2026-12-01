import { spawn } from "node:child_process";
import { chromium, expect } from "@playwright/test";
const server = spawn(
  "node_modules/.bin/vite",
  ["--config", "apps/fleet-web-fe/vite.config.ts", "--port", "5198"],
  { stdio: "ignore" },
);
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch("http://127.0.0.1:5198/verification/connection.html")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch({ headless: true });
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto("http://127.0.0.1:5198/verification/connection.html");
    const status = page.locator(".sidebar-connection");
    for (const live of [false, true]) {
      await page.evaluate((live) => window.setLive(live), live);
      await expect(status).toHaveText(live ? "Connected" : "Reconnecting");
      await expect(status.locator("i")).toHaveClass(live ? "online" : "");
      const s = await status.boundingBox(),
        side = await page.locator(".network-sidebar").boundingBox(),
        tree = await page.locator(".tree-list").boundingBox();
      if (
        !s ||
        Math.abs(s.y + s.height - side.y - side.height) > 2 ||
        Math.abs(s.x - side.x) > 2 ||
        tree.y + tree.height > s.y + 1
      )
        throw Error(`placement failed at ${width}`);
    }
    await page.close();
    console.log(`PASS sidebar states and placement ${width}px`);
  }
} finally {
  await browser?.close();
  server.kill();
}
