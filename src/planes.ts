// Live aircraft layer, ported from Aegis Martin (MIT License).
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';

type Flight = {
  lat: number;
  lng: number;
  heading?: number;
  callsign?: string;
  icao24?: string;
  speed_knots?: number | null;
  /** When this position was true (ms since epoch). Set here, not by the feed. */
  at?: number;
};
type Feed = Partial<Record<string, Flight[]>> & { total?: number; timestamp?: string };

/** One entry per layer: feed key, icon colour, and "draw every Nth aircraft". */
const LAYERS = [
  { id: 'fl-commercial', key: 'commercial_flights', color: '#00e5ff', every: 10 },
  { id: 'fl-private', key: 'private_flights', color: '#ffd700', every: 2 },
  { id: 'fl-jets', key: 'private_jets', color: '#ff9500', every: 2 },
  { id: 'fl-military', key: 'military_flights', color: '#ff0000', every: 1 },
];

const REFRESH_MS = 120_000;
const RETRY_MS = 20_000;

/** How often the planes are redrawn while they move. */
const FRAME_MS = 100;
/** How long a plane takes to ease from where it was drawn to where new data puts it. */
const EASE_MS = 8_000;
/** A plane missing from new data stays this long: one response often covers only some regions. */
const KEEP_MS = 360_000;
/** After a zoom ends, the planes are left alone this long so the new tiles can settle. */
const SETTLE_MS = 1_500;
/** A plane with no newer data stops after this long. */
const MAX_AGE_S = 600;
/** A correction bigger than this (degrees) is a bad fix or a long absence: don't slide across the map. */
const MAX_EASE_DEG = 3;

const idOf = (f: Flight) => f.icao24 || f.callsign || `${f.lat},${f.lng}`;

/** Stable across refreshes, so the same planes stay drawn when the list changes order. */
function hash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) >>> 0;
  return h;
}

/** Where a plane is `seconds` after its reported position, at its speed and heading. */
function predict(f: Flight, seconds: number): [number, number] {
  const knots = f.speed_knots ?? 0;
  if (knots < 40) return [f.lng, f.lat];
  const degrees = (knots * 0.514444 * seconds) / 111_195;
  const heading = ((f.heading ?? 0) * Math.PI) / 180;
  const lat = Math.max(-85, Math.min(85, f.lat + degrees * Math.cos(heading)));
  const lng = f.lng + (degrees * Math.sin(heading)) / Math.max(0.05, Math.cos((f.lat * Math.PI) / 180));
  return [lng, lat];
}

function icon(color: string, size = 24): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const points = [
    [0, -0.4], [-0.12, 0.1], [-0.4, 0.2], [-0.4, 0.3], [-0.12, 0.15],
    [0, 0.35], [0.12, 0.15], [0.4, 0.3], [0.4, 0.2], [0.12, 0.1],
  ] as const;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(size / 2 + x * size, size / 2 + y * size);
  ctx.closePath();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

/**
 * The commercial airliner: the `airliner` glyph from God's Eye View
 * (src/data/aircraftIconArt.js), Copyright (c) 2026 Bilawal Sidhu, MIT License:
 * https://github.com/bilawalsidhu/gods-eye-view
 * Nose up, centred in a 96-unit box.
 */
const AIRLINER_BODY =
  'M0,-42 C 3.8,-40 4.6,-34 4.6,-26 L 4.6,-14 L 32,4 L 34,6 L 34,10 L 31.4,9.2 L 4.6,2.4 ' +
  'L 4.2,20 L 14,28 L 14,32 L 0,28.6 L -14,32 L -14,28 L -4.2,20 ' +
  'L -4.6,2.4 L -31.4,9.2 L -34,10 L -34,6 L -32,4 L -4.6,-14 L -4.6,-26 C -4.6,-34 -3.8,-40 0,-42 Z';
const AIRLINER_DETAILS =
  'M-15.5,-1.5 l3,7.6 4,-1.4 -1.5,-8.4 Z M15.5,-1.5 l-3,7.6 -4,-1.4 1.5,-8.4 Z ' +
  'M-1.6,33.5 L 1.6,33.5 L 1.6,40 L -1.6,40 Z';

function airliner(): ImageData {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(size / 2, size / 2);
  ctx.scale(size / 100, size / 100);
  const body = new Path2D(AIRLINER_BODY);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  // A soft dark shadow keeps the white plane readable on the Light map.
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 3;
  ctx.fill(body);
  ctx.shadowColor = 'transparent';
  ctx.stroke(body);
  ctx.fill(new Path2D(AIRLINER_DETAILS));
  return ctx.getImageData(0, 0, size, size);
}

/** Four glowing cyan corners, drawn around each commercial plane. */
function corners(): ImageData {
  const size = 96;
  const a = 14, b = size - a, arm = 17;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const path = new Path2D(
    `M${a},${a + arm} V${a} H${a + arm} M${b - arm},${a} H${b} V${a + arm} ` +
    `M${b},${b - arm} V${b} H${b - arm} M${a + arm},${b} H${a} V${b - arm}`,
  );
  ctx.strokeStyle = '#5fe8ff';
  ctx.shadowColor = '#00d4ff';
  ctx.shadowBlur = 10;
  ctx.lineWidth = 2.6;
  ctx.stroke(path);
  ctx.shadowBlur = 4;
  ctx.stroke(path);
  return ctx.getImageData(0, 0, size, size);
}

const BOX_ID = 'fl-commercial-box';

export function addPlanes(map: MapLibreMap): void {
  let on = true;
  let feed: Feed = {};
  let timer = 0;
  let loading = false;
  /** New data is waiting to be drawn. */
  let dirty = false;
  /** Per plane: how far the drawing was from the new data when it arrived. Fades to zero. */
  let offsets = new Map<string, [number, number]>();
  let easeStart = 0;

  const age = (f: Flight, now: number) => Math.min(MAX_AGE_S, Math.max(0, (now - (f.at ?? now)) / 1000));
  function easeLeft(now: number): number {
    const t = Math.min(1, (now - easeStart) / EASE_MS);
    return 1 - t * t * (3 - 2 * t);
  }
  function position(f: Flight, now: number): [number, number] {
    const [lng, lat] = predict(f, age(f, now));
    const o = offsets.get(idOf(f));
    if (!o) return [lng, lat];
    const k = easeLeft(now);
    return [lng + o[0] * k, lat + o[1] * k];
  }

  function accept(data: Feed): void {
    const now = Date.now();
    const drawn = new Map<string, [number, number]>();
    for (const { key } of LAYERS) {
      for (const f of feed[key] ?? []) drawn.set(idOf(f), position(f, now));
    }
    const at = Date.parse(data.timestamp ?? '') || now;
    const next: Feed = {};
    const seen = new Set<string>();
    for (const { key } of LAYERS) {
      next[key] = (data[key] ?? []).map(f => {
        seen.add(idOf(f));
        return { ...f, at };
      });
    }
    for (const { key } of LAYERS) {
      const kept = (feed[key] ?? []).filter(f => !seen.has(idOf(f)) && now - (f.at ?? 0) < KEEP_MS);
      next[key]!.push(...kept);
    }
    feed = next;
    offsets = new Map();
    easeStart = now;
    for (const { key } of LAYERS) {
      for (const f of feed[key] ?? []) {
        const was = drawn.get(idOf(f));
        if (!was) continue;
        const [lng, lat] = predict(f, age(f, now));
        let dLng = was[0] - lng;
        dLng -= 360 * Math.round(dLng / 360);
        const dLat = was[1] - lat;
        if (Math.hypot(dLng, dLat) < MAX_EASE_DEG) offsets.set(idOf(f), [dLng, dLat]);
      }
    }
    dirty = true;
  }

  function draw(): void {
    dirty = false;
    const now = Date.now();
    for (const { id, key, every } of LAYERS) {
      const list = on ? (feed[key] ?? []) : [];
      map.getSource<GeoJSONSource>(id)?.setData({
        type: 'FeatureCollection',
        features: list
          .filter(f => hash(idOf(f)) % every === 0)
          .map(f => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: position(f, now) },
            properties: { heading: f.heading ?? 0, callsign: f.callsign ?? '' },
          })),
      });
    }
  }

  // A new look replaces the whole style, so the layers go back in each time.
  map.on('style.load', () => {
    for (const { id, color } of LAYERS) {
      const commercial = id === 'fl-commercial';
      if (!map.hasImage(id)) {
        if (commercial) map.addImage(id, airliner(), { pixelRatio: 2 });
        else map.addImage(id, icon(color));
      }
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      }
      // The corners stay square to the screen; only the plane inside turns.
      if (commercial && !map.getLayer(BOX_ID)) {
        if (!map.hasImage(BOX_ID)) map.addImage(BOX_ID, corners(), { pixelRatio: 2 });
        map.addLayer({
          id: BOX_ID,
          type: 'symbol',
          source: id,
          layout: {
            'icon-image': BOX_ID,
            'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.42, 5, 0.75, 10, 1],
            'icon-rotation-alignment': 'viewport',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 4, 1] },
        });
      }
      if (!map.getLayer(id)) {
        map.addLayer({
          id,
          type: 'symbol',
          source: id,
          layout: {
            'icon-image': id,
            'icon-size': commercial
              ? ['interpolate', ['linear'], ['zoom'], 1, 0.42, 5, 0.75, 10, 1]
              : ['interpolate', ['linear'], ['zoom'], 1, 0.4, 5, 0.7, 10, 1],
            'icon-rotate': ['get', 'heading'],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: { 'icon-opacity': commercial ? 1 : 0.85 },
        });
      }
    }
    draw();
  });

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    if (!on || loading || document.hidden) return;
    loading = true;
    let delay = RETRY_MS;
    try {
      const res = await fetch('/api/flights');
      if (res.ok) {
        const data = (await res.json()) as Feed;
        if (data.total) {
          accept(data);
          delay = REFRESH_MS;
        }
      }
    } catch (e) {
      console.warn('[planes]', e);
    }
    loading = false;
    if (on && !document.hidden) timer = window.setTimeout(() => void load(), delay);
  }

  let lastFrame = 0;
  let zoomedAt = -Infinity;
  map.on('zoom', () => {
    zoomedAt = performance.now();
  });
  function animate(t: number): void {
    // As in Aegis Martin, the planes are not touched during a zoom: MapLibre
    // throws away tiles that are still loading whenever a source gets new data,
    // so updating mid-zoom or mid-load makes the planes vanish.
    const ready = !map.isZooming() && t - zoomedAt > SETTLE_MS && LAYERS.every(({ id }) => map.getSource(id) && map.isSourceLoaded(id));
    // Far out, a plane takes many seconds to cross a pixel: once a second is plenty.
    const every = dirty || map.getZoom() >= 4 ? FRAME_MS : 1000;
    if (on && ready && t - lastFrame >= every) {
      lastFrame = t;
      draw();
    }
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);

  const button = document.createElement('button');
  button.id = 'planes';
  button.type = 'button';
  button.textContent = 'Planes';
  button.setAttribute('aria-pressed', 'true');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    draw();
    void load();
  });
  document.body.append(button);

  document.addEventListener('visibilitychange', () => void load());
  void load();
}
