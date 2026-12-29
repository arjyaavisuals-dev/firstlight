// The 3D globe / 2D map switch beside the look buttons. The control is Aegis Martin's (MIT License)
// "3D | 2D" segmented toggle, with its icons and colours.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './projection.css';

export type Projection = 'globe' | 'mercator';

let chosen: Projection = 'globe';

/** The projection the viewer picked: what the map goes back to after a close-up view. */
export const chosenProjection = (): Projection => chosen;

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const OPTIONS: { value: Projection; label: string; title: string; icon: string }[] = [
  {
    value: 'globe',
    label: '3D',
    title: '3D Globe',
    icon: svg('<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>'),
  },
  {
    value: 'mercator',
    label: '2D',
    title: '2D Map',
    icon: svg(
      '<path d="M18 8c0 3.613-3.869 7.429-5.393 8.795a1 1 0 0 1-1.214 0C9.87 15.429 6 11.613 6 8a6 6 0 0 1 12 0"/><circle cx="12" cy="8" r="2"/><path d="M8.714 14h-3.71a1 1 0 0 0-.948.683l-2.004 6A1 1 0 0 0 3 22h18a1 1 0 0 0 .948-1.316l-2-6a1 1 0 0 0-.949-.684h-3.712"/>',
    ),
  },
];

/** Puts the switch in `host`, right after `after`. */
export function addProjectionToggle(map: MapLibreMap, after: Element): void {
  const el = document.createElement('div');
  el.id = 'projection';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Map projection');
  el.dataset.value = chosen;
  const buttons = OPTIONS.map(({ value, label, title, icon }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.setAttribute('aria-pressed', String(value === chosen));
    button.innerHTML = `${icon}<span>${label}</span>`;
    button.addEventListener('click', () => {
      if (value === chosen) return;
      chosen = value;
      el.dataset.value = value;
      for (const other of buttons) other.button.setAttribute('aria-pressed', String(other.value === value));
      // A flat map that keeps turning would only slide sideways.
      if (value === 'mercator') window.dispatchEvent(new Event('stop-spin'));
      // The ship close-up holds the map flat: it applies the choice itself when it closes.
      if (!map.getLayer('selected-vessel-3d')) map.setProjection({ type: value });
    });
    el.append(button);
    return { value, button };
  });
  after.after(el);
}
