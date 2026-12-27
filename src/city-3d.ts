// "3D Buildings" in the Data layers panel.
//
// In the US: USGS 3DEP lidar surface heights (buildings and trees included) become the map's
// terrain, so the satellite picture drapes over the city. The heights come as terrarium tiles from
// Microsoft Planetary Computer's data API, with no key. Elsewhere, or if that service does not
// answer: plain extruded buildings from OpenFreeMap (OpenStreetMap data).
//
// It steps aside while the plane 3D view is open, which has its own camera and terrain.
import { addProtocol, type Map as MapLibreMap } from 'maplibre-gl';
import { plane3DIsFlat } from './plane-3d';

const ID = 'city-3d';
const DSM = 'city-3d-dsm';
const BLOCKS = 'city-3d-blocks';
const API = 'https://planetarycomputer.microsoft.com/api';
const COLLECTION = '3dep-lidar-dsm';
/** Below this zoom the buildings are a few pixels tall: draw nothing. */
const MIN_ZOOM = 14;
/** Lower Manhattan: where the switch takes a viewer who is zoomed out. */
const HOME: [number, number] = [-74.011, 40.707];

let template: Promise<string> | null = null;

/** Asks for a mosaic of the collection and reads its tile address out of the answer. */
async function findTiles(): Promise<string> {
  const signal = AbortSignal.timeout(15_000);
  const res = await fetch(`${API}/data/v1/mosaic/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collections: [COLLECTION] }),
    signal,
  });
  if (!res.ok) throw new Error(`register ${res.status}`);
  const body = (await res.json()) as { links?: { rel: string; href: string }[] };
  const link = body.links?.find(l => l.rel === 'tilejson')?.href;
  if (!link) throw new Error('no tilejson link');
  const url = new URL(link.replace(/%7B/gi, '{').replace(/%7D/gi, '}').replace('{tileMatrixSetId}', 'WebMercatorQuad'));
  for (const [k, v] of Object.entries({ collection: COLLECTION, assets: 'data', algorithm: 'terrarium', tile_format: 'png' }))
    url.searchParams.set(k, v);
  const json = await fetch(url, { signal });
  if (!json.ok) throw new Error(`tilejson ${json.status}`);
  const tiles = ((await json.json()) as { tiles?: string[] }).tiles?.[0];
  if (!tiles) throw new Error('no tiles');
  return tiles;
}

/** Gaps in the survey come transparent, which would read as a 32 km pit: fill them with the lowest ground. */
async function fillGaps(png: Blob): Promise<ArrayBuffer> {
  const image = await createImageBitmap(png, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = new OffscreenCanvas(image.width, image.height);
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(image, 0, 0);
  const pixels = c.getImageData(0, 0, image.width, image.height);
  const d = pixels.data;
  const height = (i: number) => d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  const gap = (i: number) => d[i + 3] < 255 || height(i) < -500;
  let low = Infinity;
  for (let i = 0; i < d.length; i += 4) if (!gap(i)) low = Math.min(low, height(i));
  const fill = (Number.isFinite(low) ? low : 0) + 32768;
  for (let i = 0; i < d.length; i += 4) {
    if (!gap(i)) continue;
    d[i] = Math.floor(fill / 256);
    d[i + 1] = Math.floor(fill % 256);
    d[i + 2] = Math.floor((fill % 1) * 256);
    d[i + 3] = 255;
  }
  c.putImageData(pixels, 0, 0);
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

const inUS = ({ lng, lat }: { lng: number; lat: number }) => lat > 24 && lat < 50 && lng > -125 && lng < -66;

export function addCity3D(map: MapLibreMap): void {
  let on = false;
  let planeOpen = false;
  /** The lidar service did not answer: use blocks until the switch is turned on again. */
  let lidarDown = false;
  let tiles = '';
  let meta: HTMLElement | null = null;

  const button = document.createElement('button');
  button.id = ID;
  button.type = 'button';

  function status(text: string): void {
    button.textContent = on ? 'ON' : 'OFF';
    button.className = on ? 'data-toggle-btn active feed-nominal' : 'data-toggle-btn';
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', `3D buildings: ${on ? 'ON' : 'OFF'}`);
    if (meta) meta.textContent = text;
  }

  function lidarFailed(reason: unknown): void {
    console.warn('[city-3d] lidar unavailable:', reason);
    lidarDown = true;
    update();
  }

  addProtocol('city3d', async (params, abort) => {
    const [z, x, y] = params.url.slice('city3d://'.length).split('/');
    const url = tiles.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    const res = await fetch(url, { signal: abort.signal }).catch((error: unknown) => {
      // A blocked or unreachable service, not a tile the map gave up on.
      if (!abort.signal.aborted) lidarFailed(error);
      throw error;
    });
    if (!res.ok || res.status === 204) {
      // 404 and 204 mean no survey there; anything else means the service is in trouble.
      if (res.status !== 404 && res.status !== 204) lidarFailed(res.status);
      return { data: await fillGaps(await blankTile()) };
    }
    return { data: await fillGaps(await res.blob()) };
  });

  async function blankTile(): Promise<Blob> {
    const canvas = new OffscreenCanvas(256, 256);
    canvas.getContext('2d');
    return canvas.convertToBlob({ type: 'image/png' });
  }

  function removeLidar(): void {
    if (map.getTerrain()?.source === DSM) map.setTerrain(null);
    if (map.getSource(DSM)) map.removeSource(DSM);
  }

  function removeBlocks(): void {
    if (map.getLayer(BLOCKS)) map.removeLayer(BLOCKS);
    if (map.getSource(BLOCKS)) map.removeSource(BLOCKS);
  }

  /** Puts on the map what the view calls for. Safe to call at any time. */
  function update(): void {
    // The plane view takes its own terrain: never touch it from here.
    if (planeOpen || plane3DIsFlat()) return;
    try {
      if (!on || map.getZoom() < MIN_ZOOM) {
        removeLidar();
        removeBlocks();
        if (on) status('Zoom in to a city');
        return;
      }
      if (!lidarDown && inUS(map.getCenter())) {
        removeBlocks();
        if (!tiles) {
          status('Loading lidar heights…');
          template ??= findTiles();
          template.then(
            found => {
              tiles = found;
              update();
            },
            (error: unknown) => {
              template = null;
              lidarFailed(error);
            },
          );
          return;
        }
        if (!map.getSource(DSM))
          map.addSource(DSM, {
            type: 'raster-dem',
            tiles: ['city3d://{z}/{x}/{y}'],
            tileSize: 256,
            minzoom: 12,
            maxzoom: 17,
            encoding: 'terrarium',
            attribution: 'Heights: USGS 3DEP via Microsoft Planetary Computer',
          });
        if (map.getTerrain()?.source !== DSM) map.setTerrain({ source: DSM, exaggeration: 1 });
        status('USGS 3DEP lidar');
        return;
      }
      removeLidar();
      if (!map.getSource(BLOCKS)) map.addSource(BLOCKS, { type: 'vector', url: 'https://tiles.openfreemap.org/planet' });
      if (!map.getLayer(BLOCKS))
        map.addLayer(
          {
            id: BLOCKS,
            type: 'fill-extrusion',
            source: BLOCKS,
            'source-layer': 'building',
            minzoom: MIN_ZOOM,
            paint: {
              'fill-extrusion-color': '#b9b4aa',
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 5],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              'fill-extrusion-opacity': 0.9,
            },
          },
          map.getStyle().layers.find(layer => layer.type === 'symbol')?.id,
        );
      status(lidarDown ? 'Lidar unavailable · block buildings' : 'OpenStreetMap block buildings');
    } catch {
      // The style is between looks: 'style.load' calls this again.
    }
  }

  /** Lets the viewer turn and tilt the map while the buildings are on. */
  function tilt(enable: boolean): void {
    if (enable) {
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
    } else {
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
    }
  }

  button.addEventListener('click', () => {
    if (planeOpen) return;
    on = !on;
    lidarDown = false;
    status(on ? 'Loading…' : 'USGS lidar · OpenStreetMap');
    // The satellite picture is what drapes over the heights.
    window.dispatchEvent(new CustomEvent('city-3d-look', { detail: { open: on } }));
    tilt(on);
    window.dispatchEvent(new Event('stop-spin'));
    if (on) {
      const zoomedOut = map.getZoom() < MIN_ZOOM;
      map.easeTo({
        ...(zoomedOut ? { center: HOME, zoom: 15.5 } : {}),
        pitch: 60,
        duration: zoomedOut ? 2500 : 800,
      });
    } else map.easeTo({ pitch: 20, bearing: 0, duration: 800 });
    update();
  });

  map.on('moveend', update);
  map.on('style.load', update);

  // Sent by the plane view: before it adds its terrain, and after it has removed it.
  window.addEventListener('plane-3d-look', event => {
    const open = (event as CustomEvent<{ open: boolean }>).detail.open;
    planeOpen = open;
    button.disabled = open;
    if (open) {
      try {
        removeLidar();
        removeBlocks();
      } catch {
        /* the style is being replaced */
      }
    } else if (on) {
      // Once the plane view has put the camera back.
      map.once('idle', () => {
        if (planeOpen || !on) return;
        tilt(true);
        map.easeTo({ pitch: 60, duration: 600 });
        update();
      });
    }
  });

  // A row in the Data layers panel, after the rows queued before it.
  queueMicrotask(() => {
    const list = document.getElementById('data-toggles');
    if (!list) return;
    const heading = document.createElement('h3');
    heading.className = 'data-layer-group-heading';
    heading.textContent = '3D view';
    const row = document.createElement('div');
    row.className = 'data-toggle-row';
    row.innerHTML = '<div class="data-toggle-top"><div class="data-toggle-left"><span class="data-name">3D Buildings</span></div><div class="data-toggle-right"></div></div><div class="data-toggle-meta"></div>';
    row.querySelector('.data-toggle-right')!.append(button);
    meta = row.querySelector<HTMLElement>('.data-toggle-meta');
    list.append(heading, row);
    status('USGS lidar · OpenStreetMap');
  });
}
