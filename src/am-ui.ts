// Small pieces shared by the layers ported from Aegis Martin (MIT License): the status
// chips at the top of the map and the click popup. Their look is in explore.css.
import { Popup, type Map as MapLibreMap } from 'maplibre-gl';

let chips: HTMLElement | null = null;

/** A status chip at the top centre of the map, like "Cyclones · 3 active". */
export function statusChip(label: string): { show(on: boolean): void; set(status: string): void } {
  if (!chips) {
    chips = document.createElement('div');
    chips.className = 'am-chips';
    document.body.append(chips);
  }
  const el = document.createElement('span');
  el.hidden = true;
  chips.append(el);
  return {
    show: on => {
      el.hidden = !on;
    },
    set: status => {
      el.textContent = `${label} · ${status}`;
    },
  };
}

/** A popup of plain text lines, so feed text is never read as HTML. */
export function openPopup(map: MapLibreMap, at: [number, number], lines: (string | undefined | false)[], previous: Popup | null): Popup {
  const box = document.createElement('div');
  box.className = 'am-popup-box';
  for (const text of lines.filter(Boolean) as string[]) {
    box.appendChild(document.createElement('div')).textContent = text;
  }
  previous?.remove();
  return new Popup({ maxWidth: '300px', className: 'am-popup' }).setLngLat(at).setDOMContent(box).addTo(map);
}
