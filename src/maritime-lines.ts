// Maritime lines: the world's submarine cable routes, ported from Aegis Martin (MIT License) with
// its click card. The lines are thin, translucent cyan. The data (public/data/maritime-lines.json) is
// TeleGeography's Submarine Cable Map as Aegis Martin draws it, without the pale background arcs.
import { Popup, type Map as MapLibreMap } from 'maplibre-gl';
import './maritime-lines.css';

const ID = 'maritime-lines';
const DATA = '/data/maritime-lines.json';

/** The card for one cable, built from text nodes so feed text is never read as HTML. */
function card(name: string, km: number): HTMLElement {
  const el = document.createElement('div');
  el.className = 'ml-card';
  const add = (parent: HTMLElement, tag: string, className: string, text = '') => {
    const child = parent.appendChild(document.createElement(tag));
    child.className = className;
    child.textContent = text;
    return child;
  };
  const head = add(el, 'header', 'ml-head');
  add(head, 'span', 'ml-kind', 'Maritime link');
  add(el, 'h3', 'ml-title', name);
  if (km) {
    const stat = add(el, 'p', 'ml-stat');
    add(stat, 'span', 'ml-value', km.toLocaleString('en-US'));
    add(stat, 'span', 'ml-unit', 'km');
    add(stat, 'span', 'ml-caption', 'Length');
  }
  const rows = add(el, 'dl', 'ml-rows');
  for (const [label, value] of [['Domain', 'Sea'], ['Source', 'Global Subsea Cable Network']]) {
    const row = add(rows, 'div', '');
    add(row, 'dt', '', label);
    add(row, 'dd', '', value);
  }
  const link = add(el, 'a', 'ml-link') as HTMLAnchorElement;
  add(link, 'span', '', 'Open source');
  add(link, 'span', 'ml-arrow', '↗').setAttribute('aria-hidden', 'true');
  link.href = 'https://www.submarinecablemap.com/';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return el;
}

export function addMaritimeLines(map: MapLibreMap): void {
  let on = false;
  let popup: Popup | null = null;
  let meta: HTMLElement | null = null;

  const button = document.createElement('button');
  button.id = ID;
  button.type = 'button';

  function status(text: string): void {
    button.textContent = on ? 'ON' : 'OFF';
    button.className = on ? 'data-toggle-btn active feed-nominal' : 'data-toggle-btn';
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', `Maritime lines: ${on ? 'ON' : 'OFF'}`);
    if (meta) meta.textContent = text;
  }

  function ensure(): void {
    if (!on) return;
    try {
      if (!map.getSource(ID))
        map.addSource(ID, {
          type: 'geojson',
          data: DATA,
          attribution: 'Cables: <a href="https://www.submarinecablemap.com" target="_blank" rel="noopener">TeleGeography</a>',
        });
      if (map.getLayer(ID)) return;
      // Under the labels and every marker.
      const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      map.addLayer(
        {
          id: ID,
          type: 'line',
          source: ID,
          paint: {
            'line-color': '#4cc3dc',
            'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.7, 5, 1.1, 10, 1.8],
            'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.45, 5, 0.55, 10, 0.7],
          },
        },
        before,
      );
    } catch {
      // The style is still loading: 'style.load' calls this again.
    }
  }

  map.on('style.load', ensure);
  map.on('error', e => {
    if (on && (e as { sourceId?: string }).sourceId === ID) status('Lines could not be loaded');
  });

  map.on('click', e => {
    if (!on || !map.getLayer(ID)) return;
    // A camera, station or other marker under the pointer takes the click.
    if (map.queryRenderedFeatures(e.point).some(f => f.source !== ID && map.getSource(f.source)?.type === 'geojson')) return;
    const { x, y } = e.point;
    const hit = map.queryRenderedFeatures([[x - 3, y - 3], [x + 3, y + 3]], { layers: [ID] })[0];
    if (!hit) return;
    popup?.remove();
    popup = new Popup({ maxWidth: '320px', offset: 14, className: 'ml-popup', focusAfterOpen: false })
      .setLngLat(e.lngLat)
      .setDOMContent(card(String(hit.properties.name), Number(hit.properties.km)))
      .addTo(map);
  });

  button.addEventListener('click', () => {
    on = !on;
    if (on) ensure();
    else {
      popup?.remove();
      if (map.getLayer(ID)) map.removeLayer(ID);
      if (map.getSource(ID)) map.removeSource(ID);
    }
    status('Submarine cable routes');
  });

  // A row in the Data layers panel, under Ships: addShips() queued its row first.
  queueMicrotask(() => {
    const list = document.getElementById('data-toggles');
    if (!list) return;
    const row = document.createElement('div');
    row.className = 'data-toggle-row';
    row.innerHTML = '<div class="data-toggle-top"><div class="data-toggle-left"><span class="data-icon" aria-hidden="true">🌐</span><span class="data-name">Maritime Lines</span></div><div class="data-toggle-right"></div></div><div class="data-toggle-meta"></div>';
    row.querySelector('.data-toggle-right')!.append(button);
    meta = row.querySelector<HTMLElement>('.data-toggle-meta');
    list.append(row);
    status('Submarine cable routes');
  });
}
