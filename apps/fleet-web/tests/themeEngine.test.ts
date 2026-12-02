import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLOR_THEMES, initTheme, setThemeMode, setColorTheme, onThemeChange } from '../apps/fleet-web-fe/src/design/theme';
test('theme engine applies and persists every palette, follows system changes and isolates listeners', () => {
 const keys = ['document','localStorage','matchMedia'] as const;
 const descriptors = keys.map(k => Object.getOwnPropertyDescriptor(globalThis,k));
 const storage = new Map<string,string>([['fleet:theme-mode','system'],['fleet:theme-color','cyan']]);
 const root = { dataset: {} as Record<string,string>, style: { colorScheme:'' } };
 let dark = false;
 let change = () => {};
 Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:root}});
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>storage.get(k),setItem:(k:string,v:string)=>storage.set(k,v)}});
 Object.defineProperty(globalThis,'matchMedia',{configurable:true,value:()=>({matches:dark,addEventListener:(_:string,fn:()=>void)=>{change=fn;}})});
 let calls=0;
 const broken=onThemeChange(()=>{throw Error('listener failure');});
 const unsubscribe=onThemeChange(()=>{calls++;});
 try {
  assert.deepEqual(initTheme(),{mode:'system',color:'cyan'});
  assert.equal(root.style.colorScheme,'light');
  dark=true; change(); assert.equal(root.dataset.themeMode,'dark');
  setThemeMode('light'); change(); assert.equal(root.dataset.themeMode,'light');
  for(const color of COLOR_THEMES) { setColorTheme(color); assert.equal(root.dataset.theme,color); assert.equal(storage.get('fleet:theme-color'),color); }
  assert.equal(storage.get('fleet:theme-mode'),'light');
  unsubscribe(); const before=calls; setThemeMode('system'); assert.equal(calls,before);
 } finally {
  broken(); unsubscribe();
  keys.forEach((k,i)=>{const d=descriptors[i]; if(d) Object.defineProperty(globalThis,k,d); else Reflect.deleteProperty(globalThis,k);});
 }
});
