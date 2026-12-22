// The Radar (GFS) layer and its on/off button: simulated radar reflectivity 1000 m above ground,
// drawn by WeatherLayers GL's RasterLayer on a darkened map, with the library's own scale. It is
// a model forecast; the Rain layer is the observed radar.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { make, setDeckLayers } from './deck-overlay';
import { readRadar, type ByteField } from './radar-field';
import './radar.css';
import type { SignalState } from './temperature-legend';

const FIELD_URL = '/api/temperature?format=data&field=radar';
const DIM = 'radar-dim';
const HOUR_MS = 3_600_000;
const CHECK_MS = 5 * 60_000;
const LOAD_TIMEOUT_MS = 75_000;

type Stop = [number, string];
/** dBZ to colour, read off the scale of the WeatherLayers demo. It fades in from nothing at 0
 * (the last two digits of the first stop). Hex strings, so there is no doubt about the alpha scale. */
const PALETTE: Stop[] = [
  [0, '#514d9e00'],
  [6, '#514d9e'],
  [9, '#4d59b5'],
  [12, '#4776ba'],
  [15, '#4194b5'],
  [18, '#49af84'],
  [21, '#50c55c'],
  [24, '#57cf47'],
  [27, '#7ad743'],
  [30, '#aae042'],
  [33, '#c4e63c'],
  [36, '#dbd63a'],
  [39, '#e6b03d'],
  [42, '#e2824c'],
  [45, '#d8535f'],
  [48, '#b93461'],
  [51, '#9f215a'],
  [54, '#831844'],
  [57, '#b0748c'],
  [60, '#f9f4f6'],
];

export function addRadar(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let field: ByteField | null = null;
  let fieldHour = NaN;
  let timer = 0;
  /** Bumped by every start and stop, so an answer to an older request is ignored. */
  let turn = 0;

  const scale = document.createElement('div');
  scale.id = 'radar-scale';
  scale.hidden = true;
  document.body.append(scale);
  let scaleDrawn = false;

  function report(state: SignalState): void {
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'radar', state } }));
  }

  /** The dark sheet over the basemap, under the lines and the place names. */
  function dim(): void {
    if (map.getLayer(DIM)) return;
    const before = map.getStyle().layers.find(layer => layer.id.startsWith('deck-') || layer.type === 'symbol')?.id;
    map.addLayer({ id: DIM, type: 'background', paint: { 'background-color': '#262626', 'background-opacity': 0.9 } }, before);
  }

  async function draw(): Promise<void> {
    if (!on || !field) return;
    const mine = turn;
    const WeatherLayers = await import('weatherlayers-gl');
    if (!on || mine !== turn || !field) return;
    if (!scaleDrawn) {
      new WeatherLayers.LegendControl({ title: 'Reflectivity', unitFormat: { unit: 'dBZ' }, palette: PALETTE }).addTo(scale);
      scaleDrawn = true;
    }
    scale.hidden = false;
    dim();
    const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
    await setDeckLayers(map, 'radar', [
      make(WeatherLayers.RasterLayer, {
        id: 'radar-reflectivity',
        image: field.image,
        bounds: field.bounds,
        // The bytes are dBZ x 4.
        imageUnscale: [0, 63.75],
        imageInterpolation: WeatherLayers.ImageInterpolation.CUBIC,
        palette: PALETTE,
        ...(before ? { beforeId: before } : {}),
      }),
    ], () => on && mine === turn);
  }

  async function load(): Promise<void> {
    const mine = turn;
    const hour = Math.floor(Date.now() / HOUR_MS);
    try {
      if (!field || hour !== fieldHour) {
        const res = await fetch(`${FIELD_URL}&k=${hour}`, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
        if (!res.ok) throw new Error(String(res.status));
        const next = readRadar(await res.arrayBuffer(), res.headers);
        if (!next) throw new Error('unexpected field');
        if (mine !== turn) return;
        field = next;
        fieldHour = hour;
      }
      await draw();
      if (mine === turn) report('ok');
    } catch (e) {
      console.warn('[radar]', e);
      if (mine === turn) report('fail');
    }
  }

  function start(): void {
    turn++;
    report('load');
    void load();
    timer = window.setInterval(() => {
      if (Math.floor(Date.now() / HOUR_MS) !== fieldHour) void load();
    }, CHECK_MS);
  }

  function stop(): void {
    turn++;
    window.clearInterval(timer);
    scale.hidden = true;
    void setDeckLayers(map, 'radar', []);
    if (map.getLayer(DIM)) map.removeLayer(DIM);
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  // A new look wipes the style's layers: draw them again.
  map.on('style.load', () => {
    if (ready && on) void draw();
  });

  const button = document.createElement('button');
  button.id = 'radar';
  button.type = 'button';
  button.textContent = 'Radar';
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
