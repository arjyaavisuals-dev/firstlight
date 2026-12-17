// The Rain layer: RainViewer's radar mosaic, its last two hours as a loop.
// Ported from Aegis Martin (MIT License): src/components/RainBar.tsx.
//
// Every frame (one each ten minutes, see api/rain.ts) is its own raster layer.
// RainViewer lets a viewer have 500 tiles a minute, 300 in a burst, so the
// tiles are its 512 px ones (a quarter as many), only the frames the slider
// needs are shown, two loading at once, and a refusal (429) stops the loop and
// goes back to the newest frame for a minute. Between two frames the radar
// crossfades, so the rain drifts rather than jumps.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './rain.css';
import { createPanel, type Settings } from './rain-panel';
import { CLOUDS_LAYER } from './live-clouds';
import { ago, classify, type Step } from './rain-scale';
import type { SignalState } from './temperature-legend';
import { bracketTime } from './wind/wind-layer';

/** Temperature reads this too, to stay under the rain. */
export const RAIN_PREFIX = 'rain-radar-';
const STORE = 'firstlight.rain';
const MIN = 60_000;
/** Radar minutes played per second. */
const RATES = [10, 20, 40];
/** At the newest frame, the loop rests this long before going round. */
const HOLD_MS = 1200;
/** Frames loading tiles at once. */
const MAX_LOADING = 2;
/** After RainViewer refuses a tile, how long to ask only for the newest frame. */
const BUSY_MS = 60_000;
const ATTRIBUTION = 'Rain: <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>';

type Frame = { time: number; path: string };
type Radar = { host: string; frames: Frame[] };

function readSettings(): Settings {
  const out: Settings = { opacity: 0.75, snow: true, rate: 20, open: false };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    if (typeof saved?.opacity === 'number') out.opacity = Math.min(1, Math.max(0.2, saved.opacity));
    if (typeof saved?.snow === 'boolean') out.snow = saved.snow;
    if (RATES.includes(saved?.rate)) out.rate = saved.rate;
    if (typeof saved?.open === 'boolean') out.open = saved.open;
  } catch {
    /* storage blocked or corrupt */
  }
  return out;
}

/** Under the clouds, which hang above the rain; else under the place names. On Satellite there are none, so under the wind, or on top. */
function beneath(map: MapLibreMap): string | undefined {
  if (map.getLayer(CLOUDS_LAYER)) return CLOUDS_LAYER;
  const label = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
  return label ?? (map.getLayer('wind-streamlines') ? 'wind-streamlines' : undefined);
}

export function addRain(map: MapLibreMap): void {
  const settings = readSettings();
  let on = false;
  let ready = false;
  let radar: Radar | null = null;
  let times: number[] = [];
  let unavailable = false;
  /** The slider; Infinity follows the newest frame. */
  let time = Infinity;
  let playing = false;
  let busyUntil = 0;
  let centre: Step | null | undefined;
  /** Frames with a source and layer on the map. */
  const added = new Set<number>();
  /** Frames whose layer is visible, and so loading or loaded. */
  let shown = new Set<number>();
  /** Shown frames the map has rendered since: it has asked for their tiles. */
  const rendered = new Set<number>();
  let loaded = new Set<number>();
  const painted = new Map<number, number>();
  let refreshTimer = 0;
  let busyTimer = 0;
  let checkTimer = 0;
  let centreTimer = 0;
  let raf = 0;
  /** Bumped on every start and stop, so an answer to an older request is ignored. */
  let turn = 0;
  let reported: SignalState | null = null;

  const panel = createPanel({
    toggle() {
      const at = current();
      const last = times.at(-1) ?? 0;
      if (!playing && at >= last) time = times[0] ?? Infinity;
      if (playing && at >= last) time = Infinity;
      playing = !playing;
      if (playing) play();
      else cancelAnimationFrame(raf);
      update();
    },
    step(direction) {
      const at = current();
      const target = direction > 0 ? times.find(t => t > at + 1) : [...times].reverse().find(t => t < at - 1);
      if (target !== undefined) place(target);
    },
    seek(t) {
      if (busy()) return;
      pause();
      place(t);
    },
    live() {
      pause();
      time = Infinity;
      update();
    },
    nextRate() {
      change({ rate: RATES[(RATES.indexOf(settings.rate) + 1) % RATES.length]! });
    },
    change,
  });

  function change(patch: Partial<Settings>): void {
    const snow = settings.snow;
    Object.assign(settings, patch);
    try {
      localStorage.setItem(STORE, JSON.stringify(settings));
    } catch {
      /* storage blocked */
    }
    panel.sync(settings);
    // Snow is part of the tile address, so the frames are made again.
    if (settings.snow !== snow) {
      removeFrames();
      addFrames();
      readCentre();
    }
    update();
  }

  const busy = () => busyUntil > Date.now();

  /** Where the slider is, inside the run. */
  function current(): number {
    return Math.min(times.at(-1) ?? 0, Math.max(times[0] ?? 0, time));
  }

  /** The end of the track means "follow the newest". */
  function place(t: number): void {
    time = t >= (times.at(-1) ?? 0) ? Infinity : t;
    update();
  }

  function pause(): void {
    playing = false;
    cancelAnimationFrame(raf);
  }

  function report(state: SignalState): void {
    if (state === reported) return;
    reported = state;
    window.dispatchEvent(new CustomEvent('layer-status', { detail: { key: 'rain', state } }));
  }

  const tileUrl = (frame: Frame) => `${radar!.host}${frame.path}/512/{z}/{x}/{y}/2/1_${settings.snow ? 1 : 0}.png`;

  /** A source and a hidden layer per frame; also puts them back after a look switch. */
  function addFrames(): void {
    try {
      if (!on || !ready || !radar || !map.getStyle()) return;
      const before = beneath(map);
      for (const frame of radar.frames) {
        const id = RAIN_PREFIX + frame.time;
        if (map.getSource(id)) continue;
        map.addSource(id, { type: 'raster', tileSize: 512, maxzoom: 7, attribution: ATTRIBUTION, tiles: [tileUrl(frame)] });
        map.addLayer(
          {
            id,
            type: 'raster',
            source: id,
            layout: { visibility: 'none' },
            paint: { 'raster-opacity': 0, 'raster-fade-duration': 0, 'raster-opacity-transition': { duration: 0, delay: 0 } },
          },
          before,
        );
        added.add(frame.time);
      }
    } catch {
      /* the style is not ready; style.load tries again */
    }
  }

  function removeFrame(t: number): void {
    const id = RAIN_PREFIX + t;
    try {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    } catch {
      /* the map is already gone */
    }
    added.delete(t);
    shown.delete(t);
    rendered.delete(t);
    loaded.delete(t);
    painted.delete(t);
  }

  function removeFrames(): void {
    for (const t of [...added]) removeFrame(t);
  }

  /** Forgets frames a new look has already wiped from the map. */
  function forgetFrames(): void {
    added.clear();
    shown = new Set();
    rendered.clear();
    loaded = new Set();
    painted.clear();
  }

  /** Shows the frames the slider needs, crossfades them, and redraws the strip. */
  function update(): void {
    if (!on) return;
    const at = current();
    const [i0, i1, w] = bracketTime(times, at);
    const n = times.length;

    if (radar && added.size) {
      const order = busy() ? [n - 1]
        : playing ? [i0, i1, i1 + 1, i1 + 2].map(i => i % n)
        : w <= 0 ? [i0] : w >= 1 ? [i1] : [i0, i1];
      const next = new Set<number>();
      let loading = 0;
      for (const i of order) {
        const t = times[i];
        if (t === undefined || next.has(t) || !added.has(t)) continue;
        if (!loaded.has(t)) {
          if (loading >= MAX_LOADING) continue;
          loading++;
        }
        next.add(t);
      }
      // Until one of them is in, keep up whatever is on screen now.
      if (![...next].some(t => loaded.has(t))) {
        for (const t of shown) if ((painted.get(t) ?? 0) > 0) next.add(t);
      }
      let changed = false;
      for (const t of added) {
        const visible = next.has(t);
        if (visible === shown.has(t)) continue;
        map.setLayoutProperty(RAIN_PREFIX + t, 'visibility', visible ? 'visible' : 'none');
        rendered.delete(t);
        changed = true;
      }
      shown = next;
      if (changed) map.triggerRepaint();

      // Paint the two frames either side of the slider. While one is loading, hold the other.
      const a = times[i0]!;
      const b = times[i1]!;
      if (loaded.has(a) || loaded.has(b)) {
        const mix = loaded.has(a) && loaded.has(b) ? w : loaded.has(b) ? 1 : 0;
        for (const t of added) {
          const target = t === a ? settings.opacity * (1 - mix) : t === b ? settings.opacity * mix : 0;
          const value = Math.round(target * 1000) / 1000;
          if (painted.get(t) === value) continue;
          map.setPaintProperty(RAIN_PREFIX + t, 'raster-opacity', value);
          painted.set(t, value);
        }
      }
    }

    const live = time === Infinity || (!playing && at >= (times.at(-1) ?? 0));
    panel.render({
      times: radar ? times : null,
      at,
      age: live ? 'Live' : ago(Date.now() - at),
      loaded,
      playing,
      busy: busy(),
      unavailable,
      centre,
    });
  }

  /** Which shown frames have their tiles in. At most every 80 ms. */
  function checkLoaded(): void {
    if (checkTimer) return;
    checkTimer = window.setTimeout(() => {
      checkTimer = 0;
      if (!on) return;
      const ready = new Set<number>();
      for (const t of shown) {
        const id = RAIN_PREFIX + t;
        if (rendered.has(t) && map.getSource(id) && map.isSourceLoaded(id)) ready.add(t);
      }
      if (ready.size === loaded.size && [...ready].every(t => loaded.has(t))) return;
      loaded = ready;
      if (ready.size) report('ok');
      update();
      readCentre();
    }, 80);
  }

  /** Play: radar time runs at `rate` minutes a second and waits for frames that are not in yet. */
  function play(): void {
    let lastFrame = performance.now();
    let held = 0;
    const tick = (now: number) => {
      if (!playing || !on) return;
      const dt = Math.min(now - lastFrame, 100);
      lastFrame = now;
      const start = times[0]!;
      const end = times.at(-1)!;
      const at = current();
      if (at >= end) {
        held += dt;
        if (held >= HOLD_MS && loaded.has(start)) {
          held = 0;
          time = start;
        }
      } else {
        const next = Math.min(end, at + (dt * settings.rate * MIN) / 1000);
        const [a, b] = bracketTime(times, next);
        if (loaded.has(times[a]!) && loaded.has(times[b]!)) time = next;
      }
      update();
      raf = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  /** The radar at the middle of the map, from the tile the map itself shows. */
  function readCentre(): void {
    window.clearTimeout(centreTimer);
    centreTimer = window.setTimeout(() => {
      if (!on || !radar || busy() || playing) return;
      const [i0, i1, w] = bracketTime(times, current());
      const frame = radar.frames[w < 0.5 ? i0 : i1];
      if (!frame) return;
      const { lng, lat } = map.getCenter();
      const z = Math.max(0, Math.min(7, Math.floor(map.getZoom())));
      const n = 2 ** z;
      const x = ((lng + 180) / 360) * n;
      const rad = (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180;
      const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
      const tx = ((Math.floor(x) % n) + n) % n;
      const ty = Math.min(n - 1, Math.max(0, Math.floor(y)));
      const mine = turn;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        if (mine !== turn || !ctx) return;
        const size = img.naturalWidth || 512;
        const px = Math.min(size - 1, Math.floor((x - Math.floor(x)) * size));
        const py = Math.min(size - 1, Math.floor((y - Math.floor(y)) * size));
        ctx.drawImage(img, px, py, 1, 1, 0, 0, 1, 1);
        centre = classify(ctx.getImageData(0, 0, 1, 1).data);
        update();
      };
      img.src = tileUrl(frame).replace('{z}', String(z)).replace('{x}', String(tx)).replace('{y}', String(ty));
    }, 250);
  }

  /** The frames. A new one lands every ten minutes. */
  async function load(): Promise<void> {
    const mine = turn;
    try {
      const res = await fetch('/api/rain', { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as Radar;
      if (mine !== turn) return;
      if (!body.frames?.length) throw new Error('no frames');
      unavailable = false;
      const same = radar && radar.host === body.host && radar.frames.length === body.frames.length
        && radar.frames[0]!.time === body.frames[0]!.time && radar.frames.at(-1)!.time === body.frames.at(-1)!.time;
      if (!same) {
        radar = body;
        times = body.frames.map(f => f.time);
        for (const t of [...added]) if (!times.includes(t)) removeFrame(t);
        addFrames();
        readCentre();
      }
    } catch (e) {
      if (mine !== turn) return;
      console.warn('[rain]', e);
      unavailable = true;
      if (!radar) report('fail');
    }
    update();
  }

  function refused(): void {
    busyUntil = Date.now() + BUSY_MS;
    pause();
    time = Infinity;
    window.clearTimeout(busyTimer);
    busyTimer = window.setTimeout(update, BUSY_MS + 100);
    update();
  }

  function start(): void {
    turn++;
    reported = null;
    report('load');
    panel.sync(settings);
    panel.show();
    update();
    void load();
    refreshTimer = window.setInterval(() => void load(), 2 * MIN);
  }

  function stop(): void {
    turn++;
    pause();
    for (const timer of [busyTimer, checkTimer, centreTimer]) window.clearTimeout(timer);
    checkTimer = 0;
    window.clearInterval(refreshTimer);
    removeFrames();
    radar = null;
    times = [];
    time = Infinity;
    centre = undefined;
    panel.hide();
  }

  map.once('style.load', () => {
    ready = true;
    if (on) start();
  });
  map.on('style.load', () => {
    if (!ready || !on) return;
    forgetFrames();
    addFrames();
    update();
  });
  map.on('render', () => {
    if (!on || shown.size === rendered.size) return;
    for (const t of shown) rendered.add(t);
    checkLoaded();
  });
  map.on('sourcedata', e => {
    if (on && e.sourceId.startsWith(RAIN_PREFIX)) checkLoaded();
  });
  map.on('idle', () => {
    if (on) checkLoaded();
  });
  map.on('moveend', () => {
    if (on) readCentre();
  });
  map.on('error', e => {
    const { sourceId, error } = e as unknown as { sourceId?: string; error?: { status?: number } };
    if (on && sourceId?.startsWith(RAIN_PREFIX) && error?.status === 429) refused();
  });

  const button = document.createElement('button');
  button.id = 'rain';
  button.type = 'button';
  button.textContent = 'Rain';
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
