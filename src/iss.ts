// The International Space Station layer: its place and ground track on the map, a card with
// its figures, and a button for the 3D view.
//
// The place is fetched from /api/iss every 30 minutes. Between fetches the station is flown
// along its orbit (iss-orbit.ts), so the marker keeps moving at its real speed. If a fetch
// fails the last fix keeps being flown and the fetch is tried again after 30 seconds.
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import './iss.css';
import { groundAt, groundTrack, makeOrbit, type Orbit } from './iss-orbit';
import { openIssView, type IssView } from './iss-view';

const KEY = 'iss';
const REFRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 30_000;
const TICK_MS = 1000;
const TRACK_BACK_MS = 45 * 60_000;
const TRACK_AHEAD_MS = 95 * 60_000;
const COLOR = '#7dd3fc';

const status = (state: 'load' | 'ok' | 'fail' | 'wait') => window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: KEY, state } }));

/** The station's height and heading, for the ORB line in the top right corner (hud-corner.ts). Null: layer off. */
const telemetry = (detail: { altKm: number; heading: number } | null) => window.dispatchEvent(new CustomEvent('iss-telemetry', { detail }));

/** Heading, degrees clockwise from north, of the ground track from a to b. */
function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLon = rad(((b.lon - a.lon + 540) % 360) - 180);
  const y = Math.sin(dLon) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

type Fc = { type: 'FeatureCollection'; features: unknown[] };
type Reply = { lat: number; lon: number; altKm: number; velKmh: number; heading: number; t: number };

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const valid = (r: Partial<Reply>): r is Reply => num(r.lat) && num(r.lon) && num(r.altKm) && num(r.velKmh) && num(r.heading) && num(r.t);

export function addIss(map: MapLibreMap): void {
  let on = false;
  let orbit: Orbit | null = null;
  let velKmh = 27_600;
  let fetchedAt = 0;
  let refreshTimer = 0;
  let tickTimer = 0;
  let trackAt = 0;
  let view: IssView | null = null;
  let popup: maplibregl.Popup | null = null;
  let card: HTMLElement | null = null;

  const point = (): Fc => {
    if (!orbit) return { type: 'FeatureCollection', features: [] };
    const g = groundAt(orbit, Date.now());
    return { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [g.lon, g.lat] }, properties: {} }] };
  };

  const trackData = (): Fc => {
    if (!orbit) return { type: 'FeatureCollection', features: [] };
    const now = Date.now();
    const line = (a: number, b: number): unknown => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: groundTrack(orbit!, a, b) }, properties: {} });
    // Copies a world to each side, so the line is there whichever copy of the map is on screen.
    return { type: 'FeatureCollection', features: [line(now - TRACK_BACK_MS, now + TRACK_AHEAD_MS)] };
  };

  const ensure = () => {
    if (!on || !map.isStyleLoaded()) return;
    if (!map.getSource('iss-track')) {
      map.addSource('iss-track', { type: 'geojson', data: trackData() });
      map.addSource('iss', { type: 'geojson', data: point() });
      map.addLayer({ id: 'iss-track', type: 'line', source: 'iss-track', paint: { 'line-color': COLOR, 'line-width': 1.4, 'line-opacity': 0.7, 'line-dasharray': [2, 2] } });
      map.addLayer({ id: 'iss-halo', type: 'circle', source: 'iss', paint: { 'circle-radius': 14, 'circle-color': COLOR, 'circle-opacity': 0.22, 'circle-blur': 0.6 } });
      map.addLayer({ id: 'iss-dot', type: 'circle', source: 'iss', paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-color': COLOR, 'circle-stroke-width': 2.5 } });
      for (const id of ['iss-halo', 'iss-dot']) {
        map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
        map.on('click', id, () => openCard());
      }
    }
  };

  const remove = () => {
    for (const id of ['iss-dot', 'iss-halo', 'iss-track']) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of ['iss', 'iss-track']) if (map.getSource(id)) map.removeSource(id);
  };

  const tick = () => {
    if (!on || !orbit) return;
    (map.getSource('iss') as GeoJSONSource | undefined)?.setData(point());
    if (Date.now() - trackAt > 60_000) {
      trackAt = Date.now();
      (map.getSource('iss-track') as GeoJSONSource | undefined)?.setData(trackData());
    }
    paintCard();
    const now = Date.now();
    const here = groundAt(orbit, now);
    telemetry({ altKm: here.altKm, heading: bearing(here, groundAt(orbit, now + 10_000)) });
  };

  const load = async () => {
    window.clearTimeout(refreshTimer);
    if (!on) return;
    if (!orbit) status('load');
    try {
      const res = await fetch('/api/iss', { cache: 'no-store' });
      const body = (await res.json()) as Partial<Reply>;
      if (!res.ok || !valid(body)) throw new Error('bad ISS reply');
      orbit = makeOrbit(body);
      velKmh = body.velKmh;
      fetchedAt = Date.now();
      trackAt = 0;
      view?.setOrbit(orbit);
      status('ok');
      tick();
      refreshTimer = window.setTimeout(load, REFRESH_MS);
    } catch (e) {
      console.warn('[iss]', e);
      // Keep flying the last fix, if there is one, and try again soon.
      status(orbit ? 'ok' : 'fail');
      refreshTimer = window.setTimeout(load, RETRY_MS);
    }
  };

  const start = () => {
    ensure();
    void load();
    tickTimer = window.setInterval(tick, TICK_MS);
  };

  const stop = () => {
    window.clearTimeout(refreshTimer);
    window.clearInterval(tickTimer);
    view?.close();
    closeCard();
    remove();
    status('wait');
    telemetry(null);
  };

  // ── The card ────────────────────────────────────────────────────────────────────────────
  const fmt = (n: number, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
  const dir = (lat: number, pos: string, neg: string) => (lat >= 0 ? pos : neg);

  const closeCard = () => {
    popup?.remove();
    popup = null;
    card = null;
  };

  const paintCard = () => {
    if (!card || !orbit) return;
    const g = groundAt(orbit, Date.now());
    const set = (k: string, v: string) => {
      const el = card!.querySelector(`[data-k="${k}"]`);
      if (el) el.textContent = v;
    };
    set('lat', `${fmt(Math.abs(g.lat), 2)}° ${dir(g.lat, 'N', 'S')}`);
    set('lon', `${fmt(Math.abs(g.lon), 2)}° ${dir(g.lon, 'E', 'W')}`);
    set('alt', `${fmt(g.altKm)} km`);
    set('vel', `${fmt(velKmh)} km/h`);
    set('age', fetchedAt ? `fix ${fmt((Date.now() - fetchedAt) / 60_000)} min ago` : '');
  };

  const openCard = () => {
    if (!orbit) return;
    closeCard();
    const el = document.createElement('div');
    el.className = 'iss-card';
    const title = document.createElement('b');
    title.textContent = 'International Space Station';
    el.append(title);
    for (const [k, label] of [['lat', 'Latitude'], ['lon', 'Longitude'], ['alt', 'Altitude'], ['vel', 'Speed']] as const) {
      const row = document.createElement('span');
      const name = document.createElement('i');
      name.textContent = label;
      const value = document.createElement('em');
      value.dataset.k = k;
      row.append(name, value);
      el.append(row);
    }
    const age = document.createElement('small');
    age.dataset.k = 'age';
    el.append(age);
    const open3d = document.createElement('button');
    open3d.type = 'button';
    open3d.className = 'iss-3d-btn';
    open3d.textContent = '3D view';
    open3d.addEventListener('click', () => {
      closeCard();
      enter3D();
    });
    el.append(open3d);
    card = el;
    const g = groundAt(orbit, Date.now());
    popup = new maplibregl.Popup({ className: 'site-popup iss-popup', closeButton: true, maxWidth: '260px', offset: 14 }).setLngLat([g.lon, g.lat]).setDOMContent(el).addTo(map);
    popup.on('close', () => {
      if (card === el) card = null;
    });
    paintCard();
  };

  const enter3D = () => {
    if (!orbit || view) return;
    window.dispatchEvent(new Event('stop-spin'));
    const v = openIssView(map, orbit, () => {
      if (view === v) view = null;
    });
    view = v;
  };

  const button = document.createElement('button');
  button.id = KEY;
  button.type = 'button';
  button.textContent = 'ISS';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    if (on) start();
    else stop();
  });
  document.body.append(button);

  // A new style drops every layer: put them back.
  map.on('style.load', () => {
    if (on) ensure();
  });
  // Opening the 3D view from a card, or from anywhere else on the page.
  window.addEventListener('iss-3d', () => enter3D());
}
