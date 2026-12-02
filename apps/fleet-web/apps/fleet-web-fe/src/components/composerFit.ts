/** Restore everything before measuring so growth and label changes are reversible. */
export function fitComposer(toolbar: HTMLElement) {
  const items = ['.context-info', '#composer-context-shortcut', '.model-select']
    .map(selector => toolbar.querySelector<HTMLElement>(selector));
  for (const item of items) if (item) item.style.removeProperty('display');
  for (const item of items) {
    if (toolbar.scrollWidth <= toolbar.clientWidth) break;
    if (item) item.style.display = 'none';
  }
}
