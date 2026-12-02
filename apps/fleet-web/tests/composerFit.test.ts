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
