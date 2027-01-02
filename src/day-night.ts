// The day and night switch beside the look buttons. On, the half of the Earth where it is night now
// is shaded and shows its city lights (NASA Black Marble), on any look.
import maplibregl, { type Map as MapLibreMap, type RasterTileSource } from 'maplibre-gl';
import { TILE } from './day-night-shade';
import type { FromShader, ToShader } from './day-night-worker';

const ID = 'day-night';
const PROTOCOL = 'daynight';
const LIGHTS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8';
/** How often the line between day and night is drawn again. */
const STEP_MS = 5 * 60_000;

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg>';

const tiles = () => `${PROTOCOL}://{z}/{x}/{y}?t=${Math.floor(Date.now() / STEP_MS) * STEP_MS}`;

let shader: Worker | null = null;
let asked = 0;
const waiting = new Map<number, { done: (image: ImageBitmap) => void; fail: (reason: unknown) => void }>();

function startShader(): Worker {
  const worker = new Worker(new URL('./day-night-worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<FromShader>) => {
    const tile = waiting.get(data.id);
    waiting.delete(data.id);
    if ('image' in data) {
      if (tile) tile.done(data.image);
      else data.image.close();
    } else tile?.fail(new Error(data.error));
  };
  worker.onerror = e => {
    console.warn('[day-night] worker', e.message);
    for (const tile of waiting.values()) tile.fail(new Error('no night tiles'));
    waiting.clear();
    worker.terminate();
    shader = null;
  };
  return worker;
}

function loadTile(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const [, z, x, y, time] = url.match(/\/\/(\d+)\/(\d+)\/(\d+)\?t=(\d+)/)!.map(Number);
  const worker = (shader ??= startShader());
  const id = ++asked;
  return new Promise((done, fail) => {
    waiting.set(id, { done, fail });
    signal.addEventListener('abort', () => {
      if (!waiting.delete(id)) return;
      worker.postMessage({ id, cancel: true } satisfies ToShader);
      fail(signal.reason);
    }, { once: true });
    worker.postMessage({ id, z, x, y, time, url: `${LIGHTS}/${z}/${y}/${x}.png` } satisfies ToShader);
  });
}

export function addDayNight(map: MapLibreMap, after: Element): void {
  maplibregl.addProtocol(PROTOCOL, async (request, abort) => ({ data: await loadTile(request.url, abort.signal) }));

  let on = false;
  /** The aircraft 3D view has its own night. */
  let flying = false;

  function draw(): void {
    if (!on || flying) {
      if (map.getLayer(ID)) map.removeLayer(ID);
      if (map.getSource(ID)) map.removeSource(ID);
      return;
    }
    if (map.getLayer(ID)) return;
    if (!map.getSource(ID)) {
      map.addSource(ID, { type: 'raster', tiles: [tiles()], tileSize: TILE, maxzoom: 8, attribution: 'Night lights &copy; NASA Black Marble / GIBS' });
    }
    // Over the ground, under the place names and every data layer.
    const layers = map.getStyle().layers;
    const ground = layers.findIndex(l => l.id === 'imagery');
    const before = ground >= 0 ? layers[ground + 1]?.id : layers.find(l => l.type === 'symbol')?.id;
    // Fainter the closer in: the night picture stops at zoom 8, and stretched further it only
    // blurs the streets under it.
    map.addLayer({ id: ID, type: 'raster', source: ID, paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 8, 1, 11, 0.5, 14, 0.3], 'raster-fade-duration': 0 } }, before);
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'daynight';
  button.innerHTML = ICON;
  const mark = () => {
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Day and night: on' : 'Day and night: off';
    button.setAttribute('aria-label', 'Day and night');
  };
  button.addEventListener('click', () => {
    on = !on;
    mark();
    try {
      draw();
    } catch {
      // The look is still loading: style.load draws it.
    }
  });
  mark();
  after.after(button);

  // A new look starts from an empty style.
  map.on('style.load', draw);
  window.addEventListener('plane-3d-look', event => {
    flying = (event as CustomEvent<{ open: boolean }>).detail.open;
    draw();
  });
  window.setInterval(() => {
    if (!document.hidden) map.getSource<RasterTileSource>(ID)?.setTiles([tiles()]);
  }, STEP_MS);
}
