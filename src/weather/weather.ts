// The Weather section: observed US rain radar, lightning density and satellite infrared as map layers, the
// time controls that play them back, the weather at the middle of the map, and the panel on the right that
// holds them. Ported from Bilawal-gods-eye (src/layers/weather/, src/ui/viewWeather.js, weather.css).
import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import './weather-wind.css';
import { createLocalWorldClock, createWeatherClock } from './weather-clock';
import { WEATHER_PROTOCOL, weatherProtocolHandler } from './weather-infrared';
import { createWeatherLayer, type WeatherLayer } from './weather-layer';
import { createWeatherPanel } from './weather-panel';
import { createViewWeather, readOpenMeteo } from './weather-readout';
import { createWeatherSource } from './weather-source';

/** After the map last moved, how long it counts as moving. */
const MOVING_MS = 700;

export function addWeather(map: MapLibreMap): void {
  maplibregl.addProtocol(WEATHER_PROTOCOL, weatherProtocolHandler);

  const world = createLocalWorldClock();
  const clock = createWeatherClock({ world });
  const feed = createWeatherSource();
  let panel: ReturnType<typeof createWeatherPanel> | null = null;
  const onChange = () => panel?.invalidate();
  const layers: WeatherLayer[] = ['weather-radar', 'weather-lightning', 'weather-clouds'].map(id => createWeatherLayer({ map, feed, clock, id, onChange }));
  for (const layer of layers) layer.init();

  /** Each switched-on layer asks its source again at its own pace. */
  const timers = new Map<string, number>();
  function toggle(layer: WeatherLayer): void {
    if (layer.isEnabled()) {
      layer.disable();
      window.clearInterval(timers.get(layer.id));
      timers.delete(layer.id);
      return;
    }
    layer.enable();
    const refresh = () => void layer.update();
    if (map.isStyleLoaded()) refresh();
    else map.once('style.load', refresh);
    timers.set(layer.id, window.setInterval(refresh, layer.updateInterval));
  }

  /* The weather at the middle of the map, read once it holds still. */
  let lastMove = 0;
  let shownAt = 0;
  const input = () => {
    const { lat, lng } = map.getCenter().wrap();
    return { shown: Boolean(panel?.isShown()), moving: Date.now() - lastMove < MOVING_MS, mountId: 1, center: { lat, lon: lng } };
  };
  const readout = createViewWeather({
    read: (lat, lon, { signal }) => readOpenMeteo(lat, lon, { signal }),
    publish: state => panel?.setReadout(state),
    readCurrentInput: input,
  });
  /** A turning globe moves every frame, so a move is read only when it has settled. */
  let settle = 0;
  const reread = () => {
    window.clearTimeout(settle);
    settle = window.setTimeout(() => readout.update(input()), MOVING_MS + 50);
  };
  map.on('move', () => {
    lastMove = Date.now();
  });
  map.on('moveend', reread);

  panel = createWeatherPanel({ layers, clock, world, toggle });
  panel.onShownChange(() => {
    shownAt = Date.now();
    reread();
  });
  // "Read map centre": the globe stops turning, then the centre is read.
  panel.onRefresh(() => {
    window.dispatchEvent(new Event('stop-spin'));
    lastMove = 0;
    reread();
  });
  document.body.append(panel.el);
  window.setInterval(() => readout.pulse(), 30_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) readout.pulse();
  });
  if (panel.isShown() && shownAt === 0) reread();
}
