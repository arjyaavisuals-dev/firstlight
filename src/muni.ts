// Live Muni, San Francisco only. No entry in the data layers panel: the vehicles and the right
// panel appear when the view is zoomed into SF, or when "muni" or "San Francisco" is searched.
import { Popup, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import './muni.css';
import { along, metres, roadGraph, type LngLat } from './muni-roads';
import { glide, heading, speeds } from './muni-motion';
import { muniUrl, parseMuni, type Vehicle } from '../api/_muni-parse';

const ID = 'muni';
const REFRESH_MS = 65_000;
const SCALE = 3;
const FRAME_MS = 250;
// Streets are only loaded, and vehicles only kept to them, from this zoom.
const ROADS = 'muni-roads';
const ROAD_ZOOM = 13;
const KEY_STORE = 'muni-511-key';

// The visitor's own 511.org key stays in this browser and is sent only to 511.org.
function savedKey(): string {
  try {
    return localStorage.getItem(KEY_STORE) ?? '';
  } catch {
    return '';
  }
}

// Muni Metro, the F streetcar and the cable cars. Everything else is drawn as a bus,
// including the buses that stand in for a line (NBUS, NOWL).
const RAIL = new Set(['F', 'J', 'K', 'L', 'M', 'N', 'S', 'T', 'CA', 'PH', 'PM']);

// A vehicle seen from above, nose up, so the map can turn it to its heading: a bus has a
// pale roof with two units on it, a train is longer, in two cars under a pole.
function icon(kind: string): ImageData {
  const rail = kind === 'train';
  const width = 16, height = rail ? 36 : 30;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = width * SCALE;
  ctx.canvas.height = height * SCALE;
  ctx.scale(SCALE, SCALE);
  const box = (colour: string, x: number, y: number, w: number, h: number, r: number | number[] = 0.5) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = colour;
    ctx.fill();
  };
  const dark = '#0c161c';
  const body = rail ? '#f2b84b' : '#45cfe0';
  const roof = rail ? '#ffe0a3' : '#b8f0f7';
  const length = height - 4;
  box('rgba(0, 0, 0, 0.35)', 4, 4, 11, length, 3); // shadow
  box(dark, 2, 1, 12, length + 2, 3.5); // outline
  box(body, 3, 2, 10, length, rail ? [5, 5, 3, 3] : 2.5);
  box(roof, 4.5, 6, 7, length - 7, 1.5);
  box(dark, 4, 3.25, 8, 2.25, [2, 2, 0.5, 0.5]); // windscreen
  box(dark, 5, length, 6, 1); // rear window
  if (rail) {
    box(dark, 3, height / 2 - 0.5, 10, 1.5, 0); // the joint between the cars
    ctx.strokeStyle = dark;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(5.5, 13);
    ctx.lineTo(8, 9);
    ctx.lineTo(10.5, 13);
    ctx.closePath();
    ctx.stroke();
    box(body, 6, 23, 4, 6);
  } else {
    box(body, 6, 9, 4, 5);
    box(body, 6, 17, 4, 4);
  }
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

// 511's occupancy words, such as "seatsAvailable", as ordinary text.
const words = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

// Built with textContent: everything here comes from the feed.
function card(v: Vehicle): HTMLElement {
  const root = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = `${v.route}${v.to ? ` to ${v.to}` : ''}`;
  const list = document.createElement('dl');
  const rows: [string, string | undefined][] = [
    [RAIL.has(v.route) ? 'Train' : 'Bus', v.id || 'number not reported'],
    ['Speed', v.speed === undefined ? 'waiting for a second position' : `about ${Math.round(v.speed * 2.237)} mph (${Math.round(v.speed * 3.6)} km/h)`],
    ['Next stop', v.next],
    ['Occupancy', v.occupancy && words(v.occupancy)],
    ['Reported', v.seen ? `${new Date(v.seen).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles' })} SF time` : undefined],
  ];
  for (const [name, value] of rows) {
    if (!value) continue;
    const term = document.createElement('dt');
    term.textContent = name;
    const detail = document.createElement('dd');
    detail.textContent = value;
    list.append(term, detail);
  }
  root.append(title, list);
  return root;
}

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
  ctx.fillStyle = RAIL.has(route) ? '#f2b84b' : '#45cfe0';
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
    <details>
      <summary></summary>
      <form>
        <input type="password" autocomplete="off" spellcheck="false" placeholder="511.org API key" aria-label="511.org API key">
        <button type="submit">Save</button>
        <button type="button" data-remove>Remove</button>
      </form>
      <small>Saved in this browser and sent only to 511.org.</small>
    </details>
    <ul></ul>
    <a href="https://511.org" target="_blank" rel="noopener">Data provided by 511.org</a>`;
  document.body.append(panel);
  const status = panel.querySelector('p')!;
  const input = panel.querySelector<HTMLInputElement>('input[type="search"]')!;
  const keyInput = panel.querySelector<HTMLInputElement>('input[type="password"]')!;
  const keyForm = panel.querySelector('form')!;
  const keyLabel = panel.querySelector('summary')!;
  const list = panel.querySelector('ul')!;

  let vehicles: Vehicle[] = [];
  let dismissed = false;
  let fetchedAt = 0;
  // Kept in memory too, so it still works for this visit if the browser blocks storage.
  let apiKey = savedKey();
  let generation = 0;
  // The clicked vehicle's card, which follows it.
  let selected: { id: string; popup: Popup } | null = null;

  // Buses run on streets; trains on tracks where the tiles have them.
  let streets: ReturnType<typeof roadGraph> | null = null;
  let tracks: ReturnType<typeof roadGraph> | null = null;
  let stale = true;
  let builtAt = 0;
  // Each vehicle's way from where it was drawn to where it was reported.
  const ways = new Map<string, { way: LngLat[]; bearing?: number } | null>();

  function readRoads(): void {
    if (!stale || map.getZoom() < ROAD_ZOOM || Date.now() - builtAt < 2000 || !map.getSource(ROADS)) return;
    const road: LngLat[][] = [], rail: LngLat[][] = [];
    for (const f of map.querySourceFeatures(ROADS, { sourceLayer: 'transportation' })) {
      const kind = String(f.properties.class);
      const g = f.geometry;
      const lines = (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) as LngLat[][];
      if (kind === 'rail' || kind === 'transit') rail.push(...lines);
      else if (kind !== 'path' && kind !== 'ferry' && kind !== 'aerialway') road.push(...lines);
    }
    if (!road.length) return;
    streets = roadGraph(road);
    tracks = roadGraph(rail);
    stale = false;
    builtAt = Date.now();
    ways.clear();
  }

  function route(v: Vehicle, from: Vehicle | undefined) {
    if (!streets || !tracks) return null;
    const to: LngLat = [v.lng, v.lat];
    const graph = RAIL.has(v.route) && tracks.snap(to, v.bearing) ? tracks : streets;
    const end = graph.snap(to, v.bearing);
    if (!end) return null;
    const start = from && graph.snap([from.lng, from.lat], v.bearing);
    const straight = start ? metres(start.at, end.at) : 0;
    // A much longer way round means a gap in the lines, not the way the vehicle went.
    const way = start && straight > 5 && straight < 1500 ? graph.path(start, end, straight * 1.8 + 100) : null;
    return { way: way ?? [end.at], bearing: graph.facing(end, v.bearing ?? from?.bearing ?? 0) };
  }

  // Where everything is drawn now: on the streets where they are loaded, else in a straight glide.
  function placed(): Vehicle[] {
    readRoads();
    const t = progress();
    const before = new Map(previous.map(v => [v.id, v]));
    const reported = new Map(shown().map(v => [v.id, v]));
    return glide(previous, shown(), t).map(v => {
      const goal = reported.get(v.id);
      if (!v.id || !goal || map.getZoom() < ROAD_ZOOM) return v;
      let r = ways.get(v.id);
      if (r === undefined) ways.set(v.id, (r = route(goal, before.get(v.id))));
      if (!r) return v;
      // A path of one point is a vehicle standing still, or one with no way found: it goes there.
      const here = r.way.length > 1 ? along(r.way, t) : { at: r.way[0], bearing: undefined };
      return { ...v, lng: here.at[0], lat: here.at[1], bearing: t < 1 && here.bearing !== undefined ? here.bearing : r.bearing };
    });
  }

  function follow(drawn: Vehicle[]): void {
    if (!selected) return;
    const v = drawn.find(x => x.id === selected!.id);
    if (v) selected.popup.setLngLat([v.lng, v.lat]);
    else selected.popup.remove();
  }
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
    const drawn = panel.hidden ? [] : placed();
    follow(drawn);
    try {
      const data = {
        type: 'FeatureCollection' as const,
        features: drawn.map(v => ({
          type: 'Feature' as const,
          geometry: { type: 'Point' as const, coordinates: [v.lng, v.lat] },
          properties: { tag: `muni|${v.route}`, icon: `muni-icon|${RAIL.has(v.route) ? 'train' : 'bus'}`, bearing: v.bearing ?? 0, id: v.id },
        })),
      };
      const source = map.getSource<GeoJSONSource>(ID);
      if (source) source.setData(data);
      else map.addSource(ID, { type: 'geojson', data });
      // An invisible layer, so the map loads the street lines the vehicles are kept to.
      if (!map.getSource(ROADS)) map.addSource(ROADS, { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '&copy; OpenStreetMap contributors, OpenFreeMap' });
      if (!map.getLayer(ROADS))
        map.addLayer({ id: ROADS, type: 'line', source: ROADS, 'source-layer': 'transportation', minzoom: ROAD_ZOOM, paint: { 'line-opacity': 0 } });
      // Smaller when the whole city is in view, so the icons don't bury each other.
      if (!map.getLayer('muni-icon'))
        map.addLayer({ id: 'muni-icon', type: 'symbol', source: ID, layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 10.5, 0.2, 12, 0.35, 14, 0.75, 16, 1], 'icon-rotate': ['get', 'bearing'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
      if (!map.getLayer('muni-tag'))
        map.addLayer({ id: 'muni-tag', type: 'symbol', source: ID, minzoom: 13, layout: { 'icon-image': ['get', 'tag'], 'icon-anchor': 'bottom', 'icon-offset': [0, -17] } });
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

  // With a saved key the browser asks 511.org itself, so the key never reaches this site's server.
  async function request(): Promise<{ body: Vehicle[]; at: number }> {
    const signal = AbortSignal.timeout(20_000);
    const res = apiKey
      ? await fetch(muniUrl(apiKey), { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
      : await fetch('/api/explore?layer=muni', { signal });
    if (!res.ok) throw new Error(String(res.status));
    return apiKey ? { body: parseMuni(await res.text()), at: Date.now() } : res.json();
  }

  function useKey(key: string): void {
    apiKey = key;
    try {
      if (key) localStorage.setItem(KEY_STORE, key);
      else localStorage.removeItem(KEY_STORE);
    } catch {
      // Storage is blocked: the key lasts until the page is closed.
    }
    keyInput.value = '';
    keyLabel.textContent = key ? 'API key: yours' : 'API key';
    generation++;
    vehicles = [];
    previous = [];
    reportedAt = 0;
    render();
    draw();
    void load();
  }

  async function load(): Promise<void> {
    fetchedAt = Date.now();
    const mine = generation;
    if (!vehicles.length) status.textContent = 'Loading vehicles';
    try {
      const { body, at } = await request();
      // The key changed while this was on its way.
      if (mine !== generation) return;
      // The server can answer twice from its cache: only a newer report starts a new glide.
      if (at !== reportedAt) {
        // After a long gap (panel closed, tab hidden) the old positions are too stale to glide from.
        previous = at - reportedAt < 3 * REFRESH_MS ? placed() : [];
        ways.clear();
        vehicles = speeds(vehicles, heading(vehicles, body));
        reportedAt = at;
        movedAt = Date.now();
        const open = vehicles.find(v => v.id === selected?.id);
        if (open) selected!.popup.setDOMContent(card(open));
      }
      status.textContent = `${body.length} vehicles at ${new Date(at).toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles' })} SF time`;
    } catch (e) {
      if (mine !== generation) return;
      // The reason only: never the address, which holds the key.
      const code = e instanceof Error ? e.message : '';
      status.textContent = !apiKey
        ? 'Muni data is unavailable. Add your own 511.org key below.'
        : code === '401' || code === '403'
          ? '511.org rejected this key.'
          : code === '429'
            ? "This key's hourly limit is used up. Trying again in a minute."
            : 'Could not read a reply from 511.org. Check your key and connection.';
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
    const [prefix, name] = e.id.split('|');
    if (map.hasImage(e.id)) return;
    if (prefix === 'muni') map.addImage(e.id, tag(name), { pixelRatio: SCALE });
    if (prefix === 'muni-icon') map.addImage(e.id, icon(name), { pixelRatio: SCALE });
  });

  for (const layer of ['muni-icon', 'muni-tag']) {
    map.on('click', layer, e => {
      const id = String(e.features?.[0]?.properties.id ?? '');
      const v = placed().find(x => x.id === id);
      if (!v) return;
      selected?.popup.remove();
      const popup = new Popup({ className: 'muni-card', offset: 16, maxWidth: '260px' }).setLngLat([v.lng, v.lat]).setDOMContent(card(v));
      popup.on('close', () => {
        if (selected?.popup === popup) selected = null;
      });
      selected = { id, popup: popup.addTo(map) };
    });
    map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
  }

  // New tiles or a new view mean the streets must be read again.
  map.on('moveend', () => (stale = true));
  map.on('sourcedata', e => {
    if (e.sourceId === ROADS && e.tile) stale = true;
  });

  panel.querySelector('header button')!.addEventListener('click', () => {
    dismissed = true;
    sync();
  });
  keyLabel.textContent = apiKey ? 'API key: yours' : 'API key';
  keyForm.addEventListener('submit', e => {
    e.preventDefault();
    const key = keyInput.value.trim();
    if (key) useKey(key);
  });
  panel.querySelector('[data-remove]')!.addEventListener('click', () => useKey(''));

  // The page's keyboard shortcuts must not fire while typing here.
  for (const field of [input, keyInput]) field.addEventListener('keydown', e => e.stopPropagation());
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
