// The day and night switch beside the look buttons. On, the half of the Earth where it is night now
// is shaded and shows its city lights (NASA Black Marble), on any look.
import maplibregl, { type Map as MapLibreMap, type RasterTileSource } from 'maplibre-gl';
import { hasNight, shadeTile, TILE } from './day-night-shade';

const ID = 'day-night';
const PROTOCOL = 'daynight';
const LIGHTS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8';
/** How often the line between day and night is drawn again. */
const STEP_MS = 5 * 60_000;

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg>';

const tiles = () => `${PROTOCOL}://{z}/{x}/{y}?t=${Math.floor(Date.now() / STEP_MS) * STEP_MS}`;

/** Shading a tile is work for the main thread: one a frame, so that tiles arriving together don't stall it. */
let queue = Promise.resolve();
const turn = () =>
  (queue = queue.then(
    () => new Promise<void>(resolve => (document.hidden ? setTimeout(resolve) : requestAnimationFrame(() => resolve()))),
  ));

async function loadTile(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const [, z, x, y, time] = url.match(/\/\/(\d+)\/(\d+)\/(\d+)\?t=(\d+)/)!.map(Number);
  const canvas = new OffscreenCanvas(TILE, TILE);
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  if (!hasNight(z, x, y, time)) return canvas.transferToImageBitmap();
  let picture: ImageBitmap | null = null;
  try {
    const res = await fetch(`${LIGHTS}/${z}/${y}/${x}.png`, { signal });
    if (res.ok) picture = await createImageBitmap(await res.blob());
  } catch (e) {
    if (signal.aborted) throw e;
  }
  await turn();
  // The map may have moved on while the tile waited.
  signal.throwIfAborted();
  let lights: Uint8ClampedArray | null = null;
  if (picture) {
    pen.drawImage(picture, 0, 0, TILE, TILE);
    picture.close();
    lights = pen.getImageData(0, 0, TILE, TILE).data;
  }
  pen.putImageData(new ImageData(shadeTile(z, x, y, time, lights), TILE, TILE), 0, 0);
  return canvas.transferToImageBitmap();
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
    // Lighter close up, where the night picture is only a blur and the streets should still show.
    map.addLayer({ id: ID, type: 'raster', source: ID, paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 8, 1, 14, 0.55], 'raster-fade-duration': 0 } }, before);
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
