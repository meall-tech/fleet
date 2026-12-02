/** Restore everything before measuring so growth and label changes are reversible. */
const clearance = 12;
function availableGap(toolbar: HTMLElement) {
  const usage = toolbar.querySelector('.mini-usage');
  const actions = toolbar.querySelector('.send-actions');
  if (!usage || !actions) return Infinity;
  const css = getComputedStyle(toolbar);
  const width = toolbar.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const controls = Array.from(usage.children, child => child.getBoundingClientRect().width).filter(Boolean);
  return width - actions.getBoundingClientRect().width - controls.reduce((a,b) => a+b, 0)
    - Math.max(0, controls.length-1) * (parseFloat(getComputedStyle(usage).columnGap) || 0);
}
export function fitComposer(toolbar: HTMLElement) {
  const items = ['.context-info', '#composer-context-shortcut', '.model-select']
    .map(selector => toolbar.querySelector<HTMLElement>(selector));
  for (const item of items) if (item) item.style.removeProperty('display');
  for (const item of items) {
    if (toolbar.scrollWidth <= toolbar.clientWidth && availableGap(toolbar) >= clearance) break;
    if (item) item.style.display = 'none';
  }
}
