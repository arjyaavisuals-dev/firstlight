// The left-hand HUD: a live readout, the data layers panel, and the feed status
// line under the look buttons.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './hud.css';
import { createIntel } from './intel';

type Key = 'planes' | 'wind' | 'temperature' | 'rain' | 'clouds' | 'bases' | 'fuds' | 'cameras' | 'iss';
type State = 'wait' | 'load' | 'ok' | 'fail';

const KEYS = ['planes', 'wind', 'temperature', 'rain', 'clouds', 'bases', 'fuds', 'cameras', 'iss'] as const;
const NAMES: Record<Key, string> = {
  planes: 'Aircraft',
  wind: 'Wind',
  temperature: 'Temperature',
  rain: 'Rain',
  clouds: 'Clouds',
  bases: 'Military bases',
  fuds: 'Former defense sites',
  cameras: 'Traffic cameras',
  iss: 'ISS',
};
const SOURCES: Record<Key, string> = {
  planes: 'adsb.fi / adsb.lol',
  wind: 'NOAA GFS 10 m',
  temperature: 'NOAA GFS 2 m',
  rain: 'RainViewer radar',
  clouds: 'NOAA satellites',
  bases: 'MIRTA via USDOT BTS',
  fuds: 'USACE FUDS',
  cameras: 'NDOT / Caltrans / NYC DOT',
  iss: 'wheretheiss.at',
};
/** The heading that opens each group of rows, above the first layer in it. */
const GROUPS: Partial<Record<Key, string>> = { planes: 'Air traffic', wind: 'Weather', bases: 'Defense sites', cameras: 'Cameras', iss: 'Space' };
const KINDS = [
  ['commercial_flights', 'Airline', '#ffffff'],
  ['private_flights', 'Private', '#ffd700'],
  ['private_jets', 'Jet', '#ff9500'],
  ['military_flights', 'Military', '#f97316'],
] as const;
const ICONS: Record<Key, string> = {
  planes: '<path d="M12 2l1.5 2v5l8 5v2l-8-2.5V19l2.5 2v1L12 21l-4 1v-1l2.5-2v-5.500L2.500 16v-2l8-5V4z"/>',
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h7" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  temperature:
    '<path d="M10 14.5V5a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 9v7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  clouds: '<path d="M7 18a4.500 4.500 0 0 1-.5-9 6 6 0 0 1 11.3 1.5A3.800 3.800 0 0 1 17 18z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  rain: '<path d="M7 15a4 4 0 0 1-.5-8 6 6 0 0 1 11.3 1.5A3.300 3.300 0 0 1 17 15zM8 18l-1 3M12.500 18l-1 3M17 18l-1 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // A shield with a star.
  bases:
    '<path d="M12 2.8l7 2.6v5.6c0 4.4-2.9 8.2-7 9.8-4.1-1.6-7-5.4-7-9.8V5.4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 8.2l1.2 2.5 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4z" fill="currentColor"/>',
  cameras:
    '<path d="M3 7h12v10H3zM15 10.5l6-3v9l-6-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="7" cy="11" r="1.4" fill="currentColor"/>',
  // A dashed property line around a warning mark.
  iss: '<path d="M10 9l2-2 2 2-2 2zM3 12l5-3 1 1-5 3zM20 12l-5-3-1 1 5 3zM8 16l1 1-4 2zM16 16l-1 1 4 2z"/><circle cx="12" cy="15" r="1.6"/>',
  fuds:
    '<path d="M4 7l8-4 8 4v10l-8 4-8-4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-dasharray="3 2.4"/><path d="M12 8.5v4.5M12 15.6v.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
};

/** One value for every layer. */
const blank = <T>(value: T) => Object.fromEntries(KEYS.map(key => [key, value])) as Record<Key, T>;

export function addHud(map: MapLibreMap): void {
  const state = blank<State>('wait');
  const at: Partial<Record<Key, number>> = {};
  /** How many sites the defense layers are drawing. */
  const counts: Partial<Record<Key, number>> = {};
  let total = 0;
  let military = 0;
  let peak = 0;

  const hud = document.createElement('aside');
  hud.id = 'hud';
  hud.innerHTML = `
    <section class="hud-panel" aria-label="Data layers">
      <header><h2>Data layers</h2><button type="button" aria-expanded="true" aria-label="Collapse panel">−</button></header>
      <div class="hud-rows"></div>
    </section>`;
  const intel = createIntel(map);
  hud.prepend(intel.el);
  document.body.append(hud);
  const rows = hud.querySelector<HTMLElement>('.hud-rows')!;
  const fold = hud.querySelector<HTMLButtonElement>('header button')!;
  fold.addEventListener('click', () => {
    const open = rows.hidden;
    rows.hidden = !open;
    fold.textContent = open ? '−' : '+';
    fold.setAttribute('aria-expanded', String(open));
    fold.setAttribute('aria-label', open ? 'Collapse panel' : 'Expand panel');
  });

  const feedLine = document.createElement('p');
  feedLine.className = 'hud-feed';

  function render(): void {
    const now = Date.now();
    const busy: string[] = [];
    const failed: string[] = [];
    const active = blank(false);
    for (const key of KEYS) {
      const button = document.getElementById(key);
      if (!button) continue;
      const on = button.getAttribute('aria-pressed') === 'true';
      active[key] = on;
      const s = state[key];
      if (on && (s === 'load' || s === 'wait')) busy.push(NAMES[key]);
      if (on && s === 'fail') failed.push(NAMES[key]);
      const stamp = at[key];
      const age = stamp ? Math.round((now - stamp) / 1000) : 0;
      const ago = age < 60 ? `${age}s` : age < 3600 ? `${Math.floor(age / 60)}m` : `${Math.floor(age / 3600)}h`;
      const live = on && !!stamp && s !== 'fail';

      // The pill reads this: off, loading (Enabling), failed (Lost) or on.
      button.dataset.state = !on ? 'off' : s === 'wait' ? 'load' : s;

      // Line two: where the data comes from, and how fresh it is.
      const meta = button.querySelector('em')!;
      const word = !on
        ? stamp ? `${ago} ago` : 'never'
        : s === 'fail' ? 'no signal' : stamp ? 'live' : 'acquiring';
      meta.textContent = `${SOURCES[key]} · ${word}`;
      meta.dataset.s = !on ? 'off' : s === 'fail' ? 'fail' : stamp ? 'live' : 'wait';

      // Line three: what the layer is showing, only while it has something to say.
      button.querySelector('small')!.textContent = !on
        ? ''
        : s === 'fail'
          ? 'Retrying'
          : !live
            ? ''
            : key === 'planes'
              ? `${total.toLocaleString('en-US')} tracked, ${ago} ago`
              : key === 'wind'
                ? `Peak ${peak} m/s, ${ago} ago`
                : key === 'temperature'
                  ? 'Field current'
                  : key === 'rain'
                    ? 'Radar current'
                    : key === 'clouds'
                      ? 'Imagery current'
                      : key === 'iss'
                        ? `Refreshed every 30 min`
                        : `${(counts[key] ?? 0).toLocaleString('en-US')} ${key === 'cameras' ? 'cameras' : 'sites'}`;
    }
    intel.update({
      planesOn: active.planes,
      windOn: active.wind,
      total: at.planes ? total : null,
      military,
      peak: at.wind ? peak : null,
    });
    feedLine.textContent = busy.length
      ? `Loading live data: ${busy.join(', ')}`
      : failed.length
        ? `Feed lost: ${failed.join(', ')}`
        : 'Live data current';
    feedLine.dataset.state = busy.length ? 'load' : failed.length ? 'fail' : 'ok';
  }

  /** Reads what a feed answered, without changing what the layer receives. */
  function read(key: Key, data: any): void {
    if (key === 'planes') {
      if (!data.total) return;
      total = 0;
      for (const [feed] of KINDS) {
        const n = data[feed]?.length ?? 0;
        total += n;
        if (feed === 'military_flights') military = n;
        const cell = hud.querySelector(`[data-k="${feed}"]`);
        if (cell) cell.textContent = n.toLocaleString('en-US');
      }
    } else {
      if (!data.u || !data.v) return; // the frame index, not a frame
      let max = 0;
      // Frames arrive in tenths of a metre per second.
      for (let i = 0; i < data.u.length; i++) max = Math.max(max, Math.hypot(data.u[i], data.v[i]));
      peak = Math.round(max / 10);
    }
    state[key] = 'ok';
    at[key] = Date.now();
    render();
  }

  // Watch the layers' own requests, so nothing is downloaded twice.
  const plainFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : '';
    const key: Key | null = url.startsWith('/api/flights') ? 'planes' : url.startsWith('/api/wind') ? 'wind' : null;
    if (!key) return plainFetch(input, init);
    if (!at[key]) state[key] = 'load';
    try {
      const res = await plainFetch(input, init);
      if (res.ok) void res.clone().json().then(d => read(key, d)).catch(() => {});
      else state[key] = 'fail';
      return res;
    } catch (e) {
      state[key] = 'fail';
      throw e;
    }
  };

  // Temperature, Rain, Clouds and the defense layers draw through the map, so they report their own state.
  window.addEventListener('layer-status', event => {
    const { key, state: next, count } = (event as CustomEvent<{ key: Key; state: State; count?: number }>).detail;
    if (key !== 'temperature' && key !== 'rain' && key !== 'clouds' && key !== 'bases' && key !== 'fuds' && key !== 'cameras' && key !== 'iss') return;
    state[key] = next;
    if (typeof count === 'number') counts[key] = count;
    if (next === 'load') delete at[key];
    if (next === 'ok') at[key] = Date.now();
    render();
  });

  // The layers and look buttons are created right after this call: collect them then.
  queueMicrotask(() => {
    for (const key of KEYS) {
      const button = document.getElementById(key);
      if (!button) continue;
      button.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[key]}</svg>
        <span><b>${NAMES[key]}</b><em></em><small></small></span><i></i>`;
      button.addEventListener('click', render);
      const group = GROUPS[key];
      if (group) {
        const heading = document.createElement('p');
        heading.className = 'hud-group';
        heading.textContent = group;
        rows.append(heading);
      }
      rows.append(button);
      if (key === 'planes') {
        const legend = document.createElement('dl');
        legend.innerHTML = KINDS.map(
          ([feed, label, color]) => `<div style="--c:${color}"><dt>${label}</dt><dd data-k="${feed}">--</dd></div>`,
        ).join('');
        rows.append(legend);
      }
    }
    document.getElementById('looks')?.append(feedLine);
    render();
    window.setInterval(render, 1000);
  });
}
