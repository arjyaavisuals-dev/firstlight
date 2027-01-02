// Sea ice, Snow cover and Plant greenness, from NASA GIBS (free, keyless). The browser asks for
// the tiles itself, so none of these needs a Vercel function. Colours are in nature-colours.ts.
import maplibregl from 'maplibre-gl';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { gradient, parseColourMap, RAMPS, repaint, type NatureKind } from './nature-colours';
import './nature.css';

const GIBS = 'https://gibs.earthdata.nasa.gov';
const PROTOCOL = 'nature';

type Layer = {
  title: string;
  icon: string;
  source: string;
  product: string;
  colourMap: string;
  /** The tile matrix level expected; its neighbours are tried if GIBS refuses it. */
  level: number;
  /** Days laid over one another, to fill the gaps clouds leave. 0 asks for GIBS's latest picture. */
  days: number;
  low: string;
  high: string;
};

const LAYERS: Record<NatureKind, Layer> = {
  'sea-ice': { title: 'Sea ice', icon: '❄️', source: 'AMSR2 · NASA GIBS', product: 'AMSRU2_Sea_Ice_Concentration_12km', colourMap: 'AMSR_Sea_Ice_Concentration', level: 6, days: 0, low: '15% ice', high: '100%' },
  snow: { title: 'Snow cover', icon: '🌨️', source: 'MODIS, last 5 days · NASA GIBS', product: 'MODIS_Terra_NDSI_Snow_Cover', colourMap: 'MODIS_NDSI_Snow_Cover', level: 8, days: 5, low: 'Patchy', high: 'Full cover' },
  greenness: { title: 'Plant greenness', icon: '🌿', source: 'MODIS 8-day NDVI · NASA GIBS', product: 'MODIS_Terra_NDVI_8Day', colourMap: 'MODIS_NDVI', level: 9, days: 0, low: 'Sparse', high: 'Dense' },
};

type Ready = { values: Map<number, number>; level: number };
const ready = new Map<NatureKind, Promise<Ready>>();

const dates = (days: number) =>
  days ? Array.from({ length: days }, (_, i) => new Date(Date.now() - (days - i) * 86_400_000).toISOString().slice(0, 10)) : ['default'];

const tileUrl = (layer: Layer, level: number, date: string, z: string | number, x: string | number, y: string | number) =>
  `${GIBS}/wmts/epsg3857/best/${layer.product}/default/${date}/GoogleMapsCompatible_Level${level}/${z}/${y}/${x}.png`;

/** The colour table and the matrix level, asked for once. */
function prepare(kind: NatureKind): Promise<Ready> {
  let wait = ready.get(kind);
  if (wait) return wait;
  const layer = LAYERS[kind];
  wait = (async () => {
    const res = await fetch(`${GIBS}/colormaps/v1.3/${layer.colourMap}.xml`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`colour table ${res.status}`);
    const values = parseColourMap(await res.text());
    if (!values.size) throw new Error('empty colour table');
    for (const level of [layer.level, layer.level - 1, layer.level + 1, layer.level - 2]) {
      const probe = await fetch(tileUrl(layer, level, dates(layer.days)[0], 0, 0, 0), { signal: AbortSignal.timeout(20_000) });
      if (probe.ok) return { values, level };
    }
    throw new Error('no tiles');
  })();
  ready.set(kind, wait);
  wait.catch(() => ready.delete(kind));
  return wait;
}

async function loadTile(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const [, kind, z, x, y] = url.match(/\/\/([a-z-]+)\/(\d+)\/(\d+)\/(\d+)/)! as unknown as [string, NatureKind, string, string, string];
  const layer = LAYERS[kind];
  const { values, level } = await prepare(kind);
  const pictures = await Promise.all(
    dates(layer.days).map(async date => {
      const res = await fetch(tileUrl(layer, level, date, z, x, y), { signal });
      // A palette must arrive exactly as sent, or the colour table cannot read it.
      return res.ok ? createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }) : null;
    }),
  );
  const canvas = new OffscreenCanvas(256, 256);
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const out = c.createImageData(256, 256);
  // Oldest first, so that a newer day's reading replaces an older one.
  for (const picture of pictures) {
    if (!picture) continue;
    c.clearRect(0, 0, 256, 256);
    c.drawImage(picture, 0, 0);
    picture.close();
    const tile = c.getImageData(0, 0, 256, 256);
    repaint(tile.data, 256, values, kind);
    for (let p = 0; p < out.data.length; p += 4) if (tile.data[p + 3]) out.data.set(tile.data.subarray(p, p + 4), p);
  }
  c.putImageData(out, 0, 0);
  return canvas.transferToImageBitmap();
}

function addLayerRow(map: MapLibreMap, list: HTMLElement, kind: NatureKind): void {
  const layer = LAYERS[kind];
  const id = `nature-${kind}`;
  let on = false;

  const row = document.createElement('div');
  row.className = 'data-toggle-row';
  row.innerHTML = `<div class="data-toggle-top"><div class="data-toggle-left"><span class="data-icon" aria-hidden="true">${layer.icon}</span><span class="data-name">${layer.title}</span></div><div class="data-toggle-right"><button type="button" class="data-toggle-btn"></button></div></div><div class="data-toggle-meta"></div><div class="nature-key" hidden><i></i><span>${layer.low}</span><span>${layer.high}</span></div>`;
  list.append(row);
  const button = row.querySelector('button')!;
  const meta = row.querySelector<HTMLElement>('.data-toggle-meta')!;
  const legend = row.querySelector<HTMLElement>('.nature-key')!;
  legend.querySelector('i')!.style.background = gradient(RAMPS[kind]);

  function status(text = layer.source): void {
    button.textContent = on ? 'ON' : 'OFF';
    button.className = on ? 'data-toggle-btn active feed-nominal' : 'data-toggle-btn';
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', `${layer.title}: ${on ? 'ON' : 'OFF'}`);
    meta.textContent = text;
    legend.hidden = !on;
  }

  function draw(): void {
    if (!on) return;
    try {
      if (map.getLayer(id)) return;
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'raster', tiles: [`${PROTOCOL}://${kind}/{z}/{x}/{y}`], tileSize: 256, maxzoom: layer.level, attribution: `${layer.title}: NASA GIBS` });
      }
      // Over the ground, under the place names and every data layer.
      const layers = map.getStyle().layers;
      const ground = layers.findIndex(l => l.id === 'imagery');
      const before = ground >= 0 ? layers[ground + 1]?.id : layers.find(l => l.type === 'symbol')?.id;
      map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-resampling': 'linear', 'raster-fade-duration': 200 } }, before);
    } catch {
      // The style is still loading: 'style.load' calls this again.
    }
  }

  button.addEventListener('click', () => {
    on = !on;
    status(on ? `Loading · ${layer.source}` : layer.source);
    if (on) {
      draw();
      prepare(kind).then(
        () => on && status(),
        e => {
          console.warn(`[${id}]`, e);
          if (on) status('NASA feed unavailable');
        },
      );
    } else {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
  });
  map.on('style.load', draw);
  status();
}

export function addNature(map: MapLibreMap): void {
  maplibregl.addProtocol(PROTOCOL, async (request, abort) => ({ data: await loadTile(request.url, abort.signal) }));
  // The Data layers panel is filled just after the layers are made.
  queueMicrotask(() => {
    const list = document.getElementById('data-toggles');
    if (!list) return;
    const heading = document.createElement('h3');
    heading.className = 'data-layer-group-heading';
    heading.textContent = 'Nature';
    list.append(heading);
    for (const kind of Object.keys(LAYERS) as NatureKind[]) addLayerRow(map, list, kind);
  });
}
