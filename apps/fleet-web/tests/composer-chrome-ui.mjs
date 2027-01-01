import { expect } from "@playwright/test";

export async function assertComposerChrome(page) {
  await page.mouse.move(0, 0); // Check resting chrome, not the previous probe's hover.
  const composer = page.locator(".composer:visible").first();
  const model = composer.getByRole("combobox", {name:"Choose model",exact:true});
  const mode = composer.getByRole("combobox", {name:"When busy",exact:true});
  for (const select of [model, mode]) {
    expect(await select.evaluate(el => { const s=getComputedStyle(el); return {border:s.borderTopWidth,background:s.backgroundColor,weight:s.fontWeight}; })).toEqual({border:"0px",background:"rgba(0, 0, 0, 0)",weight:"400"});
  }
  await expect(composer.locator(".queue-mode > svg")).toHaveCount(0);
  await expect.poll(() => composer.locator(".send").evaluate(el => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  const image = composer.locator(".model-select img");
  await expect.poll(() => image.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
  if (await model.isVisible()) {
    const positioning = await model.evaluate(el => { const img=el.parentElement.querySelector("img"); return {padding:parseFloat(getComputedStyle(el).paddingLeft),imageRight:img.getBoundingClientRect().right-el.getBoundingClientRect().left}; });
    expect(positioning.imageRight).toBeLessThan(positioning.padding);
  }
  const meter = composer.getByRole("meter");
  expect(Number(await meter.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(0);
  expect(Number(await meter.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(100);
  await expect(meter).toHaveAttribute("aria-valuetext", /100% of the bar = reserve boundary/);
  await expect(composer.locator(".context-info")).toContainText(/\d+% to compaction.*\$[\d.]+.*\d+ tools/);
  await expect(composer.locator(".composer-context-auto")).toHaveCount(1);
}

// Native selects retain focus after their popup closes. Check the actual focus
// styling, then use an inert clone of the real send button to probe stop states
// without interrupting an operator's agent.
export async function assertComposerInteractionChrome(page) {
  const composer = page.locator(".composer:visible").first();
  for (const name of ["Choose model", "When busy"]) {
    const select = composer.getByRole("combobox", {name,exact:true});
    if (!await select.isVisible() || !await select.isEnabled()) continue;
    await select.click(); await page.keyboard.press("Escape");
    await expect(select).toBeFocused();
    expect(await select.evaluate(el => { const s=getComputedStyle(el); return {shadow:s.boxShadow,outline:s.outlineStyle,border:s.borderTopWidth}; })).toEqual({shadow:"none",outline:"none",border:"0px"});
    await select.blur();
  }
  await composer.locator(".send").evaluate(el => {
    const probe=el.cloneNode(true); probe.id="stop-style-probe"; probe.classList.add("is-abort"); probe.removeAttribute("disabled"); probe.setAttribute("aria-label","Stop style probe"); el.parentElement.append(probe);
  });
  const stop = page.locator("#stop-style-probe");
  try {
    const expected = await stop.evaluate(el => {
      const p=document.createElement("span"); el.append(p); p.style.color="var(--danger)"; p.style.background="rgb(var(--danger-rgb) / .12)";
      const result={color:getComputedStyle(p).color,background:getComputedStyle(p).backgroundColor}; p.remove(); return result;
    });
    await stop.hover();
    await expect.poll(() => stop.evaluate(el => ({color:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor}))).toEqual(expected);
    await stop.focus();
    await expect.poll(() => stop.evaluate(el => getComputedStyle(el).outlineColor)).toBe(expected.color);
  } finally { await stop.evaluate(el => el.remove()); }
}
