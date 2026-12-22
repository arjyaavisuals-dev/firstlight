// The Temperature layer, its on/off button and its scale. The field is painted
// by api/temperature.ts, ported from Aegis Martin (MIT License): one raster
// source and layer, put under the place names and put back when the look changes.
// Isotherms are drawn over it by WeatherLayers GL (see temperature-contours.ts).
import type { Map as MapLibreMap } from 'maplibre-gl';
import './temperature.css';
import { CLOUDS_LAYER } from './live-clouds';
import { RAIN_PREFIX } from './rain';
import { createContours } from './temperature-contours';
import { createLegend, type SignalState } from './temperature-legend';
import type { Unit } from './temperature-scale';

const SOURCE = 'temperature-field';
const LAYER = 'temperature-field-layer';
const STORE = 'firstlight.temperature';
const DEFAULT_OPACITY = 0.6;
const HOUR_MS = 3_600_000;
/** How often to check whether the hour has turned and the field should be fetched again. */
const CHECK_MS = 5 * 60_000;
const ATTRIBUTION =
  'Temperature: <a href="https://nomads.ncep.noaa.gov/" target="_blank" rel="noopener">NOAA GFS</a>, isotherms by <a href="https://github.com/weatherlayers/weatherlayers-gl" target="_blank" rel="noopener">WeatherLayers GL</a>';

type Prefs = { opacity: number; unit: Unit; contours: boolean };

function readPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    const opacity = typeof saved?.opacity === 'number' ? Math.min(1, Math.max(0.2, saved.opacity)) : DEFAULT_OPACITY;
    return { opacity, unit: saved?.unit === 'F' ? 'F' : 'C', contours: saved?.contours !== false };
  } catch {
    return { opacity: DEFAULT_OPACITY, unit: 'C', contours: true };
  }
}

function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(prefs));
  } catch {
    /* storage blocked */
  }
}

/** Under the rain, the clouds and the place names. With none of them, the field goes on top. */
function beneath(map: MapLibreMap): string | undefined {
  return map.getStyle().layers.find(layer => layer.id.startsWith(RAIN_PREFIX) || layer.id === CLOUDS_LAYER || layer.type === 'symbol')?.id;
}

export function addTemperature(map: MapLibreMap): void {
  const prefs = readPrefs();
  let on = false;
  let ready = false;
  /** The hour the tiles were asked for, so a new hour asks again instead of reusing old tiles. */
  let stamp = Math.floor(Date.now() / HOUR_MS);
  let timer = 0;
  /** Bumped on every start, stop and look-up, so an answer to an older request is ignored. */
  let turn = 0;

  // The isotherms go in the same place as the field, so they sit just above it.
  const contours = createContours(map, () => beneath(map));

  const legend = createLegend({
    opacity: prefs.opacity,
    unit: prefs.unit,
    contours: prefs.contours,
    onOpacity(value) {
      prefs.opacity = value;
      savePrefs(prefs);
      if (map.getLayer(LAYER)) map.setPaintProperty(LAYER, 'raster-opacity', value);
    },
    onUnit(unit) {
      prefs.unit = unit;
      savePrefs(prefs);
    },
    onContours(enabled) {
      prefs.contours = enabled;
      savePrefs(prefs);
      if (!on) return;
      if (enabled) contours.show(stamp);
      else contours.hide();
    },
  });

  /** Tells the scale, and the left-hand panel, how the feed is doing. */
  function report(state: SignalState): void {
    legend.setState(state);
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'temperature', state } }));
  }

  /** The source and layer: added now, and again if a new look wipes them. */
  function ensure(): void {
    try {
      if (!on || !map.getStyle()) return;
      if (!map.getSource(SOURCE)) {
        map.addSource(SOURCE, {
          type: 'raster',
          tileSize: 256,
          maxzoom: 5,
          attribution: ATTRIBUTION,
          tiles: [`${window.location.origin}/api/temperature?z={z}&x={x}&y={y}&k=${stamp}`],
        });
      }
      if (!map.getLayer(LAYER)) {
        map.addLayer(
          {
            id: LAYER,
            type: 'raster',
            source: SOURCE,
            paint: { 'raster-opacity': prefs.opacity, 'raster-fade-duration': 200 },
          },
          beneath(map),
        );
      }
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function clear(): void {
    try {
      if (map.getLayer(LAYER)) map.removeLayer(LAYER);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    } catch {
      /* the map is already gone */
    }
  }

  async function loadRun(): Promise<void> {
    const mine = ++turn;
    try {
      const res = await fetch('/api/temperature', { signal: AbortSignal.timeout(75_000) });
      if (!res.ok) throw new Error(String(res.status));
      const run = (await res.json()) as { run: string; valid: string };
      if (mine === turn && on) legend.setRun(run);
    } catch {
      if (mine === turn) legend.setRun(null);
    }
  }

  /** A new hour has a new field: drop the layer and add it again under a new address. */
  function refresh(): void {
    const hour = Math.floor(Date.now() / HOUR_MS);
    if (!on || hour === stamp) return;
    stamp = hour;
    clear();
    ensure();
    if (prefs.contours) contours.show(stamp);
    void loadRun();
  }

  function start(): void {
    stamp = Math.floor(Date.now() / HOUR_MS);
    report('load');
    legend.show();
    ensure();
    if (prefs.contours) contours.show(stamp);
    void loadRun();
    timer = window.setInterval(refresh, CHECK_MS);
  }

  function stop(): void {
    turn++;
    window.clearInterval(timer);
    contours.hide();
    clear();
    legend.hide();
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (!ready || !on) return;
    ensure();
    if (prefs.contours) contours.restore();
  });
  map.on('sourcedata', e => {
    if (on && e.sourceId === SOURCE && e.isSourceLoaded) report('ok');
  });
  map.on('error', e => {
    if (on && (e as unknown as { sourceId?: string }).sourceId === SOURCE) report('fail');
  });

  const button = document.createElement('button');
  button.id = 'temperature';
  button.type = 'button';
  button.textContent = 'Temperature';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    if (!ready) return;
    if (on) start();
    else stop();
  });
  document.body.append(button);
}
