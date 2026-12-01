// Focused rendered layout regression; no hub, backend, credentials or fixed ports.
import { readFileSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
const source = readFileSync(new URL('../apps/fleet-web-fe/src/components/AgentView.vue', import.meta.url), 'utf8');
const css = readFileSync(new URL('../apps/fleet-web-fe/src/style.css', import.meta.url), 'utf8');
// Render the production ownership markup and production styles in isolation.
const bar = source.match(/<div v-if="current\?\.kind === 'subagent' && current.ownerAgentId != null" class="ownership-bar">[\s\S]*?<\/div>/)[0]
  .replace(/ v-if="[^"]*"/, '').replace(/<CornerDownRight[^>]*\/>/, '<svg width="16" height="16" aria-hidden="true"></svg>')
  .replace(/ @click="[^"]*"/, '').replace('{{ current.ownerAgentId }}', '13918');
const browser = await chromium.launch({headless:true});
try {
  const page = await browser.newPage();
  for (const width of [320, 375, 1280]) {
    await page.setViewportSize({width,height:800});
    await page.setContent(`<style>${css}</style><main style="display:flex;flex-direction:column;width:100%;height:600px"><header style="border-bottom:1px solid;height:48px;flex-shrink:0">Conversation breadcrumbs</header>${bar}<section>Transcript</section></main>`);
    const header = await page.locator('header').boundingBox();
    const row = await page.locator('.ownership-bar').boundingBox();
    const main = await page.locator('main').boundingBox();
    if (row.y < header.y + header.height || Math.abs(row.width-main.width)>1) throw Error(`Invalid ownership geometry at ${width}`);
    await expect(page.locator('.ownership-link')).toHaveText('agent #13918');
    if (!await page.locator('.ownership-bar').evaluate(el => el.scrollWidth <= el.clientWidth)) throw Error(`Overflow at ${width}`);
    console.log(`PASS production ownership markup/styles: ${width}px`);
  }
} finally { await browser.close(); }
