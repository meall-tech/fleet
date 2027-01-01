import { expect } from "@playwright/test";

// Runs only against the disposable faux-provider fixture, never an operator's session.
export async function assertToolPreviews(page) {
  const chat = page.locator(".chat-panel:visible");
  const input = chat.locator(".composer textarea");
  async function send(text) {
    await input.fill(text);
    const button = chat.getByRole("button", {name:"Send message",exact:true});
    await expect(button).toBeEnabled(); await button.click();
  }
  const command = "printf 'preview-ok\\n' # " + "a long command comment ".repeat(22);
  await send("!"+command);
  const call = chat.locator(".tool-call").last();
  await expect(call.locator(".tool-status")).toHaveText("Done", {timeout:30000});
  await expect(call.locator(".tool-preview-command")).toHaveText(command.trim());
  await expect(call.locator(".tool-original-args")).toHaveCount(0);
  const sizes = await call.locator(".tool-preview-command").evaluate(el => ({font:parseFloat(getComputedStyle(el).fontSize),height:el.getBoundingClientRect().height,line:parseFloat(getComputedStyle(el).lineHeight),width:el.getBoundingClientRect().width,scroll:el.scrollWidth}));
  expect(sizes.font).toBe(12); expect(sizes.height).toBeLessThanOrEqual(3*sizes.line+1); expect(sizes.scroll).toBeLessThanOrEqual(sizes.width+1);
  const summary = call.locator(":scope > summary");
  const collapsedHeader = await summary.innerText();
  const collapsedHeight = (await summary.boundingBox()).height;
  await summary.click();
  await expect(call.locator(".tool-preview")).toBeVisible();
  expect(await summary.innerText()).toBe(collapsedHeader);
  expect((await summary.boundingBox()).height).toBe(collapsedHeight);
  await expect(call.locator(".shell-command")).toHaveCount(0);
  await expect(call.locator(".tool-section-label").first()).toHaveText("All input fields");
  const fields = call.locator(":scope > .json-view").first();
  expect(await fields.evaluate(el => getComputedStyle(el).fontSize)).toBe("12px");
  const switcher = fields.getByRole("radiogroup", {name:"JSON view"});
  await expect(switcher.getByRole("radio", {name:"Tree",exact:true})).toHaveAttribute("aria-checked","true");
  const raw = switcher.getByRole("radio", {name:"Raw",exact:true});
  await raw.click();
  expect(JSON.parse(await fields.locator("pre").innerText()).command).toBe(command.trim());
  await raw.press("ArrowLeft");
  await expect(switcher.getByRole("radio", {name:"Tree",exact:true})).toBeFocused();
  await expect(switcher.getByRole("radio", {name:"Tree",exact:true})).toHaveAttribute("aria-checked","true");
  await summary.click();
  // Probe real header CSS without running or stopping an agent for each status.
  const original = await call.getAttribute("data-tool-status");
  try {
    for (const expanded of [false,true]) {
      await call.evaluate((el, open) => el.open = open, expanded);
      for (const status of ["pending","running","sleeping","waiting","done","error"]) {
        await call.evaluate((el, status) => el.setAttribute("data-tool-status", status), status);
        const animation = await summary.evaluate(el => {const css=getComputedStyle(el,"::before");return {name:css.animationName,pointer:css.pointerEvents,background:css.backgroundImage};});
        const active = status === "pending" || status === "running";
        expect(animation.name).toBe(active ? "tool-running-shimmer" : "none");
        if (active) { expect(animation.pointer).toBe("none"); expect(animation.background).toContain("linear-gradient"); }
      }
    }
    await call.evaluate(el => el.setAttribute("data-tool-status","pending"));
    await page.emulateMedia({reducedMotion:"reduce"});
    expect(await summary.evaluate(el => getComputedStyle(el,"::before").animationName)).toBe("none");
  } finally {
    await call.evaluate((el, status) => {el.setAttribute("data-tool-status",status);el.open=false;}, original);
    await page.emulateMedia({reducedMotion:"no-preference"});
  }
  await send("!printf 'fatal: preview denied\\n' >&2; exit 7");
  await expect(call.locator(".tool-status")).toHaveText("Error", {timeout:30000});
  await expect(call.locator(".tool-preview-error")).toBeVisible();
  await expect(call.locator(".tool-preview-error")).not.toHaveText("");
  expect(await call.locator(".tool-preview-error").evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(19);
  await send("search: preview words");
  await expect(call.locator(".tool-status")).toHaveText("Done", {timeout:30000});
  await expect(call.locator(".tool-preview-input")).toContainText("query: preview words");
}
