import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const server = await createServer({ configFile: 'apps/fleet-web-fe/vite.config.ts', server: {port: 5199} });
await server.listen();
const browser = await chromium.launch({headless:true});
try {
 const page = await browser.newPage();
 page.on('pageerror', error => { throw error; });
 let staleList = false, staleStarted = false;
 let polls = 0, listFail = false, fail = false, operations = [], replies = [];
 const cards = [
 {id:'boundary',choices:['First','Second','Third']}, {id:'a', choices:['Approve','Decline']}, {id:'b'}, {id:'c',choices:['one','two','three','four']}, {id:'d',secret:true}, {id:'e',choices:['A very long choice '.repeat(15),'Other']}
 ].map(c=>({state:'pending',title:'Request',prompt:'Long prompt '.repeat(40),agentId:1,...c}));
 await page.route('**/*operator-inputs**', async route => {
  if(route.request().method()==='GET') {
   if(staleList) { staleList=false; staleStarted=true; await new Promise(r=>setTimeout(r,1800)); await route.fulfill({json:[{id:'stale',state:'pending',title:'Stale session request',prompt:'Old session',agentId:1}]}); return; }
   polls++; await new Promise(r=>setTimeout(r, polls%2 ? 150:700));
   await route.fulfill({status:listFail?500:200,json:listFail?{error:{message:"List unavailable"}}:cards});
  } else {
   if (route.request().url().endsWith('/reply') && !route.request().url().includes('/d/')) replies.push(route.request().postDataJSON());
   operations.push(route.request().url().split('/').slice(-2).join('/'));
   await new Promise(r=>setTimeout(r,300));
   await route.fulfill({status:fail?500:200,json:fail?{error:'Retry available'}:{ok:true}});
  }
 });
 await page.goto('http://localhost:5199');
 await page.evaluate(async () => {
  const {createApp, ref, h} = await import('/node_modules/.vite/deps/vue.js');
  const {default: Panel} = await import('/src/components/OperatorInputPanel.vue');
  document.body.innerHTML='<div id="fixture"></div>';
  window.session = ref('one');
  createApp({render:()=>h('div', [h(Panel,{deviceId:'test',sessionId:window.session.value,supported:true}),h('div',{class:'composer-region'},h('div',{class:'composer'},'Composer'))])}).mount('#fixture');
 });
 await page.getByText('Loading operator requests…', {exact:true}).waitFor({state:'visible'});
 await page.waitForSelector('.operator-input-card');
 const boundary = page.locator('article').filter({has:page.getByRole('button',{name:'Third',exact:true})});
 assert.equal(await boundary.getByRole('combobox').count(),0);
 assert.equal(await boundary.getByRole('button',{name:'First',exact:true}).count(),1);
 const draft = page.getByRole('textbox',{name:'Reply',exact:true});
 await draft.fill('ordinary draft'); await draft.focus();
 for (const width of [390,1440]) {
  await page.setViewportSize({width,height:1000});
  const boxes = await page.locator('.operator-input-card, .composer').evaluateAll(es=>es.map(e=>{const b=e.getBoundingClientRect();return [b.x,b.width,b.y,b.height]}));
  assert.equal(boxes[0][0],boxes.at(-1)[0]); assert.equal(boxes[0][1],boxes.at(-1)[1]);
  await mkdir('test-results/operator-input',{recursive:true});
  await page.screenshot({path:`test-results/operator-input/${width}.png`,fullPage:true});
  await page.waitForTimeout(8200);
  assert.deepEqual(await page.locator('.operator-input-card, .composer').evaluateAll(es=>es.map(e=>{const b=e.getBoundingClientRect();return [b.x,b.width,b.y,b.height]})),boxes);
  assert.equal(await draft.inputValue(),'ordinary draft'); assert.equal(await draft.evaluate(e=>e===document.activeElement),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 }
 assert.ok(polls>=6);
 assert.equal(await page.locator('.operator-input-announcement').textContent(),'6 new operator input requests.');
 cards.push({id:'new',state:'pending',title:'Added request',prompt:'New ordinary request',agentId:1,choices:['Continue']});
 await page.waitForTimeout(3300);
 assert.equal(await page.locator('.operator-input-announcement').textContent(),'1 new operator input request.');
 await page.waitForTimeout(3300);
 assert.equal(await page.locator('.operator-input-announcement').textContent(),'1 new operator input request.');
 assert.equal(await page.getByText('Loading operator requests…').count(),0);
 listFail=true; await page.waitForTimeout(3300); assert.ok(await page.getByRole('alert').count());
 listFail=false; await page.waitForTimeout(3300); assert.equal(await page.getByRole('alert').count(),0);
 await page.getByRole('button',{name:'Approve',exact:true}).dblclick();
 await page.waitForTimeout(500); assert.deepEqual(operations,['a/reply']);
 assert.equal(await draft.inputValue(),'ordinary draft');
 assert.deepEqual(replies.at(-1),{value:'Approve'});
 await draft.locator('..').getByRole('button',{name:'Send reply'}).click();
 await page.waitForTimeout(500);
 assert.deepEqual(replies.at(-1),{value:'ordinary draft'});
 await page.getByRole('combobox').selectOption('four');
 fail=true;
 await page.locator('article').filter({has:page.getByRole('combobox')}).getByRole('button',{name:'Send reply'}).click();
 await page.waitForTimeout(500); assert.equal(await page.getByRole('combobox').inputValue(),'four');
 fail=false;
 await page.locator('article').filter({has:page.getByRole('combobox')}).getByRole('button',{name:'Send reply'}).click();
 await page.waitForTimeout(500);
 assert.deepEqual(replies.at(-1),{value:'four'});
 fail=true;
 const cancelsBefore=operations.filter(x=>x==='new/cancel').length;
 await page.waitForTimeout(3300);
 await page.locator('article').filter({has:page.getByRole('button',{name:'Continue',exact:true})}).getByRole('button',{name:'Cancel request'}).dblclick(); await page.waitForTimeout(500);
 assert.equal(operations.filter(x=>x==='new/cancel').length,cancelsBefore+1);
 assert.ok(await page.getByRole('alert').count());
 fail=false;
 await page.locator('article').filter({has:page.getByRole('button',{name:'Continue',exact:true})}).getByRole('button',{name:'Cancel request'}).click(); await page.waitForTimeout(500);
 assert.equal(operations.filter(x=>x==='new/cancel').length,cancelsBefore+2);
 assert.ok(operations.includes('new/cancel'));
 const secret = page.getByRole('textbox',{name:'Secret reply'});
 assert.equal(await secret.getAttribute('type'),'password');
 fail=true;
 await secret.fill('synthetic-test-value');
 await secret.locator('..').getByRole('button',{name:'Send reply'}).click();
 await page.waitForTimeout(500);
 assert.ok(operations.includes('d/reply'));
 assert.equal(await secret.inputValue(),'');
 assert.ok(await page.getByText('Operation failed. Enter the secret again to retry.').count());
 fail=false;
 await secret.fill('synthetic-retry');
 await secret.locator('..').getByRole('button',{name:'Send reply'}).click();
 await page.getByRole('button',{name:'Other',exact:true}).click();
 assert.equal(await page.locator('fieldset[disabled]').count(),2);
 await page.evaluate(()=>window.session.value='pending-switch');
 await page.waitForTimeout(1000);
 assert.equal(await page.locator('fieldset[disabled]').count(),0);
 assert.equal(await page.getByRole('textbox',{name:'Secret reply'}).inputValue(),'');
 staleList=true;
 while(!staleStarted) await page.waitForTimeout(100);
 await page.evaluate(()=>window.session.value='two');
 await page.waitForTimeout(900); assert.equal(await page.getByRole('textbox',{name:'Reply',exact:true}).inputValue(),'');
 await page.waitForTimeout(2000);
 assert.equal(await page.getByText('Stale session request',{exact:true}).count(),0);
 assert.equal(await draft.inputValue(),'');
 await page.getByRole('button',{name:'Third',exact:true}).click();
 await page.waitForTimeout(500);
 assert.deepEqual(replies.at(-1),{value:'Third'});
 await page.keyboard.press('Tab');
 await page.getByRole('button',{name:'Decline',exact:true}).focus();
 assert.notEqual(await page.getByRole('button',{name:'Decline',exact:true}).evaluate(e=>getComputedStyle(e).outlineStyle),'none');
 await page.keyboard.press('Enter'); await page.waitForTimeout(500);
 assert.equal(operations.at(-1),'a/reply');
 assert.deepEqual(replies.at(-1),{value:'Decline'});
 console.log('Desktop/mobile alignment, overflow, varied-latency polls, focus/draft, direct choice, duplicate guard, selector retry, cancellation and session isolation passed');
} finally { await browser.close(); await server.close(); }
