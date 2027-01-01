import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextProgress } from '../apps/fleet-web-fe/src/client/contextUsage';
import { defaultCompaction } from '@sdk/api';
test('composer meter ends at reserve while percent targets background compaction', () => {
  const settings = {enabled:true,reserveTokens:20000,backgroundTokens:20000,keepRecentTokens:2000};
  const p = contextProgress(30000,100000,settings);
  assert.equal(p.fill,37.5); assert.equal(p.auto,75); assert.equal(p.percent,50); assert.equal(p.wait,80000);
  assert.equal(contextProgress(90000,100000,settings).percent,150);
  assert.equal(contextProgress(120000,100000,settings).fill,100);
});
test('blocking-only and disabled compaction do not show an auto marker', () => {
  const settings = {...defaultCompaction(100000),backgroundTokens:0};
  assert.equal(contextProgress(20000,100000,settings).auto,undefined);
  assert.equal(contextProgress(20000,100000,settings).next,100000-settings.reserveTokens);
  const off = contextProgress(20000,100000,{...settings,enabled:false,backgroundTokens:10000});
  assert.equal(off.auto,undefined); assert.equal(off.next,100000-settings.reserveTokens);
});
test('unknown and unusable windows never show NaN or Infinity', () => {
  for (const window of [0,1000]) {
    const p = contextProgress(500,window,defaultCompaction(window));
    assert.equal(p.available,false); assert.equal(p.fill,0); assert.equal(p.percent,0);
  }
});
