// The Cyclones layer: every current tropical cyclone's track, forecast cone and
// positions, from GDACS through api/cyclones.ts. Ported from Aegis Martin (MIT License):
// src/components/HazardLayers.tsx.
//
// An ordinary MapLibre layer over the globe, put back after a look change and refreshed
// every ten minutes. A click on a position opens a small card with the storm's name and alert.
import type { Popup } from 'maplibre-gl';
import { type GeoJSONSource, type LayerSpecification, type Map as MapLibreMap } from 'maplibre-gl';
import './explore.css';
import { openPopup, statusChip } from './am-ui';
import type { SignalState } from './temperature-legend';

const SOURCE = 'cyclones';
const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 30_000;
const chip = statusChip('Cyclones');
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const LAYERS: LayerSpecification[] = [
  {
    id: 'cyclone-cone',
    type: 'fill',
    source: SOURCE,
    filter: ['==', ['get', 'kind'], 'cone'],
    paint: { 'fill-color': '#00d4ff', 'fill-opacity': 0.14 },
  },
  {
    id: 'cyclone-track',
    type: 'line',
    source: SOURCE,
    filter: ['==', ['get', 'kind'], 'track'],
    paint: { 'line-color': '#e8eaed', 'line-width': 2 },
  },
  {
    id: 'cyclone-position',
    type: 'circle',
    source: SOURCE,
    filter: ['==', ['get', 'kind'], 'position'],
    paint: {
      'circle-radius': 5,
      'circle-stroke-width': 1,
      'circle-stroke-color': '#06060c',
      'circle-color': ['match', ['get', 'alert'], 'Red', '#ff4d4d', 'Orange', '#ffa53d', '#4dd98a'],
    },
  },
];
const IDS = LAYERS.map(layer => layer.id);

export function addCyclones(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let data: GeoJSON.FeatureCollection = EMPTY;
  let storms = 0;
  let loaded = false;
  let timer = 0;
  let hovering = false;
  let card: Popup | null = null;

  const report = (state: SignalState) =>
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'cyclones', state, count: storms } }));

  /** The source and layers: added now, and again if a new look wipes them. */
  function ensure(): void {
    try {
      if (!on || !map.getStyle()) return;
      if (!map.getSource(SOURCE)) {
        map.addSource(SOURCE, {
          type: 'geojson',
          data,
          attribution: 'Cyclones: <a href="https://www.gdacs.org" target="_blank" rel="noopener">GDACS</a>',
        });
      }
      // Under the place names. On Satellite there are none, so on top.
      const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
      for (const layer of LAYERS) if (!map.getLayer(layer.id)) map.addLayer(layer, before);
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function remove(): void {
    try {
      for (const id of IDS) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    } catch {
      /* the map is already gone */
    }
  }

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    try {
      const res = await fetch('/api/explore?layer=cyclones', { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as GeoJSON.FeatureCollection & { storms?: number };
      if (!Array.isArray(body.features)) throw new Error('bad feed');
      data = body;
      storms = body.storms ?? 0;
      loaded = true;
      if (!on) return;
      ensure();
      (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(data);
      chip.set(storms ? `${storms} active` : 'none active now');
      report('ok');
      timer = window.setTimeout(() => void load(), REFRESH_MS);
    } catch (e) {
      console.warn('[cyclones]', e);
      if (!on) return;
      chip.set('unavailable, retrying');
      report('fail');
      timer = window.setTimeout(() => void load(), RETRY_MS);
    }
  }

  function start(): void {
    if (!loaded) report('load');
    chip.set(loaded ? (storms ? `${storms} active` : 'none active now') : 'loading…');
    ensure();
    void load();
  }

  function stop(): void {
    window.clearTimeout(timer);
    card?.remove();
    if (hovering) map.getCanvas().style.cursor = '';
    hovering = false;
    remove();
  }

  // The popup opens on the exact point clicked, as in Aegis Martin.
  const pick = (point: { x: number; y: number }) =>
    map.getLayer('cyclone-position') ? map.queryRenderedFeatures([point.x, point.y], { layers: ['cyclone-position'] })[0] : undefined;

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && on) ensure();
  });

  map.on('mousemove', e => {
    if (!on) return;
    if (pick(e.point)) {
      map.getCanvas().style.cursor = 'pointer';
      hovering = true;
    } else if (hovering) {
      map.getCanvas().style.cursor = '';
      hovering = false;
    }
  });

  map.on('click', e => {
    if (!on) return;
    const feature = pick(e.point);
    if (!feature || feature.geometry.type !== 'Point') return;
    const p = (feature.properties ?? {}) as Record<string, string>;
    card = openPopup(
      map,
      [e.lngLat.lng, e.lngLat.lat],
      [p.name, `Alert: ${p.alert}`, p.severity, p.time && `Track time: ${p.time} UTC`, 'Source: GDACS'],
      card,
    );
  });

  const button = document.createElement('button');
  button.id = 'cyclones';
  button.type = 'button';
  button.textContent = 'Cyclones';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    chip.show(on);
    if (on) chip.set('loading…');
    if (!ready) return;
    if (on) start();
    else stop();
  });
  document.body.append(button);
}
