// Run against a hub connected to a disposable real Docker device.
import { chromium, expect } from "@playwright/test";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.goto(process.env.FLEET_URL ?? "http://127.0.0.1:4789");
  await page.getByRole("button", { name: "Create new session or agent", exact: true }).click();
  await page.locator(".creation-menu button").filter({ hasText: "New Session" }).click();
  await page
    .getByLabel("Device", { exact: true })
    .selectOption(process.env.FLEET_DEVICE ?? "issue41-verify");
  await page.getByLabel("Session name").fill("Issue41 JSON acceptance");
  await expect(page.getByLabel("Working directory", { exact: true })).not.toHaveValue("");
  await page.getByRole("button", { name: "Create session", exact: true }).click();
  await page.getByRole("tab", { name: "State", exact: true }).click();
  const editor = page.getByLabel("App State JSON");
  await expect(editor).toBeEnabled();
  await editor.fill('{"counter":1,"records":[{"name":"Docker","ok":true}]}');
  await page.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Shared App State saved.");
  await page.getByRole("tab", { name: "Visualizer", exact: true }).click();
  await expect(page.locator(".inspector .json-view")).toContainText("counter");
  await page.getByRole("tab", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Increment /counter", exact: true }).click();
  await expect(
    page.getByRole("spinbutton", { name: "Value of /counter", exact: true }),
  ).toHaveValue("2");
  await page.getByRole("tab", { name: "Raw JSON", exact: true }).click();
  await expect(editor).toHaveValue(/"counter": 2/);
  await editor.fill("{");
  await page.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  console.log("Docker-backed App State save, visualizer, helper update and invalid JSON passed");
} finally {
  await browser.close();
}
