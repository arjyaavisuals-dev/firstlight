// The filter pill: one name per filter. The chosen one sits on a glass lens. The glass is in pill.css.
import { FILTER_LABELS, FILTER_ORDER, FILTER_TITLES, type FilterId } from './filters/registry';
import { mountStyleIndicator } from './style-indicator';

type Switch = { readonly supported: boolean; get(): FilterId; set(id: FilterId): void };

export function mountFilterPill(root: HTMLElement, engine: Switch): void {
  if (!engine.supported) {
    root.hidden = true;
    return;
  }
  root.setAttribute('role', 'radiogroup');
  root.setAttribute('aria-label', 'Visual filter');
  // The ACTIVE STYLE readout in the top right corner follows the chosen filter.
  const showStyle = mountStyleIndicator(FILTER_LABELS[engine.get()]);

  const items = FILTER_ORDER.map(id => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'fp-item';
    item.dataset.filter = id;
    item.setAttribute('role', 'radio');
    item.title = FILTER_TITLES[id];

    const name = document.createElement('span');
    name.className = 'fp-name';
    name.textContent = FILTER_LABELS[id];

    item.append(name);
    item.addEventListener('click', () => {
      engine.set(id);
      mark(id);
    });
    // Left and right move along the pill, as in any radio group.
    item.addEventListener('keydown', event => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const next = items[(FILTER_ORDER.indexOf(id) + step + items.length) % items.length];
      next.item.focus();
      next.item.click();
    });
    return { id, item };
  });

  function mark(current: FilterId): void {
    for (const { id, item } of items) {
      const on = id === current;
      item.setAttribute('aria-checked', String(on));
      item.tabIndex = on ? 0 : -1;
    }
    showStyle(FILTER_LABELS[current]);
  }

  root.replaceChildren(...items.map(({ item }) => item));
  mark(engine.get());
}
