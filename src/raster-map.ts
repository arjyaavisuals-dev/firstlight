// A filled world map from the 0.25 degree GFS, a day ahead: WeatherLayers GL's RasterLayer with
// its own timeline and scale. Radar (radar.ts), Humidity (humidity.ts), Solar (solar.ts) and CAPE (cape.ts) are all drawn by this.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { make, setDeckLayers } from './deck-overlay';
import { blendAt, readRadar, unzip, type ByteField } from './radar-field';
import './raster-map.css';
import type { SignalState } from './temperature-legend';

const HOUR_MS = 3_600_000;
const CHECK_MS = 5 * 60_000;
const LOAD_TIMEOUT_MS = 75_000;
/** The timeline: a day ahead in three-hour steps. */
const FRAMES = 9;
const FRAME_HOURS = 3;

export type RasterMap = {
  /** Names the data field, the HUD row and the button. */
  key: 'radar' | 'humidity' | 'solar' | 'cape';
  label: string;
  /** The scale's heading and unit. */
  title: string;
  unit: string;
  palette: [number, string][];
  /** The bytes are the value times this. */
  scale: number;
  opacity: number;
};

export function addRasterMap(map: MapLibreMap, { key, label, title, unit, palette, scale, opacity }: RasterMap): void {
  const url = `/api/temperature?format=data&field=${key}`;
  let on = false;
  let ready = false;
  /** The first frame's hour, in hours since 1970. */
  let baseHour = NaN;
  let times: number[] = [];
  let frames: (ByteField | undefined)[] = [];
  let pending: (Promise<void> | undefined)[] = [];
  /** Frames are fetched one after another, so NOAA is not asked for a day at once. */
  let queue: Promise<void> = Promise.resolve();
  /** Where the slider is, as a time in milliseconds. */
  let moment = 0;
  let timer = 0;
  let timeline: { pause(): void; readonly running: boolean } | null = null;
  /** Bumped by every start and stop, so an answer to an older request is ignored. */
  let turn = 0;

  const dock = document.createElement('div');
  dock.id = `${key}-scale`;
  dock.className = 'raster-dock';
  dock.hidden = true;
  const timeBox = document.createElement('div');
  const legendBox = document.createElement('div');
  dock.append(timeBox, legendBox);
  document.body.append(dock);
  let legendDrawn = false;

  function report(state: SignalState): void {
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key, state } }));
  }

  async function draw(): Promise<void> {
    if (!on) return;
    const mine = turn;
    const WeatherLayers = await import('weatherlayers-gl');
    const blend = blendAt(times, i => !!frames[i], moment);
    if (!on || mine !== turn || !blend) return;
    const field = frames[blend.from]!;
    const before = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
    await setDeckLayers(map, key, [
      make(WeatherLayers.RasterLayer, {
        id: `${key}-raster`,
        image: field.image,
        image2: blend.weight ? frames[blend.to]!.image : null,
        imageWeight: blend.weight,
        bounds: field.bounds,
        imageUnscale: [0, 255 / scale],
        opacity,
        imageInterpolation: WeatherLayers.ImageInterpolation.CUBIC,
        palette,
        ...(before ? { beforeId: before } : {}),
      }),
    ], () => on && mine === turn);
  }

  /** Fetches one frame once. A failure leaves it missing, to be asked for again. */
  function loadFrame(i: number): Promise<void> {
    if (frames[i]) return Promise.resolve();
    const mine = turn;
    const held = pending[i];
    if (held) return held;
    const task = queue.then(async () => {
      if (mine !== turn) return;
      try {
        const res = await fetch(`${url}&at=${baseHour + i * FRAME_HOURS}`, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
        if (!res.ok) throw new Error(String(res.status));
        const next = readRadar(await unzip(await res.arrayBuffer()), res.headers);
        if (!next) throw new Error('unexpected field');
        if (mine === turn) frames[i] = next;
      } catch (e) {
        console.warn(`[${key}]`, e);
        if (mine === turn) pending[i] = undefined;
      }
    });
    queue = task;
    pending[i] = task;
    return task;
  }

  /** Draws the library's scale and timeline, and shows the first hour. */
  async function begin(): Promise<void> {
    const mine = ++turn;
    baseHour = Math.floor(Date.now() / HOUR_MS);
    times = Array.from({ length: FRAMES }, (_, i) => (baseHour + i * FRAME_HOURS) * HOUR_MS);
    frames = [];
    pending = [];
    queue = Promise.resolve();
    moment = times[0]!;
    try {
      await loadFrame(0);
      if (mine !== turn) return;
      if (!frames[0]) throw new Error('no first frame');
      const WeatherLayers = await import('weatherlayers-gl');
      if (mine !== turn) return;
      if (!legendDrawn) {
        new WeatherLayers.LegendControl({ title, unitFormat: { unit }, palette }).addTo(legendBox);
        legendDrawn = true;
      }
      const datetimes = times.map(t => new Date(t).toISOString());
      const control = new WeatherLayers.TimelineControl({
        datetimes,
        datetime: datetimes[0]!,
        datetimeInterpolate: true,
        onPreload: wanted => wanted.map(d => loadFrame(datetimes.indexOf(d))),
        onUpdate: datetime => {
          // A timeline that has been replaced stops itself.
          if (mine !== turn) return control.pause();
          moment = Date.parse(datetime);
          void draw();
        },
      });
      timeline = control;
      timeBox.replaceChildren();
      control.addTo(timeBox);
      await draw();
      if (mine === turn) report('ok');
    } catch (e) {
      console.warn(`[${key}]`, e);
      if (mine === turn) report('fail');
    }
  }

  function halt(): void {
    turn++;
    timeline?.pause();
    timeline = null;
    timeBox.replaceChildren();
  }

  function start(): void {
    dock.hidden = false;
    report('load');
    void begin();
    // A new hour starts the day again, but not in the middle of playing.
    timer = window.setInterval(() => {
      if (Math.floor(Date.now() / HOUR_MS) !== baseHour && !timeline?.running) {
        halt();
        void begin();
      }
    }, CHECK_MS);
  }

  function stop(): void {
    halt();
    window.clearInterval(timer);
    dock.hidden = true;
    void setDeckLayers(map, key, []);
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
  button.id = key;
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    on = !on;
    button.setAttribute('aria-pressed', String(on));
    // These maps cover the globe and share a corner of the screen, so one shows at a time.
    if (on) window.dispatchEvent(new CustomEvent('raster-map-on', { detail: key }));
    if (!ready) return;
    if (on) start();
    else stop();
  });
  window.addEventListener('raster-map-on', event => {
    if (on && (event as CustomEvent<string>).detail !== key) button.click();
  });
  document.body.append(button);
}
