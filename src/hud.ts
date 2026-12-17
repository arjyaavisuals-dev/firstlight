// The left-hand HUD: a live readout, the data layers panel, and the feed status
// line under the look buttons.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './hud.css';
import { createIntel } from './intel';

type Key = 'planes' | 'wind' | 'temperature' | 'rain' | 'clouds';
type State = 'wait' | 'load' | 'ok' | 'fail';

const KEYS = ['planes', 'wind', 'temperature', 'rain', 'clouds'] as const;
const NAMES: Record<Key, string> = { planes: 'Aircraft', wind: 'Wind', temperature: 'Temperature', rain: 'Rain', clouds: 'Clouds' };
/** Where each layer's data comes from, as its row says it. */
const SOURCES: Record<Key, string> = {
  planes: 'adsb.fi / adsb.lol',
  wind: 'NOAA GFS 10 m',
  temperature: 'NOAA GFS 2 m',
  rain: 'RainViewer radar',
  clouds: 'NOAA GMGSI satellites',
};
/** The shorter name the loading line under the look buttons uses. */
const FEEDS: Record<Key, string> = {
  planes: 'ADS-B',
  wind: 'GFS',
  temperature: 'GFS',
  rain: 'RainViewer',
  clouds: 'GMGSI',
};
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
  rain: '<path d="M7 15a4 4 0 0 1-.5-8 6 6 0 0 1 11.3 1.5A3.3 3.3 0 0 1 17 15zM8 18l-1 3M12.500 18l-1 3M17 18l-1 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
};

export function addHud(map: MapLibreMap): void {
  const state: Record<Key, State> = { planes: 'wait', wind: 'wait', temperature: 'wait', rain: 'wait', clouds: 'wait' };
  const at: Partial<Record<Key, number>> = {};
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
    const active: Record<Key, boolean> = { planes: false, wind: false, temperature: false, rain: false, clouds: false };
    for (const key of KEYS) {
      const button = document.getElementById(key);
      if (!button) continue;
      const on = button.getAttribute('aria-pressed') === 'true';
      active[key] = on;
      const s = state[key];
      const feed = `${FEEDS[key]} ${NAMES[key]}`;
      if (on && (s === 'load' || s === 'wait')) busy.push(feed);
      if (on && s === 'fail') failed.push(feed);
      const stamp = at[key];
      const age = stamp ? Math.round((now - stamp) / 1000) : 0;
      const ago = age < 60 ? `${age}s ago` : `${Math.floor(age / 60)}m ago`;
      // Planes and Wind are timed by their last answer; the map layers are simply live.
      const timed = key === 'planes' || key === 'wind';
      const status = !on
        ? stamp ? ago : 'never'
        : s === 'fail'
          ? 'no signal, retrying'
          : stamp
            ? timed ? ago : 'live'
            : 'loading';
      const line = button.querySelector('small')!;
      line.textContent = `${SOURCES[key]} · ${status}`;
      line.dataset.state = on ? s : 'off';
      const count = !stamp || !on ? '—' : key === 'planes' ? total.toLocaleString('en-US') : key === 'wind' ? `${peak} m/s` : '—';
      button.querySelector('output')!.textContent = count;
    }
    intel.update({
      planesOn: active.planes,
      windOn: active.wind,
      total: at.planes ? total : null,
      military,
      peak: at.wind ? peak : null,
    });
    const label = document.createElement('span');
    label.textContent = busy.length ? 'Loading live data' : failed.length ? 'Feed lost' : 'Live data current';
    const names = document.createElement('b');
    names.textContent = (busy.length ? busy : failed).join(', ');
    feedLine.replaceChildren(label, names);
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

  // Temperature, Rain and Clouds draw through the map, so they report their own state.
  window.addEventListener('layer-status', event => {
    const { key, state: next } = (event as CustomEvent<{ key: Key; state: State }>).detail;
    if (key !== 'temperature' && key !== 'rain' && key !== 'clouds') return;
    state[key] = next;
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
        <span><b>${NAMES[key]}</b><small></small></span><output></output><i></i>`;
      button.addEventListener('click', render);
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
