// Focused rendered CSS contract: no operator backend or full browser runner.
import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../apps/fleet-web-fe/src/', import.meta.url);
const css = ['style.css', 'network.css', 'mobile.css'].map(p => readFileSync(new URL(p, root), 'utf8')).join('\n');
const browser = await chromium.launch({headless:true});
try {
 const page = await browser.newPage({viewport:{width:375,height:812}});
 await page.setContent(`<style>${css}</style><div class="chat-header"><div class="lineage-toolbar">${Array.from({length:20},(_,i)=>`<button>Navigation option ${i}</button>`).join('')}</div></div><div class="inspector"><div class="inspector-tabs">${Array.from({length:20},(_,i)=>`<button>Inspector tab ${i}</button>`).join('')}</div></div>`);
 for (const selector of ['.lineage-toolbar','.inspector-tabs']) {
  const row = page.locator(selector);
  const metrics = await row.evaluate(el => ({width:el.clientWidth,scroll:el.scrollWidth,overflow:getComputedStyle(el).overflowX,bar:getComputedStyle(el).scrollbarWidth,webkit:getComputedStyle(el,'::-webkit-scrollbar').display}));
  assert.ok(metrics.scroll > metrics.width, selector);
  assert.equal(metrics.overflow,'auto');
  assert.ok(metrics.bar === 'none' || metrics.webkit === 'none');
  await row.evaluate(el => {el.scrollLeft=0;});
  await row.locator('button').first().focus();
  for(let i=1;i<20;i++) await page.keyboard.press('Tab');
  assert.equal(await row.locator('button').last().evaluate(el=>el===document.activeElement),true);
  assert.ok(await row.evaluate(el=>el.scrollLeft>0));
  await row.locator('button').last().evaluate(el=>el.addEventListener('click',()=>el.dataset.clicked='yes'));
  await page.keyboard.press('Enter');
  assert.equal(await row.locator('button').last().getAttribute('data-clicked'),'yes');
  // Focus-triggered scrolling can settle after the key event returns. Keep the
  // full visibility contract, but wait for browser layout/scroll completion.
  await expect.poll(() => row.evaluate(el=>{
   const r=el.lastElementChild.getBoundingClientRect(),p=el.getBoundingClientRect();
   return r.right<=p.right+1 && r.left>=p.left;
  }), {message: `${selector}: final focused item must be fully visible`}).toBe(true);
 }
 console.log('Both mobile rows: overflow, hidden scrollbar, keyboard reachability and activation passed');
} finally { await browser.close(); }
