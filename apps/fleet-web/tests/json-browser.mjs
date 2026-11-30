// Run with the frontend Vite server on port 5173.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 700 } });
  const changes = [];
  await page.route("**/state", async (route) => {
    const change = route.request().postDataJSON();
    changes.push(change);
    await route.fulfill({ json: { value: change.value ?? {}, revision: 3 } });
  });
  await page.goto("http://127.0.0.1:5173/verification/");
  const source = JSON.stringify({
    ok: true,
    hostile: "<script>window.pwned=true</script>",
    nested: { a: [null, 1] },
  });
  await page.locator("textarea").first().fill(source);
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  assert.match(await page.locator(".scalar-row").filter({hasText: "ok"}).first().innerText(), /true/);
  assert.equal(await page.locator(".scalar-row summary").count(), 0);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  assert.equal(await page.locator("textarea").first().inputValue(), source);
  for (const text of [
    "[".repeat(80) + "0" + "]".repeat(80),
    "[".repeat(10000) + "0" + "]".repeat(10000),
    JSON.stringify({ large: "x".repeat(210000) }),
  ]) {
    await page.locator("textarea").first().fill(text);
    await page.getByRole("button", { name: "Switch", exact: true }).click();
    assert.ok((await page.locator(".json-view").first().innerText()).length > 0);
    if (text.startsWith("[".repeat(65))) {
      assert.match(await page.locator(".json-view").first().innerText(), /Deep payload/);
      assert.equal(await page.locator(".json-view").first().locator("pre").textContent(), text);
    }
    await page.getByRole("button", { name: "Switch", exact: true }).click();
    assert.equal(await page.locator("textarea").first().inputValue(), text);
  }
  await page.locator("textarea").first().fill("x".repeat(20001));
  assert.match(await page.getByRole("status").first().innerText(), /highlighting disabled/);
  assert.equal((await page.locator("textarea").first().inputValue()).length, 20001);
  await page
    .locator("textarea")
    .first()
    .fill('[{"name":"Alice","ok":true},{"name":"Bob","ok":false}]');
  await page.locator("#result summary").first().click();
  await page.locator("#result").getByRole("button", { name: "Table", exact: true }).click();
  assert.match(await page.locator("#result table").innerText(), /Alice/);
  assert.match(await page.locator("#result table").innerText(), /Bob/);
  for (const text of [
    "{}",
    "[]",
    "null",
    "true",
    "12",
    '"<img src=x onerror=alert(1)>"',
    '[1,{"x":true},null]',
  ]) {
    await page.locator("textarea").first().fill(text);
    await page.getByRole("button", { name: "Switch", exact: true }).click();
    assert.ok((await page.locator(".json-view").first().innerText()).length > 0);
    if (text.startsWith("[".repeat(65))) {
      assert.match(await page.locator(".json-view").first().innerText(), /Deep payload/);
      assert.equal(await page.locator(".json-view").first().locator("pre").textContent(), text);
    }
    assert.equal(await page.locator(".json-view").first().locator("img,script").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole("button", { name: "Switch", exact: true }).click();
    assert.equal(await page.locator("textarea").first().inputValue(), text);
  }
  await page
    .locator("textarea")
    .first()
    .fill(JSON.stringify({ a: { a: { a: { a: { a: { a: { a: "bottom" } } } } } } }));
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  for (let depth = 0; depth < 6; depth++) {
    await page.locator(".json-view").first().locator("summary").last().click();
  }
  await page
    .getByText("Depth limit reached (6 levels): full subtree shown as raw text.")
    .first()
    .waitFor();
  assert.match(await page.locator(".json-view").first().innerText(), /bottom/);
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  // Prototype names are ordinary, initially collapsed JSON fields.
  await page
    .locator("textarea")
    .first()
    .fill('{"__proto__":{"safe":true},"constructor":{"safe":true},"toString":{}}');
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  const view = page.locator(".json-view").first();
  for (const key of ["__proto__", "constructor", "toString"]) {
    const summary = view.locator(":scope > details > summary").filter({ hasText: key });
    const detail = summary.locator("..");
    assert.equal(await detail.getAttribute("open"), null);
    assert.equal(await detail.locator(".json-view").count(), 0);
    await summary.focus();
    await page.keyboard.press("Enter");
    assert.notEqual(await detail.getAttribute("open"), null);
    await detail.locator(".json-view").waitFor();
    await summary.click();
    assert.equal(await detail.getAttribute("open"), null);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("button", { name: "Switch", exact: true }).click();
  await page.locator("textarea").first().fill('{"completed":true}');
  assert.equal(await page.locator("#transcript .json-view").count(), 0);
  await page.getByRole("button", { name: "Complete transcript", exact: true }).click();
  await page.locator("#transcript .json-view").waitFor();
  await page.locator("textarea").first().fill('Prose {"completed":true}');
  await page.locator("#transcript .markdown").waitFor();
  assert.equal(await page.locator("#transcript .json-view").count(), 0);
  const inspector = page.locator("#inspector");
  await inspector.locator("textarea").fill('{"draft":true}');
  await inspector.getByRole("tab", { name: "Visualizer", exact: true }).click();
  assert.match(await inspector.innerText(), /Unsaved draft/);
  await inspector.getByRole("tab", { name: "Editor", exact: true }).click();
  assert.equal(await inspector.locator("select:enabled").count(), 0);
  await inspector.getByRole("tab", { name: "Raw JSON", exact: true }).click();
  assert.equal(await inspector.locator("textarea").inputValue(), '{"draft":true}');
  await page.evaluate(() => window.fixture.conflict());
  assert.equal(await inspector.getByRole("button", { name: "Save JSON", exact: true }).count(), 0);
  await inspector.getByRole("tab", { name: "Editor", exact: true }).click();
  assert.ok(await inspector.getByRole("button", { name: "Save JSON", exact: true }).isDisabled());
  await inspector.getByRole("tab", { name: "Raw JSON", exact: true }).click();
  await inspector.getByRole("button", { name: "Load latest", exact: true }).click();
  assert.match(await inspector.locator("textarea").inputValue(), /latest/);
  await inspector.locator("textarea").fill("{");
  await inspector.getByRole("button", { name: "Reset", exact: true }).click();
  assert.match(await inspector.locator("textarea").inputValue(), /latest/);
  await inspector.locator("textarea").fill("{");
  await inspector.getByRole("tab", { name: "Editor", exact: true }).click();
  await inspector.getByRole("button", { name: "Save JSON", exact: true }).click();
  await inspector.getByRole("alert").waitFor();
  assert.equal(changes.length, 0);
  await inspector.getByRole("button", { name: "Reset", exact: true }).click();
  await page.evaluate(() => window.fixture.set({ items: [], count: 1 }));
  await inspector.getByRole("tab", { name: "Editor", exact: true }).click();
  await inspector.getByRole("button", { name: "Increment /count", exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(changes.at(-1).operation, "increment");
  await inspector.getByLabel("Type of /count", { exact: true }).selectOption("string");
  await page.waitForTimeout(100);
  assert.equal(changes.at(-1).operation, "update");
  await inspector.getByRole("button", { name: "Delete /count", exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(changes.at(-1).operation, "delete");
  await inspector.getByRole("button", { name: "Add item to /items", exact: true }).click();
  await inspector.getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(changes.at(-1).operation, "create");
  console.log("JSON browser coverage passed");
} finally {
  await browser.close();
}
