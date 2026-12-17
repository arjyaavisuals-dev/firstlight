// Live aircraft layer, ported from Aegis Martin (MIT License).
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';

type Flight = {
  lat: number;
  lng: number;
  heading?: number;
  callsign?: string;
  icao24?: string;
  speed_knots?: number | null;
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

export function addPlanes(map: MapLibreMap): void {
  let on = true;
  let feed: Feed = {};
  let timer = 0;
  let loading = false;
  let feedTime = Date.now();
  /** Per plane: how far the drawing was from the new data when it arrived. Fades to zero. */
  let offsets = new Map<string, [number, number]>();
  let easeStart = 0;

  const age = (now: number) => Math.min(MAX_AGE_S, Math.max(0, (now - feedTime) / 1000));
  function easeLeft(now: number): number {
    const t = Math.min(1, (now - easeStart) / EASE_MS);
    return 1 - t * t * (3 - 2 * t);
  }
  function position(f: Flight, now: number): [number, number] {
    const [lng, lat] = predict(f, age(now));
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
    feed = data;
    feedTime = Date.parse(data.timestamp ?? '') || now;
    offsets = new Map();
    easeStart = now;
    for (const { key } of LAYERS) {
      for (const f of feed[key] ?? []) {
        const was = drawn.get(idOf(f));
        if (!was) continue;
        const [lng, lat] = predict(f, age(now));
        let dLng = was[0] - lng;
        dLng -= 360 * Math.round(dLng / 360);
        const dLat = was[1] - lat;
        if (Math.hypot(dLng, dLat) < MAX_EASE_DEG) offsets.set(idOf(f), [dLng, dLat]);
      }
    }
    draw();
  }

  function draw(): void {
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
      if (!map.hasImage(id)) map.addImage(id, icon(color));
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      }
      if (!map.getLayer(id)) {
        map.addLayer({
          id,
          type: 'symbol',
          source: id,
          layout: {
            'icon-image': id,
            'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.4, 5, 0.7, 10, 1],
            'icon-rotate': ['get', 'heading'],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: { 'icon-opacity': 0.85 },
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
  function animate(t: number): void {
    if (on && t - lastFrame >= FRAME_MS) {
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
