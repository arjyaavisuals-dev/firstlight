// Live ships from Open Waters AIS (https://openwaters.io/api/ais/), no key needed.
//
// MapLibre loads the vessel tiles through an invisible layer. The ships themselves are drawn
// on a canvas of their own, moved along their course between reports (see ships-motion.ts).
import type { Map as MapLibreMap, VectorTileSource } from 'maplibre-gl';
import './ships.css';
import { chosenProjection } from './projection';
import { plane3DIsFlat } from './plane-3d';
import { createNavalView } from './naval-view';
import { position, update, type Track } from './ships-motion';

const API = 'https://ais.openwaters.io/v1/vessels';
const TILES = `${API}/tiles/{z}/{x}/{y}`;
const ID = 'ships';
const RELOAD_MS = 30_000;
/** Reading the tiles is costly: never more often than this. */
const COLLECT_MS = 2_000;
/** A ship not seen in any loaded tile for this long is dropped. */
const KEEP_MS = 300_000;
/** Only one ship is drawn in each square of this size (CSS px). */
const CELL_PX = 7;
const RAD = Math.PI / 180;

type Ship = { track: Track; name: string; type: number; heading: number; drawn: number; seen: number };

function kind(type: number): [string, string] {
  if (type >= 70 && type < 80) return ['Cargo', '#4ade80'];
  if (type >= 80 && type < 90) return ['Tanker', '#f87171'];
  if (type >= 60 && type < 70) return ['Passenger', '#60a5fa'];
  if (type === 30) return ['Fishing', '#facc15'];
  return ['Other', '#cbd5e1'];
}

export function addShips(map: MapLibreMap): void {
  let on = false;
  let chosen: number | null = null;
  let reloadTimer = 0;
  let collectTimer = 0;
  let drawnAt = 0;
  const ships = new Map<number, Ship>();

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none';
  map.getCanvasContainer().append(canvas);
  const ctx = canvas.getContext('2d')!;

  const panel = document.createElement('aside');
  panel.id = 'ship-panel';
  panel.hidden = true;
  const credit = document.createElement('div');
  credit.id = 'ship-credit';
  credit.hidden = true;
  credit.innerHTML = '<a href="https://openwaters.io/ais/faq/license/" target="_blank" rel="noopener">Ships: Open Waters AIS and its sources</a>';
  document.body.append(panel, credit);

  const button = document.createElement('button');
  button.id = ID;
  button.type = 'button';
  let meta: HTMLElement | null = null;

  function status(text: string): void {
    button.textContent = on ? 'ON' : 'OFF';
    button.className = on ? 'data-toggle-btn active feed-nominal' : 'data-toggle-btn';
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', `Ships: ${on ? 'ON' : 'OFF'}`);
    if (meta) meta.textContent = text;
  }

  function ensureSource(): void {
    if (!on) return;
    try {
      if (!map.getSource(ID)) map.addSource(ID, { type: 'vector', tiles: [TILES], maxzoom: 14 });
      if (!map.getLayer(ID)) {
        map.addLayer({ id: ID, type: 'circle', source: ID, 'source-layer': 'vessels', paint: { 'circle-opacity': 0 } });
      }
    } catch {
      // The style is still loading: 'style.load' calls this again.
    }
  }

  function collect(): void {
    collectTimer = 0;
    if (!on || !map.getSource(ID)) return;
    const now = Date.now();
    const done = new Set<number>();
    for (const f of map.querySourceFeatures(ID, { sourceLayer: 'vessels' })) {
      const p = f.properties;
      const mmsi = Number(p.mmsi);
      if (f.geometry.type !== 'Point' || !mmsi || done.has(mmsi) || (p.kind && p.kind !== 'vessel')) continue;
      done.add(mmsi);
      const [lng, lat] = f.geometry.coordinates;
      const old = ships.get(mmsi);
      const track = update(old?.track, { lng, lat, sog: Number(p.sog ?? 0), cog: Number(p.cog ?? p.hdg ?? 0), ageS: Number(p.age_s ?? 0) }, now);
      const heading = Number(p.hdg ?? p.cog ?? 0);
      ships.set(mmsi, { track, name: String(p.name ?? ''), type: Number(p.type ?? 0), heading, drawn: old?.drawn ?? heading, seen: now });
    }
    for (const [mmsi, s] of ships) if (now - s.seen > KEEP_MS) ships.delete(mmsi);
  }

  /** Read the tiles soon. Many calls in a row make one read. */
  function collectSoon(): void {
    if (on && !collectTimer) collectTimer = window.setTimeout(collect, COLLECT_MS);
  }

  /** Screen point of a position, or null on the far side of the globe. */
  function screen(lng: number, lat: number): { x: number; y: number } | null {
    const c = map.getCenter();
    const near =
      Math.sin(lat * RAD) * Math.sin(c.lat * RAD) +
      Math.cos(lat * RAD) * Math.cos(c.lat * RAD) * Math.cos((lng - c.lng) * RAD);
    if (near < 0) return null;
    const p = map.project([lng, lat]);
    // Well inside the facing side: no need for the costly check below.
    if (near > 0.75) return p;
    const front = map.unproject(p);
    let d = front.lng - lng;
    d -= 360 * Math.round(d / 360);
    return Math.abs(front.lat - lat) > 0.5 || Math.abs(d) * Math.cos(lat * RAD) > 0.5 ? null : p;
  }

  function draw(): void {
    if (!on) return;
    drawnAt = performance.now();
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (plane3DIsFlat() || vesselView) return;
    const now = Date.now();
    const size = Math.min(8, 3 + map.getZoom() / 2);
    const taken = new Set<string>();
    for (const [mmsi, s] of ships) {
      const [lng, lat] = position(s.track, now);
      const p = screen(lng, lat);
      if (!p || p.x < -20 || p.y < -20 || p.x > width + 20 || p.y > height + 20) continue;
      const cell = `${Math.round(p.x / CELL_PX)},${Math.round(p.y / CELL_PX)}`;
      if (mmsi !== chosen && taken.has(cell)) continue;
      taken.add(cell);
      // Turn gradually, the short way round.
      s.drawn += ((((s.heading - s.drawn) % 360) + 540) % 360 - 180) * 0.1;
      ctx.setTransform(ratio, 0, 0, ratio, p.x * ratio, p.y * ratio);
      ctx.rotate(s.drawn * RAD);
      ctx.fillStyle = kind(s.type)[1];
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.lineTo(size * 0.5, -size * 0.3);
      ctx.lineTo(size * 0.5, size);
      ctx.lineTo(-size * 0.5, size);
      ctx.lineTo(-size * 0.5, -size * 0.3);
      ctx.fill();
      if (mmsi === chosen) {
        ctx.strokeStyle = '#5fe8ff';
        ctx.beginPath();
        ctx.arc(0, 0, size + 7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  const VIEW_ID = 'selected-vessel-3d';
  let vesselView = false;
  let previousCamera: { center: [number, number]; zoom: number; pitch: number; bearing: number } | null = null;

  function removeVesselView(): void {
    if (!vesselView) return;
    vesselView = false;
    if (map.getLayer(VIEW_ID)) map.removeLayer(VIEW_ID);
    map.setProjection({ type: chosenProjection() });
    if (previousCamera) map.easeTo({ ...previousCamera, duration: 600 });
    previousCamera = null;
  }

  function close(): void {
    removeVesselView();
    chosen = null;
    panel.hidden = true;
  }

  function openVesselView(s: Ship): void {
    if (plane3DIsFlat() || vesselView) return;
    const [longitude, latitude] = position(s.track, Date.now());
    const center = map.getCenter();
    previousCamera = { center: [center.lng, center.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    vesselView = true;
    window.dispatchEvent(new Event('stop-spin'));
    map.setProjection({ type: 'mercator' });
    map.once('idle', () => {
      if (!vesselView || map.getLayer(VIEW_ID)) return;
      map.addLayer(createNavalView({ longitude, latitude, heading: s.heading, id: VIEW_ID }));
      map.easeTo({ center: [longitude, latitude], zoom: 15, pitch: 65, bearing: s.heading, duration: 900 });
    });
  }

  async function select(mmsi: number, s: Ship): Promise<void> {
    chosen = mmsi;
    document.querySelector<HTMLButtonElement>('#cam:not([hidden]) [data-act="close"]')?.click();
    const show = (destination?: string) => {
      const x = document.createElement('button');
      x.type = 'button';
      x.textContent = '✕';
      x.setAttribute('aria-label', 'Close ship panel');
      x.addEventListener('click', close);
      const lines = [
        s.name || 'Unknown ship',
        `MMSI ${mmsi}`,
        `Type: ${kind(s.type)[0]}`,
        `Speed: ${s.track.sog.toFixed(1)} kn`,
        `Course: ${Math.round(s.track.cog)}°`,
        `Destination: ${destination || 'Unknown'}`,
        `Last report: ${Math.max(0, Math.round((Date.now() - s.track.at) / 60_000))} min ago`,
      ].map(text => Object.assign(document.createElement('p'), { textContent: text }));
      const view = document.createElement('button');
      view.type = 'button';
      view.textContent = '3D vessel view';
      view.setAttribute('aria-label', 'Open 3D vessel view');
      view.addEventListener('click', () => openVesselView(s));
      panel.replaceChildren(x, ...lines, view);
      panel.hidden = false;
    };
    show();
    try {
      const res = await fetch(`${API}/${String(mmsi).padStart(9, '0')}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return;
      const d = await res.json();
      const destination = d.properties?.destination ?? d.properties?.particulars?.destination;
      if (chosen === mmsi && typeof destination === 'string') show(destination);
    } catch {
      // The panel stays with what the tile said.
    }
  }

  map.on('click', e => {
    if (!on || plane3DIsFlat() || vesselView) return;
    let best: [number, Ship] | null = null;
    let reach = window.matchMedia('(pointer: coarse)').matches ? 22 : 12;
    for (const [mmsi, s] of ships) {
      const p = screen(...position(s.track, Date.now()));
      const d = p ? Math.hypot(p.x - e.point.x, p.y - e.point.y) : Infinity;
      if (d < reach) {
        best = [mmsi, s];
        reach = d;
      }
    }
    if (best) void select(...best);
    else close();
  });

  map.on('style.load', () => {
    if (vesselView) removeVesselView();
    ensureSource();
  });
  map.on('sourcedata', e => {
    if (on && e.sourceId === ID) {
      collectSoon();
      status('Open Waters AIS');
    }
  });
  map.on('error', e => {
    if (on && (e as { sourceId?: string }).sourceId === ID) status('Feed problem, retrying · Open Waters AIS');
  });
  map.on('render', draw);
  function animate(t: number): void {
    if (on && !document.hidden && t - drawnAt >= 100) draw();
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);

  button.addEventListener('click', () => {
    on = !on;
    credit.hidden = !on;
    canvas.style.display = on ? 'block' : 'none';
    window.clearInterval(reloadTimer);
    window.clearTimeout(collectTimer);
    collectTimer = 0;
    if (on) {
      ensureSource();
      reloadTimer = window.setInterval(() => {
        // Setting the same address again makes MapLibre fetch the tiles afresh.
        if (!document.hidden) map.getSource<VectorTileSource>(ID)?.setTiles([TILES]);
      }, RELOAD_MS);
    } else {
      close();
      ships.clear();
      if (map.getLayer(ID)) map.removeLayer(ID);
      if (map.getSource(ID)) map.removeSource(ID);
    }
    status(on ? 'Loading · Open Waters AIS' : 'Open Waters AIS');
    draw();
  });

  // Add the row to the Data layers panel. addHud() queued its rows first, so this comes after them.
  queueMicrotask(() => {
    const list = document.getElementById('data-toggles');
    if (!list) return;
    const heading = document.createElement('h3');
    heading.className = 'data-layer-group-heading';
    heading.textContent = 'Sea traffic';
    const row = document.createElement('div');
    row.className = 'data-toggle-row';
    row.innerHTML = '<div class="data-toggle-top"><div class="data-toggle-left"><span class="data-name">Ships</span></div><div class="data-toggle-right"></div></div><div class="data-toggle-meta"></div>';
    row.querySelector('.data-toggle-right')!.append(button);
    meta = row.querySelector<HTMLElement>('.data-toggle-meta');
    list.append(heading, row);
    status('Open Waters AIS');
  });
}
