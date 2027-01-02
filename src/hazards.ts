// Earthquakes (USGS) and active fires (NASA GIBS). Both are free and keyless, and the browser asks
// for them itself, so neither needs a Vercel function.
import maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MapLibreMap, RasterTileSource } from 'maplibre-gl';

const QUAKES_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
const QUAKES = 'earthquakes';
const QUAKES_MS = 5 * 60_000;
const FIRES = 'active-fires';
const FIRES_MS = 60 * 60_000;

/**
 * Yesterday's detections (UTC): today's are still arriving. The layers are vector data, which GIBS
 * draws in web mercator only through its EPSG:4326 address.
 */
function fireTiles(): string {
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return (
    'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap' +
    '&LAYERS=VIIRS_NOAA20_Thermal_Anomalies_375m_All,VIIRS_SNPP_Thermal_Anomalies_375m_All&STYLES=' +
    `&FORMAT=image/png&TRANSPARENT=TRUE&SRS=EPSG:3857&WIDTH=256&HEIGHT=256&TIME=${day}&BBOX={bbox-epsg-3857}`
  );
}

type Quakes = Exclude<Parameters<GeoJSONSource['setData']>[0], string> & { features?: unknown[] };

/** A row in the Data layers panel with its own ON/OFF button. */
function addRow(id: string, title: string, icon: string, source: string, toggled: (on: boolean) => void) {
  let on = false;
  let meta: HTMLElement | null = null;
  const button = document.createElement('button');
  button.id = id;
  button.type = 'button';

  function status(text: string): void {
    button.textContent = on ? 'ON' : 'OFF';
    button.className = on ? 'data-toggle-btn active feed-nominal' : 'data-toggle-btn';
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', `${title}: ${on ? 'ON' : 'OFF'}`);
    if (meta) meta.textContent = text;
  }

  button.addEventListener('click', () => {
    on = !on;
    status(on ? `Loading · ${source}` : source);
    toggled(on);
  });

  queueMicrotask(() => {
    const list = document.getElementById('data-toggles');
    if (!list) return;
    const row = document.createElement('div');
    row.className = 'data-toggle-row';
    row.innerHTML = `<div class="data-toggle-top"><div class="data-toggle-left"><span class="data-icon" aria-hidden="true">${icon}</span><span class="data-name">${title}</span></div><div class="data-toggle-right"></div></div><div class="data-toggle-meta"></div>`;
    row.querySelector('.data-toggle-right')!.append(button);
    meta = row.querySelector<HTMLElement>('.data-toggle-meta');
    list.append(row);
    status(source);
  });

  return { status, on: () => on };
}

function addEarthquakes(map: MapLibreMap): void {
  let data: Quakes | null = null;
  let timer = 0;
  let popup: maplibregl.Popup | null = null;

  function draw(): void {
    if (!row.on() || !data) return;
    try {
      const source = map.getSource<GeoJSONSource>(QUAKES);
      if (source) source.setData(data);
      else map.addSource(QUAKES, { type: 'geojson', data, attribution: 'Earthquakes: USGS' });
      if (map.getLayer(QUAKES)) return;
      map.addLayer({
        id: QUAKES,
        type: 'circle',
        source: QUAKES,
        paint: {
          // Bigger for stronger, redder for shallower (the third coordinate is depth in km).
          'circle-radius': ['interpolate', ['linear'], ['to-number', ['get', 'mag'], 2.5], 2.5, 4, 5, 10, 7, 22, 9, 40],
          'circle-color': ['interpolate', ['linear'], ['at', 2, ['array', ['get', 'at']]], 0, '#ff453a', 70, '#ff9f0a', 300, '#ffd60a'],
          'circle-opacity': 0.6,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1,
        },
      });
    } catch {
      // The style is still loading: 'style.load' calls this again.
    }
  }

  async function load(): Promise<void> {
    try {
      const res = await fetch(QUAKES_URL, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`USGS ${res.status}`);
      const body = await res.json();
      // A paint expression cannot read the geometry, so the coordinates are copied to a property.
      for (const f of body.features) f.properties.at = f.geometry.coordinates;
      if (!row.on()) return;
      data = body as Quakes;
      draw();
      row.status(`${body.features.length} in 24 h · M2.5+ · USGS`);
    } catch (error) {
      console.warn('[earthquakes]', error);
      if (row.on()) row.status('Feed problem, retrying · USGS');
    }
  }

  const row = addRow(QUAKES, 'Earthquakes', '🌍', 'USGS', on => {
    window.clearInterval(timer);
    if (on) {
      void load();
      timer = window.setInterval(() => {
        if (!document.hidden) void load();
      }, QUAKES_MS);
      return;
    }
    data = null;
    popup?.remove();
    if (map.getLayer(QUAKES)) map.removeLayer(QUAKES);
    if (map.getSource(QUAKES)) map.removeSource(QUAKES);
  });

  map.on('style.load', draw);
  map.on('click', e => {
    if (!map.getLayer(QUAKES)) return;
    const f = map.queryRenderedFeatures(e.point, { layers: [QUAKES] })[0];
    if (!f || f.geometry.type !== 'Point') return;
    const [lng, lat, depth] = f.geometry.coordinates as number[];
    const p = f.properties;
    const box = document.createElement('div');
    box.style.color = '#111';
    for (const text of [`M ${Number(p.mag).toFixed(1)}`, String(p.place ?? ''), `Depth: ${Math.round(depth ?? 0)} km`, new Date(Number(p.time)).toLocaleString()]) {
      box.append(Object.assign(document.createElement('div'), { textContent: text }));
    }
    popup?.remove();
    popup = new maplibregl.Popup().setLngLat([lng!, lat!]).setDOMContent(box).addTo(map);
  });
}

function addFires(map: MapLibreMap): void {
  let timer = 0;
  const source = 'NASA GIBS · yesterday (UTC)';

  function draw(): void {
    if (!row.on()) return;
    try {
      if (!map.getSource(FIRES)) map.addSource(FIRES, { type: 'raster', tiles: [fireTiles()], tileSize: 256, maxzoom: 9, attribution: 'Fires: NASA GIBS / FIRMS' });
      if (!map.getLayer(FIRES)) map.addLayer({ id: FIRES, type: 'raster', source: FIRES });
    } catch {
      // The style is still loading: 'style.load' calls this again.
    }
  }

  const row = addRow(FIRES, 'Active fires', '🔥', source, on => {
    window.clearInterval(timer);
    if (on) {
      draw();
      let tiles = fireTiles();
      // The day changes while the page stays open.
      timer = window.setInterval(() => {
        const next = fireTiles();
        if (next === tiles) return;
        tiles = next;
        map.getSource<RasterTileSource>(FIRES)?.setTiles([next]);
      }, FIRES_MS);
      return;
    }
    if (map.getLayer(FIRES)) map.removeLayer(FIRES);
    if (map.getSource(FIRES)) map.removeSource(FIRES);
  });

  map.on('style.load', draw);
  map.on('sourcedata', e => {
    if (e.sourceId === FIRES && row.on() && e.isSourceLoaded) row.status(source);
  });
  map.on('error', e => {
    if (row.on() && (e as { sourceId?: string }).sourceId === FIRES) row.status('Some tiles failed · NASA GIBS');
  });
}

export function addHazards(map: MapLibreMap): void {
  // Fires first, so that their row comes first and the earthquake dots draw over them.
  addFires(map);
  addEarthquakes(map);
}
