// Live Muni, San Francisco only. No entry in the data layers panel: the vehicles and the right
// panel appear when the view is zoomed into SF, or when "muni" or "San Francisco" is searched.
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import './muni.css';
import { glide } from './muni-motion';

const ID = 'muni';
const REFRESH_MS = 65_000;
const SCALE = 3;
const FRAME_MS = 250;
type Vehicle = { id: string; route: string; to: string; lat: number; lng: number };

function tag(route: string): ImageData {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const font = '600 10px ui-monospace, Menlo, Consolas, monospace';
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(route).width + 13), height = 16;
  ctx.canvas.width = width * SCALE;
  ctx.canvas.height = height * SCALE;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = 'rgba(12, 22, 28, 0.85)';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#45cfe0';
  ctx.fillRect(0, 2, 2, height - 4);
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e4eef1';
  ctx.fillText(route, 7, height / 2 + 0.5);
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

export function addMuni(map: MapLibreMap): void {
  const panel = document.createElement('aside');
  panel.id = 'muni';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Muni live');
  panel.innerHTML = `
    <header><h2>Muni live</h2><button type="button" aria-label="Close Muni panel">×</button></header>
    <p role="status"></p>
    <input type="search" placeholder="Find a route" aria-label="Find a route">
    <ul></ul>
    <a href="https://511.org" target="_blank" rel="noopener">Data provided by 511.org</a>`;
  document.body.append(panel);
  const status = panel.querySelector('p')!;
  const input = panel.querySelector('input')!;
  const list = panel.querySelector('ul')!;

  let vehicles: Vehicle[] = [];
  let dismissed = false;
  let fetchedAt = 0;
  // The glide in progress: from `previous` (as drawn) to `vehicles`, starting at `movedAt`.
  let previous: Vehicle[] = [];
  let movedAt = 0;
  let reportedAt = 0;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const progress = () => (still.matches ? 1 : (Date.now() - movedAt) / REFRESH_MS);

  const inSF = () => {
    const { lng, lat } = map.getCenter();
    return map.getZoom() >= 10.5 && lng > -122.55 && lng < -122.34 && lat > 37.69 && lat < 37.85;
  };
  const shown = () => {
    const q = input.value.trim().toUpperCase();
    const exact = vehicles.filter(v => v.route.toUpperCase() === q);
    return !q ? vehicles : exact.length ? exact : vehicles.filter(v => v.route.toUpperCase().startsWith(q));
  };

  function draw(): void {
    try {
      const data = {
        type: 'FeatureCollection' as const,
        features: (panel.hidden ? [] : glide(previous, shown(), progress())).map(v => ({
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [v.lng, v.lat] },
          properties: { tag: `muni|${v.route}` },
        })),
      };
      const source = map.getSource<GeoJSONSource>(ID);
      if (source) source.setData(data);
      else map.addSource(ID, { type: 'geojson', data });
      if (!map.getLayer('muni-dot'))
        map.addLayer({ id: 'muni-dot', type: 'circle', source: ID, paint: { 'circle-radius': 3.5, 'circle-color': '#45cfe0', 'circle-stroke-width': 1, 'circle-stroke-color': '#0c161c' } });
      if (!map.getLayer('muni-tag'))
        map.addLayer({ id: 'muni-tag', type: 'symbol', source: ID, minzoom: 12, layout: { 'icon-image': ['get', 'tag'], 'icon-anchor': 'bottom', 'icon-offset': [0, -6] } });
    } catch {
      // The style is still loading: the next tick tries again.
    }
  }

  function render(): void {
    const routes = new Map<string, Vehicle[]>();
    for (const v of shown()) routes.set(v.route, [...(routes.get(v.route) ?? []), v]);
    list.replaceChildren(
      ...[...routes].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([route, all]) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const name = document.createElement('b');
        name.textContent = route;
        const to = document.createElement('span');
        to.textContent = [...new Set(all.map(v => v.to).filter(Boolean))].join(' / ');
        const count = document.createElement('i');
        count.textContent = String(all.length);
        button.append(name, to, count);
        button.addEventListener('click', () => {
          input.value = input.value.toUpperCase() === route.toUpperCase() ? '' : route;
          render();
          draw();
        });
        item.append(button);
        return item;
      }),
    );
  }

  async function load(): Promise<void> {
    fetchedAt = Date.now();
    if (!vehicles.length) status.textContent = 'Loading vehicles';
    try {
      const res = await fetch('/api/explore?layer=muni', { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(String(res.status));
      const { body, at } = (await res.json()) as { body: Vehicle[]; at: number };
      // The server can answer twice from its cache: only a newer report starts a new glide.
      if (at !== reportedAt) {
        // After a long gap (panel closed, tab hidden) the old positions are too stale to glide from.
        previous = at - reportedAt < 3 * REFRESH_MS ? glide(previous, vehicles, progress()) : [];
        vehicles = body;
        reportedAt = at;
        movedAt = Date.now();
      }
      status.textContent = `${body.length} vehicles at ${new Date(at).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles' })} SF time`;
    } catch {
      status.textContent = 'Muni data is unavailable. Trying again in a minute.';
    }
    render();
    draw();
  }

  function sync(): void {
    if (!inSF()) dismissed = false;
    const show = inSF() && !dismissed;
    const changed = panel.hidden === show;
    panel.hidden = !show;
    if (show && !document.hidden && Date.now() - fetchedAt > REFRESH_MS) void load();
    if (changed || (show && !map.getSource(ID))) draw();
  }
  map.on('moveend', sync);
  window.setInterval(sync, 1000);
  window.setInterval(() => {
    if (!panel.hidden && !document.hidden && !still.matches && previous.length && Date.now() - movedAt < REFRESH_MS + FRAME_MS) draw();
  }, FRAME_MS);

  map.on('styleimagemissing', e => {
    const [prefix, route] = e.id.split('|');
    if (prefix === 'muni' && !map.hasImage(e.id)) map.addImage(e.id, tag(route), { pixelRatio: SCALE });
  });

  panel.querySelector('header button')!.addEventListener('click', () => {
    dismissed = true;
    sync();
  });
  // The page's keyboard shortcuts must not fire while typing here.
  input.addEventListener('keydown', e => e.stopPropagation());
  input.addEventListener('input', () => {
    render();
    draw();
  });

  // "muni", "muni 38R", "SF" or "San Francisco" in the search bar flies to the city itself.
  // Caught before the bar's own place search.
  document.addEventListener(
    'submit',
    e => {
      const form = e.target as HTMLElement;
      if (form.id !== 'searchForm') return;
      const field = document.getElementById('searchInput') as HTMLInputElement;
      const match = /^(?:(?:sf\s+)?muni(?:\s+(\w+))?|sf|san francisco)$/i.exec(field.value.trim());
      if (!match) return;
      e.preventDefault();
      e.stopPropagation();
      field.blur();
      dismissed = false;
      input.value = match[1] ?? '';
      render();
      draw();
      window.dispatchEvent(new Event('stop-spin'));
      map.flyTo({ center: [-122.437, 37.765], zoom: 12, duration: 2800, essential: true });
    },
    true,
  );
}
