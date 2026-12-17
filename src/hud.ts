// The left-hand HUD: a live readout, the data layers panel, and the feed status
// line under the look buttons.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './hud.css';

type Key = 'planes' | 'wind';
type State = 'wait' | 'load' | 'ok' | 'fail';

const NAMES: Record<Key, string> = { planes: 'Aircraft', wind: 'Wind' };
const SOURCES: Record<Key, string> = { planes: 'adsb.fi / adsb.lol', wind: 'NOAA GFS 10 m' };
const KINDS = [
  ['commercial_flights', 'Airline', '#ffffff'],
  ['private_flights', 'Private', '#ffd700'],
  ['private_jets', 'Jet', '#ff9500'],
  ['military_flights', 'Military', '#f97316'],
] as const;
const ICONS: Record<Key, string> = {
  planes: '<path d="M12 2l1.5 2v5l8 5v2l-8-2.5V19l2.5 2v1L12 21l-4 1v-1l2.5-2v-5.500L2.500 16v-2l8-5V4z"/>',
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h7" fill="none" stroke="currentColor" stroke-width="1.6"/>',
};

export function addHud(map: MapLibreMap): void {
  const state: Record<Key, State> = { planes: 'wait', wind: 'wait' };
  const at: Partial<Record<Key, number>> = {};
  let total = 0;
  let peak = 0;

  const hud = document.createElement('aside');
  hud.id = 'hud';
  hud.innerHTML = `
    <div class="hud-intel">
      <p>Open source // live feeds</p>
      <strong data-f="view"></strong>
      <p data-f="pos"></p>
      <p data-f="time"></p>
    </div>
    <section class="hud-panel" aria-label="Data layers">
      <header><h2>Data layers</h2><button type="button" aria-expanded="true" aria-label="Collapse panel">−</button></header>
      <div class="hud-rows"></div>
    </section>`;
  document.body.append(hud);
  const field = (name: string) => hud.querySelector<HTMLElement>(`[data-f="${name}"]`)!;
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
    const now = new Date();
    const { lng, lat } = map.getCenter().wrap();
    field('view').textContent = document.querySelector('#looks .readout b')?.textContent ?? '';
    field('pos').textContent =
      `${Math.abs(lat).toFixed(2)}°${lat < 0 ? 'S' : 'N'}  ${Math.abs(lng).toFixed(2)}°${lng < 0 ? 'W' : 'E'}  Z${map.getZoom().toFixed(1)}`;
    field('time').textContent = `${now.toISOString().slice(0, 19).replace('T', ' ')}Z`;

    const busy: string[] = [];
    const failed: string[] = [];
    for (const key of ['planes', 'wind'] as const) {
      const button = document.getElementById(key);
      if (!button) continue;
      const on = button.getAttribute('aria-pressed') === 'true';
      const s = state[key];
      if (on && (s === 'load' || s === 'wait')) busy.push(NAMES[key]);
      if (on && s === 'fail') failed.push(NAMES[key]);
      const stamp = at[key];
      const age = stamp ? Math.round((now.getTime() - stamp) / 1000) : 0;
      const value = key === 'planes' ? `${total.toLocaleString('en-US')} tracked` : `peak ${peak} m/s`;
      button.querySelector('small')!.textContent = !on
        ? 'Standby'
        : s === 'fail'
          ? 'No signal, retrying'
          : stamp
            ? `${value}, ${age < 60 ? `${age}s` : `${Math.floor(age / 60)}m`} ago`
            : 'Acquiring';
    }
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

  // The layers and look buttons are created right after this call: collect them then.
  queueMicrotask(() => {
    for (const key of ['planes', 'wind'] as const) {
      const button = document.getElementById(key);
      if (!button) continue;
      button.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICONS[key]}</svg>
        <span><b>${NAMES[key]}</b><em>${SOURCES[key]}</em><small></small></span><i></i>`;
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
