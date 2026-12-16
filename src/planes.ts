// Live aircraft layer, ported from Aegis Martin (MIT License).
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';

type Flight = { lat: number; lng: number; heading?: number; callsign?: string };
type Feed = Partial<Record<string, Flight[]>>;

/** One entry per layer: feed key, icon colour, and "draw every Nth aircraft". */
const LAYERS = [
  { id: 'fl-commercial', key: 'commercial_flights', color: '#00e5ff', every: 10 },
  { id: 'fl-private', key: 'private_flights', color: '#ffd700', every: 2 },
  { id: 'fl-jets', key: 'private_jets', color: '#ff9500', every: 2 },
  { id: 'fl-military', key: 'military_flights', color: '#ff0000', every: 1 },
];

const REFRESH_MS = 120_000;
const RETRY_MS = 20_000;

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

  function draw(): void {
    for (const { id, key, every } of LAYERS) {
      const list = on ? (feed[key] ?? []) : [];
      map.getSource<GeoJSONSource>(id)?.setData({
        type: 'FeatureCollection',
        features: list
          .filter((_, i) => i % every === 0)
          .map(f => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [f.lng, f.lat] },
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
        const data = (await res.json()) as Feed & { total?: number };
        if (data.total) {
          feed = data;
          draw();
          delay = REFRESH_MS;
        }
      }
    } catch (e) {
      console.warn('[planes]', e);
    }
    loading = false;
    if (on && !document.hidden) timer = window.setTimeout(() => void load(), delay);
  }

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
