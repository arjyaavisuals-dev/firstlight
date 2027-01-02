// The Antarctica bases layer: research stations, a few protected areas and Treaty historic sites,
// from the static GeoJSON in public/antarctica/. Positions come from the COMNAP facilities list
// (stations) and Antarctic Treaty documents (areas and sites); the outlines are simplified and are
// not for navigation or permits.
import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { Marker } from 'maplibre-gl';
import './antarctica.css';
import { STATION_ICON_RATIO, stationIcons } from './antarctica-icon';
import { ANTARCTICA_CAMERAS } from './cctv/antarctica';
import type { SignalState } from './temperature-legend';

type Station = {
  name: string;
  country: string;
  operator: string;
  status: 'year-round' | 'seasonal' | 'historic';
  elevationM: number | null;
  foundedYear: number;
  region: string;
  sourceUrl: string;
};
type Feature = { type: 'Feature'; geometry: { type: string; coordinates: any }; properties: any };
type Collection = { type: 'FeatureCollection'; features: Feature[] };

const LOOKUP = 'https://propdata-api.proptechusa.ai/v1/open/antarctica/by-location';
/** How close a webcam must be to count as the station's own or its neighbour's. */
const NEAR_KM = 5;
const LABEL_ZOOM = 3;
const REACH = 8;

const report = (state: SignalState, count?: number) =>
  window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'antarctica-bases', state, count } }));

export function kmBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * rad) / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLng - aLng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export const camerasNear = (lat: number, lng: number) => ANTARCTICA_CAMERAS.filter(c => kmBetween(lat, lng, c.lat, c.lng) <= NEAR_KM);

const LAYERS: LayerSpecification[] = [
  { id: 'polar-area-fill', type: 'fill', source: 'polar-areas', filter: ['==', ['get', 'kind'], 'area'], paint: { 'fill-color': '#3aa8c1', 'fill-opacity': 0.18 } },
  { id: 'polar-area-line', type: 'line', source: 'polar-areas', filter: ['==', ['get', 'kind'], 'area'], paint: { 'line-color': '#1f93ad', 'line-width': 1.6, 'line-dasharray': [3, 2] } },
  { id: 'polar-site', type: 'circle', source: 'polar-areas', filter: ['==', ['get', 'kind'], 'site'], minzoom: 5, paint: { 'circle-radius': 3.5, 'circle-color': '#b89b5e', 'circle-stroke-color': '#10202a', 'circle-stroke-width': 1.2 } },
  // India's three stations wear an extra ring: saffron, outside the status colour.
  { id: 'polar-india', type: 'circle', source: 'polar-stations', filter: ['==', ['get', 'country'], 'India'], paint: { 'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#ff9933', 'circle-stroke-width': 1.5 } },
  {
    id: 'polar-station',
    type: 'symbol',
    source: 'polar-stations',
    layout: { 'icon-image': ['concat', 'station-', ['get', 'status']], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
  },
];
const SOURCES = ['polar-stations', 'polar-areas'] as const;

export function addAntarctica(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let loading = false;
  let data: Record<(typeof SOURCES)[number], Collection> | null = null;
  let labels: { marker: Marker; el: HTMLButtonElement; station: Station; lngLat: [number, number] }[] = [];
  /** Ends a lookup still under way when its card goes. */
  let lookup: AbortController | null = null;

  const card = document.createElement('aside');
  card.id = 'polar-card';
  card.hidden = true;
  card.setAttribute('role', 'dialog');
  document.body.append(card);

  const line = (parent: Element, tag: string, words: string) => {
    const el = parent.appendChild(document.createElement(tag));
    el.textContent = words;
    return el;
  };
  const link = (parent: Element, words: string, href: string) => {
    const a = line(parent, 'a', words) as HTMLAnchorElement;
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
  };

  function close(): void {
    lookup?.abort();
    lookup = null;
    card.hidden = true;
  }

  function head(title: string): void {
    close();
    card.replaceChildren();
    card.setAttribute('aria-label', title);
    const x = line(card, 'button', '×') as HTMLButtonElement;
    x.type = 'button';
    x.className = 'polar-close';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', close);
    line(card, 'h2', title);
    card.hidden = false;
  }

  function showPlace(p: { code: string; name: string; note: string; sourceUrl: string }): void {
    head(`${p.code} · ${p.name}`);
    line(card, 'p', p.note);
    link(card, 'Source document', p.sourceUrl);
  }

  function showStation(s: Station, [lng, lat]: [number, number]): void {
    head(s.name);
    const facts = card.appendChild(document.createElement('dl'));
    for (const [k, v] of [
      ['Country', s.country],
      ['Operator', s.operator],
      ['Status', s.status],
      ['Elevation', s.elevationM === null ? 'not recorded' : `${s.elevationM} m`],
      ['Founded', String(s.foundedYear)],
      ['Region', s.region],
      ['Position', `${lat.toFixed(4)}, ${lng.toFixed(4)}`],
    ] as const) {
      line(facts, 'dt', k);
      line(facts, 'dd', v);
    }
    for (const cam of camerasNear(lat, lng)) {
      const b = line(card, 'button', `Webcam: ${cam.name}`) as HTMLButtonElement;
      b.type = 'button';
      b.addEventListener('click', () => {
        close();
        window.dispatchEvent(new CustomEvent('open-antarctica-cam', { detail: cam.id }));
      });
    }
    // The lookup service answers only south of 60° S.
    if (lat <= -60) {
      const b = line(card, 'button', 'Look up this position') as HTMLButtonElement;
      b.type = 'button';
      const out = card.appendChild(document.createElement('div'));
      out.setAttribute('role', 'status');
      b.addEventListener('click', () => void ask(lat, lng, b, out));
    }
    link(card, s.status === 'historic' ? 'Source: Antarctic Treaty list of historic sites' : 'Source: COMNAP facilities list', s.sourceUrl);
  }

  /** Asks PropData about a position. Its answer is shown as it comes, one line a field. */
  async function ask(lat: number, lng: number, button: HTMLButtonElement, out: HTMLElement): Promise<void> {
    lookup?.abort();
    const mine = (lookup = new AbortController());
    const timer = window.setTimeout(() => mine.abort(), 8000);
    button.disabled = true;
    out.textContent = 'Looking up…';
    try {
      const res = await fetch(`${LOOKUP}?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&radius_km=25`, { signal: mine.signal });
      if (!res.ok) throw new Error(String(res.status));
      const body: unknown = await res.json();
      const rows = Object.entries(body && typeof body === 'object' ? body : {}).flatMap(([key, value]) => {
        if (Array.isArray(value)) return [`${key}: ${value.length} record${value.length === 1 ? '' : 's'}`];
        if (value === null || value === '') return [];
        const words = typeof value === 'object' ? JSON.stringify(value) : String(value);
        return [`${key}: ${words.length > 120 ? `${words.slice(0, 117)}…` : words}`];
      });
      if (!rows.length) throw new Error('empty answer');
      out.textContent = '';
      line(out, 'p', 'From PropData (propdata.proptechusa.ai):');
      for (const row of rows.slice(0, 10)) line(out, 'p', row);
    } catch (e) {
      if (lookup !== mine) return; // another card has taken over
      console.warn('[antarctica] lookup', e);
      out.textContent = 'Lookup unavailable (offline, busy or blocked). The details above are the bundled record.';
      button.disabled = false;
    } finally {
      window.clearTimeout(timer);
    }
  }

  /** Shows the labels that fit: India's first, none over another label or a webcam pin. */
  function declutter(): void {
    if (!labels.length) return;
    const zoomed = map.getZoom() >= LABEL_ZOOM;
    const pins = map.getLayer('cameras-icon') ? ANTARCTICA_CAMERAS.map(c => map.project([c.lng, c.lat])) : [];
    const taken: { x: number; y: number; w: number }[] = [];
    for (const { el, station, lngLat } of labels) {
      const p = map.project(lngLat);
      const w = station.name.length * 6.5 + 16;
      // The label hangs below its marker; these are its centre and half sizes.
      const box = { x: p.x, y: p.y + 26, w };
      const show =
        zoomed &&
        !taken.some(o => Math.abs(o.x - box.x) < (o.w + w) / 2 && Math.abs(o.y - box.y) < 18) &&
        !pins.some(q => Math.abs(q.x - box.x) < w / 2 + 12 && Math.abs(q.y - box.y) < 22);
      if (show) taken.push(box);
      el.style.visibility = show ? '' : 'hidden';
    }
  }

  function draw(): void {
    if (!data) return;
    for (const id of SOURCES) {
      const source = map.getSource<GeoJSONSource>(id);
      if (!source) map.addSource(id, { type: 'geojson', data: data[id] as never });
    }
    // Under the webcam pins when they are on the map.
    const before = map.getLayer('cameras-icon') ? 'cameras-icon' : undefined;
    // A new look drops the style's images along with its layers.
    for (const [id, image] of stationIcons()) if (!map.hasImage(id)) map.addImage(id, image, { pixelRatio: STATION_ICON_RATIO });
    for (const layer of LAYERS) if (!map.getLayer(layer.id)) map.addLayer(layer, before);
    if (!labels.length) {
      // HTML labels, as the Satellite look carries no fonts for map text.
      labels = data['polar-stations'].features
        .map(f => {
          const station = f.properties as Station;
          const lngLat = f.geometry.coordinates as [number, number];
          const el = document.createElement('button');
          el.type = 'button';
          el.className = 'polar-label';
          el.textContent = station.name;
          el.addEventListener('click', e => {
            e.stopPropagation();
            showStation(station, lngLat);
          });
          const marker = new Marker({ element: el, anchor: 'top', offset: [0, 16], opacityWhenCovered: '0' }).setLngLat(lngLat).addTo(map);
          return { marker, el, station, lngLat };
        })
        .sort((a, b) => Number(b.station.country === 'India') - Number(a.station.country === 'India'));
    }
    declutter();
  }

  function remove(): void {
    close();
    for (const { marker } of labels) marker.remove();
    labels = [];
    for (const layer of LAYERS) if (map.getLayer(layer.id)) map.removeLayer(layer.id);
    for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
  }

  async function load(): Promise<void> {
    if (data) {
      draw();
      report('ok', data['polar-stations'].features.length);
      return;
    }
    if (loading) return;
    loading = true;
    report('load');
    try {
      const get = async (file: string): Promise<Collection> => {
        const res = await fetch(`/antarctica/${file}.geojson`, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`${file} ${res.status}`);
        return res.json();
      };
      const [stations, areas] = await Promise.all([get('stations'), get('protected-areas')]);
      data = { 'polar-stations': stations, 'polar-areas': areas };
      if (on) {
        draw();
        report('ok', stations.features.length);
      }
    } catch (e) {
      console.warn('[antarctica]', e);
      if (on) report('fail');
    } finally {
      loading = false;
    }
  }

  function start(): void {
    window.dispatchEvent(new Event('stop-spin'));
    // Near the pole the globe is drawn larger for the same zoom, so these are low numbers.
    if (map.getCenter().lat > -45) map.easeTo({ center: [20, -73], zoom: map.getContainer().clientWidth < 700 ? 0.5 : 1.3, duration: 2200 });
    void load();
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && on) draw();
  });
  map.on('move', declutter);
  map.on('moveend', declutter);

  map.on('click', e => {
    if (!on) return;
    const box: [[number, number], [number, number]] = [
      [e.point.x - REACH, e.point.y - REACH],
      [e.point.x + REACH, e.point.y + REACH],
    ];
    // A webcam pin on top takes the click.
    if (map.getLayer('cameras-icon') && map.queryRenderedFeatures(box, { layers: ['cameras-icon'] }).length) return close();
    const layers = ['polar-station', 'polar-site', 'polar-area-fill'].filter(id => map.getLayer(id));
    const hits = layers.length ? map.queryRenderedFeatures(box, { layers }) : [];
    const hit = layers.map(id => hits.find(h => h.layer.id === id)).find(Boolean);
    if (!hit) return close();
    const p = hit.properties as any;
    if (hit.layer.id !== 'polar-station') return showPlace(p);
    // From the file, not the tile: a tile rounds positions and drops empty values.
    const found = data?.['polar-stations'].features.find(f => f.properties.name === p.name);
    if (found) showStation(found.properties as Station, found.geometry.coordinates);
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
  });

  const button = document.createElement('button');
  button.id = 'antarctica-bases';
  button.type = 'button';
  button.textContent = 'Antarctica bases';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    if (!ready) return;
    if (on) start();
    else remove();
  });
  document.body.append(button);
}
