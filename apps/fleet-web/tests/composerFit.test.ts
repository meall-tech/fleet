import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitComposer } from '../apps/fleet-web-fe/src/components/composerFit';

// Layout adapter: widths represent intrinsic content, not copied fitting logic.
// Calls the production fitter with live scrollWidth after each display change.
function toolbar(width: number, widths = [80, 40, 160], required = 100) {
  const selectors = ['.context-info', '#composer-context-shortcut', '.model-select'];
  const items = widths.map(size => ({ size, style: {
    display: '',
    removeProperty(name: string) { if (name === 'display') this.display = ''; },
  } }));
  const element = {
    clientWidth: width,
    get scrollWidth() { return Math.max(this.clientWidth, required + items.reduce((sum, item) => sum + (item.style.display === 'none' ? 0 : item.size), 0)); },
    querySelector(selector: string) { return items[selectors.indexOf(selector)] ?? null; },
  };
  return { element: element as unknown as HTMLElement, items,
    hidden: () => items.map(item => item.style.display === 'none') };
}

test('production fitter hides only as much as required, in priority order', () => {
  for (const [width, expected] of [
    [380, [false, false, false]], [379, [true, false, false]],
    [300, [true, false, false]], [299, [true, true, false]],
    [260, [true, true, false]], [259, [true, true, true]],
    [0, [true, true, true]],
  ] as const) {
    const fixture = toolbar(width);
    fitComposer(fixture.element);
    assert.deepEqual(fixture.hidden(), expected, `width ${width}`);
  }
});

test('growth and model label changes restore controls without stale hiding', () => {
  const fixture = toolbar(259);
  fitComposer(fixture.element);
  Object.assign(fixture.element, { clientWidth: 380 });
  fitComposer(fixture.element);
  assert.deepEqual(fixture.hidden(), [false, false, false]);
  fixture.items[2].size = 400;
  fitComposer(fixture.element);
  assert.deepEqual(fixture.hidden(), [true, true, true]);
  fixture.items[2].size = 80;
  fitComposer(fixture.element);
  assert.deepEqual(fixture.hidden(), [false, false, false]);
  fitComposer(fixture.element);
  assert.deepEqual(fixture.hidden(), [false, false, false]);
});

test('missing optional controls and unavoidable required overflow do not throw', () => {
  const fixture = toolbar(20, [], 100);
  assert.doesNotThrow(() => fitComposer(fixture.element));
});

test('toolbar content budget keeps twelve pixels clear before overflow', t => {
  const f = toolbar(304);
  const visible = (i: number) => f.items[i].style.display !== 'none';
  const box = (width: () => number) => ({ getBoundingClientRect: () => ({width:width()}) });
  const usage = {children:[box(() => visible(1) ? 40 + (visible(0) ? 50 : 0) : 0), box(() => visible(2) ? 80 : 0)]};
  const find = f.element.querySelector.bind(f.element);
  Object.assign(f.element, {querySelector:(s:string) => s === '.mini-usage' ? usage : s === '.send-actions' ? box(() => 100) : find(s)});
  Object.defineProperty(f.element, 'scrollWidth', {get:() => f.element.clientWidth});
  Object.defineProperty(globalThis,'getComputedStyle',{configurable:true,value:() => ({paddingLeft:'8px',paddingRight:'8px',columnGap:'6px'})});
  t.after(() => Reflect.deleteProperty(globalThis,'getComputedStyle'));
  for (const [width, count] of [[304,0],[303,1],[254,1],[253,2],[208,2],[207,3],[304,0]]) {
    Object.assign(f.element,{clientWidth:width}); fitComposer(f.element);
    assert.equal(f.hidden().filter(Boolean).length,count,`width ${width}`);
  }
});

test('Composer lifecycle rebinds slot roots, refits on resize and disconnects', async () => {
  const {readFileSync} = await import('node:fs');
  const {default:ts} = await import('typescript');
  const src = readFileSync(new URL('../apps/fleet-web-fe/src/components/Composer.vue',import.meta.url),'utf8');
  const lifecycle = src.slice(src.indexOf('let observer: ResizeObserver'),src.indexOf('watch(() => ui.composer'));
  const f = toolbar(380); Object.assign(f.element,{children:f.items});
  const observers: Observer[] = [];
  class Observer {
    targets = new Set<unknown>(); constructor(readonly notify: Function){ observers.push(this); }
    observe(target: unknown){ this.targets.add(target); } disconnect(){ this.targets.clear(); }
  }
  let teardown!: Function;
  new Function('ResizeObserver','MutationObserver','toolbar','editor','fitComposer','measure','onMounted','onUnmounted',
    'let fitObserver,fitMutation;'+ts.transpile(lifecycle,{target:ts.ScriptTarget.ES2022}))(
    Observer,Observer,{value:f.element},{value:{}},fitComposer,()=>{},(fn:Function)=>fn(),(fn:Function)=>teardown=fn);
  const old = f.items[2]; f.items[2] = {...old,size:400};
  observers[1].notify([{type:'childList'}]);
  assert.deepEqual(observers[0].targets,new Set([f.element,...f.items]));
  for(const [size,count] of [[400,3],[270,2],[200,1],[160,0]]) {
    f.items[2].size=size; observers[0].notify();
    assert.deepEqual(f.hidden(),f.items.map((_,i)=>i<count));
  }
  teardown(); assert.ok(observers.every(o=>!o.targets.size));
});
