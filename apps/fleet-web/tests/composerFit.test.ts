import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitComposer } from '../apps/fleet-web-fe/src/components/composerFit';
test('fit hides in priority order and restores on growth, including long model labels', () => {
 const widths = [80, 60, 300];
 const hidden = [false,false,false];
 const items = widths.map((_, i) => ({ style: { removeProperty() { hidden[i]=false; }, set display(value:string) { hidden[i]=value==='none'; } } }));
 let available = 600;
 const toolbar = { querySelector(selector:string) { return items[['.context-info','#composer-context-shortcut','.model-select'].indexOf(selector)]; }, get clientWidth() { return available; }, get scrollWidth() { return 100 + widths.reduce((sum,w,i)=>sum+(hidden[i]?0:w),0); } };
 for (const [width, expected] of [[600,[false,false,false]],[500,[true,false,false]],[430,[true,true,false]],[200,[true,true,true]],[600,[false,false,false]]] as const) {
  available=width; fitComposer(toolbar as unknown as HTMLElement); assert.deepEqual(hidden,expected);
 }
});
test('fit tolerates absent optional controls', () => {
 const toolbar = { querySelector() { return null; }, clientWidth: 10, scrollWidth: 100 };
 assert.doesNotThrow(() => fitComposer(toolbar as unknown as HTMLElement));
});
