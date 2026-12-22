// The Pressure layer and its on/off button: isobars every 4 hPa, with H and L at the highs and
// lows, drawn by WeatherLayers GL from the GFS sea-level pressure that api/temperature.ts serves.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { make, setDeckLayers } from './deck-overlay';
import { readField, type Field } from './temperature-contours';
import type { SignalState } from './temperature-legend';

const FIELD_URL = '/api/temperature?format=data&field=pressure';
const HOUR_MS = 3_600_000;
const CHECK_MS = 5 * 60_000;
const LOAD_TIMEOUT_MS = 75_000;
/** hPa between isobars, and between the heavier ones. */
const MINOR_HPA = 4;
const MAJOR_HPA = 20;
/** Kilometres around a point that it must be the highest or lowest in to be marked. */
const HIGH_LOW_RADIUS_KM = 1500;
const LINE: [number, number, number] = [255, 214, 140];

export function addPressure(map: MapLibreMap): void {
  let on = false;
  let ready = false;
  let field: Field | null = null;
  let fieldHour = NaN;
  let timer = 0;
  /** Bumped by every start and stop, so an answer to an older request is ignored. */
  let turn = 0;

  function report(state: SignalState): void {
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'pressure', state } }));
  }

  async function draw(): Promise<void> {
    if (!on || !field) return;
    const mine = turn;
    const WeatherLayers = await import('weatherlayers-gl');
    if (!on || mine !== turn || !field) return;
    // Under the place names.
    const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
    const data = { image: field.image, bounds: field.bounds, ...(before ? { beforeId: before } : {}) };
    await setDeckLayers(map, 'pressure', [
      make(WeatherLayers.ContourLayer, {
        id: 'pressure-isobars',
        ...data,
        interval: MINOR_HPA,
        majorInterval: MAJOR_HPA,
        width: 1.4,
        color: LINE,
        opacity: 0.9,
      }),
      make(WeatherLayers.HighLowLayer, {
        id: 'pressure-high-low',
        ...data,
        radius: HIGH_LOW_RADIUS_KM,
        textFormatFunction: (value: number) => `${Math.round(value)}`,
        textSize: 13,
        textColor: LINE,
        textOutlineWidth: 2,
        textOutlineColor: [8, 16, 28],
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
        const next = readField(await res.arrayBuffer(), res.headers);
        if (!next) throw new Error('unexpected field');
        if (mine !== turn) return;
        field = next;
        fieldHour = hour;
      }
      await draw();
      if (mine === turn) report('ok');
    } catch (e) {
      console.warn('[pressure]', e);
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
    void setDeckLayers(map, 'pressure', []);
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
  button.id = 'pressure';
  button.type = 'button';
  button.textContent = 'Pressure';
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
