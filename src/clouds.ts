// The Clouds layer and its on/off button. The drawing is Aegis Martin's (see
// live-clouds*.ts): a custom layer that hangs NOAA's satellite cloud over the
// globe, under the place names, put back when the look changes.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { CLOUDS_ATTRIBUTION, CLOUDS_CREDIT, CLOUDS_LAYER, frameTime } from './live-clouds';
import { createCloudLayer } from './live-clouds-layer';
import { addSkyClouds } from './sky-clouds';
import type { SignalState } from './temperature-legend';

/** A new frame lands every hour; this is how often to see whether it is up. */
const CHECK_MS = 5 * 60_000;

/** Under the place names. On Satellite there are none, so under the wind, or on top. */
function beneath(map: MapLibreMap): string | undefined {
  const label = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
  return label ?? (map.getLayer('wind-streamlines') ? 'wind-streamlines' : undefined);
}

export function addClouds(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let layer: ReturnType<typeof createCloudLayer> | null = null;
  let timer = 0;

  function report(state: SignalState): void {
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'clouds', state } }));
  }

  /** The layer and its credit: added now, and again if a new look wipes them. */
  function ensure(): void {
    try {
      if (!on || !map.getStyle()) return;
      if (!map.getLayer(CLOUDS_LAYER)) {
        // A new look drops the old layer without telling it to let go of its tiles.
        layer?.onRemove?.(map, undefined as never);
        layer = createCloudLayer(CLOUDS_LAYER, report);
        map.addLayer(layer, beneath(map));
      }
      layer?.setFrame(frameTime());
      // The clouds come from no source of their own, so an empty one carries NOAA's credit.
      if (!map.getSource(CLOUDS_CREDIT)) {
        map.addSource(CLOUDS_CREDIT, {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
          attribution: CLOUDS_ATTRIBUTION,
        });
      }
      if (!map.getLayer(CLOUDS_CREDIT)) map.addLayer({ id: CLOUDS_CREDIT, type: 'circle', source: CLOUDS_CREDIT });
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function start(): void {
    report('load');
    ensure();
    timer = window.setInterval(ensure, CHECK_MS);
  }

  function stop(): void {
    window.clearInterval(timer);
    try {
      if (map.getLayer(CLOUDS_LAYER)) map.removeLayer(CLOUDS_LAYER);
      if (map.getLayer(CLOUDS_CREDIT)) map.removeLayer(CLOUDS_CREDIT);
      if (map.getSource(CLOUDS_CREDIT)) map.removeSource(CLOUDS_CREDIT);
    } catch {
      /* the map is already gone */
    }
    layer = null;
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (ready && on) ensure();
  });

  const button = document.createElement('button');
  button.id = 'clouds';
  button.type = 'button';
  button.textContent = 'Clouds';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    if (!ready) return;
    if (on) start();
    else stop();
  });
  document.body.append(button);

  // Clouds in the sky of street view, while this layer is on.
  addSkyClouds(map);
}
