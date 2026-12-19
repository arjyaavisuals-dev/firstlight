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
/** The heading of each framed group of rows, above the first layer in it. The aircraft card leads the list, so it has none. */
const GROUPS: Partial<Record<Key, string>> = { wind: 'Weather', bases: 'Defense sites', cameras: 'Cameras', iss: 'Space' };
const KINDS = [
  ['commercial_flights', 'Airline', '#ffffff'],
  ['private_flights', 'Private', '#ffd700'],
  ['private_jets', 'Jet', '#ff9500'],
  ['military_flights', 'Military', '#f97316'],
] as const;

/** An outline icon: a path drawn with a round 1.7 stroke. */
const line = (d: string) =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;
const svg = (inner: string) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${inner}</svg>`;

/** An airliner seen from above, nose up. */
const PLANE =
  '<path d="M12 1.5c.9 0 1.5.9 1.5 2V8l8.5 5.2v2.2L13.5 13v4.4l2.3 1.7v1.6L12 19.5l-3.8 1.2v-1.6l2.3-1.7V13L2 15.4v-2.2L10.5 8V3.5c0-1.1.6-2 1.5-2z"/>';
const LAYERS =
  '<path d="M12 2.5 2.5 7.2 12 12l9.5-4.8z"/>' + line('m2.5 12 9.5 4.8 9.5-4.8M2.5 16.8 12 21.5l9.5-4.7');
const CLOUD = line('M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z');

const ICONS: Record<Key, string> = {
  planes: PLANE,
  wind: line('M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2M9.6 4.6A2 2 0 1 1 11 8H2M12.6 19.4A2 2 0 1 0 14 16H2'),
  temperature: line('M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z'),
  clouds: CLOUD,
  rain: line('M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24M16 14v6M8 14v6M12 16v6'),
  // A shield with a star.
  bases:
    '<path d="M12 2.8l7 2.6v5.6c0 4.4-2.9 8.2-7 9.8-4.1-1.6-7-5.4-7-9.8V5.4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 8.2l1.2 2.5 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4z" fill="currentColor"/>',
  cameras:
    '<path d="M3 7h12v10H3zM15 10.5l6-3v9l-6-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="7" cy="11" r="1.4" fill="currentColor"/>',
  // The station: panels either side of a hub.
  iss: '<path d="M10 9l2-2 2 2-2 2zM3 12l5-3 1 1-5 3zM20 12l-5-3-1 1 5 3zM8 16l1 1-4 2zM16 16l-1 1 4 2z"/><circle cx="12" cy="15" r="1.6"/>',
  // A dashed property line around a warning mark.
  fuds:
    '<path d="M4 7l8-4 8 4v10l-8 4-8-4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-dasharray="3 2.4"/><path d="M12 8.5v4.5M12 15.6v.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
};

/** The icon above each count in the aircraft key. */
const KIND_ICONS: Record<(typeof KINDS)[number][0], string> = {
  commercial_flights: PLANE,
  private_flights:
    line(
      'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
    ) + line('m9 12 2 2 4-4'),
  private_jets: PLANE,
  military_flights: '<path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.7L12 17.5l-5.9 3.3 1.3-6.7L2.5 9.5l6.6-.8z"/>',
};

const FX = '<span class="fx" aria-hidden="true"></span>';

/** One value for every layer. */
const blank = <T>(value: T) => Object.fromEntries(KEYS.map(key => [key, value])) as Record<Key, T>;

/** Writes only what changed, so a quiet second costs the page nothing. */
const put = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};
const tag = (el: HTMLElement, name: 'state' | 's', value: string) => {
  if (el.dataset[name] !== value) el.dataset[name] = value;
};

type Cells = { button: HTMLElement; meta: HTMLElement; src: HTMLElement | null; st: HTMLElement | null; small: HTMLElement };

export function addHud(map: MapLibreMap): void {
  const state = blank<State>('wait');
  const at: Partial<Record<Key, number>> = {};
  /** How many sites the defense layers are drawing. */
  const counts: Partial<Record<Key, number>> = {};
  /** How many aircraft each feed carries. */
  const kinds: Record<string, number> = {};
  const cells: Partial<Record<Key, Cells>> = {};
  let total = 0;
  let military = 0;
  let peak = 0;

  const hud = document.createElement('aside');
  hud.id = 'hud';
  hud.innerHTML = `
    <section class="hud-panel" aria-label="Data layers">
      <span class="fx fx-panel" aria-hidden="true"><i></i><b></b></span>
      <header class="hud-top">
        <div class="hud-tabs" role="tablist">
          <button type="button" role="tab" id="tab-layers" data-tab="layers" aria-selected="true" aria-controls="hud-rows">${FX}${svg(LAYERS)}<span class="t">Data Layers</span></button>
          <button type="button" role="tab" id="tab-air" data-tab="air" aria-selected="false" aria-controls="hud-air">${FX}${svg(PLANE)}<span class="t">Air Traffic</span></button>
        </div>
        <button type="button" class="hud-fold" aria-expanded="true" aria-label="Collapse panel">${FX}<span class="t">−</span></button>
      </header>
      <div class="hud-body">
        <div class="hud-rows hud-scroll" id="hud-rows" role="tabpanel" aria-labelledby="tab-layers"></div>
        <div class="hud-air hud-scroll" id="hud-air" role="tabpanel" aria-labelledby="tab-air" hidden>
          <div class="air-head">${FX}<b data-air="total">--</b><span>aircraft tracked</span></div>
          <ul class="air-list">${KINDS.map(
            ([feed, label, color]) =>
              `<li style="--c:${color}">${FX}<em>${label}</em><b data-air="${feed}">--</b><span class="bar"><span data-bar="${feed}"></span></span></li>`,
          ).join('')}</ul>
        </div>
      </div>
    </section>`;
  const intel = createIntel(map);
  hud.prepend(intel.el);
  document.body.append(hud);

  const body = hud.querySelector<HTMLElement>('.hud-body')!;
  const rows = hud.querySelector<HTMLElement>('.hud-rows')!;
  const air = hud.querySelector<HTMLElement>('.hud-air')!;
  const fold = hud.querySelector<HTMLButtonElement>('.hud-fold')!;
  const tabs = [...hud.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

  function select(name: string): void {
    rows.hidden = name !== 'layers';
    air.hidden = name !== 'air';
    for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  }
  function expand(open: boolean): void {
    body.hidden = !open;
    fold.querySelector('.t')!.textContent = open ? '−' : '+';
    fold.setAttribute('aria-expanded', String(open));
    fold.setAttribute('aria-label', open ? 'Collapse panel' : 'Expand panel');
  }
  for (const t of tabs) {
    t.addEventListener('click', () => {
      if (body.hidden) expand(true);
      select(t.dataset.tab!);
    });
  }
  fold.addEventListener('click', () => expand(body.hidden));

  const feedLine = document.createElement('p');
  feedLine.className = 'hud-feed';

  function render(): void {
    const now = Date.now();
    const busy: string[] = [];
    const failed: string[] = [];
    const active = blank(false);
    for (const key of KEYS) {
      const cell = cells[key];
      if (!cell) continue;
      const { button, meta, src, st, small } = cell;
      const on = button.getAttribute('aria-pressed') === 'true';
      active[key] = on;
      const s = state[key];
      if (on && (s === 'load' || s === 'wait')) busy.push(NAMES[key]);
      if (on && s === 'fail') busy.length || failed.push(NAMES[key]);
      const stamp = at[key];
      const age = stamp ? Math.round((now - stamp) / 1000) : 0;
      const ago = age < 60 ? `${age}s` : age < 3600 ? `${Math.floor(age / 60)}m` : `${Math.floor(age / 3600)}h`;
      const live = on && !!stamp && s !== 'fail';

      // The pill reads this: off, loading (Enabling), failed (Lost) or on.
      tag(button, 'state', !on ? 'off' : s === 'wait' ? 'load' : s);

      // Line two: where the data comes from, and how fresh it is.
      const word = !on
        ? stamp ? `${ago} ago` : 'never'
        : s === 'fail' ? 'no signal' : stamp ? 'live' : 'acquiring';
      if (src && st) {
        put(src, SOURCES[key]);
        put(st, word);
      } else {
        put(meta, `${SOURCES[key]} · ${word}`);
      }
      tag(meta, 's', !on ? 'off' : s === 'fail' ? 'fail' : stamp ? 'live' : 'wait');

      // Line three: what the layer is showing, only while it has something to say.
      put(
        small,
        !on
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
                          : `${(counts[key] ?? 0).toLocaleString('en-US')} ${key === 'cameras' ? 'cameras' : 'sites'}`,
      );
    }
    intel.update({
      planesOn: active.planes,
      windOn: active.wind,
      total: at.planes ? total : null,
      military,
      peak: at.wind ? peak : null,
    });
    put(
      feedLine,
      busy.length
        ? `Loading live data: ${busy.join(', ')}`
        : failed.length
          ? `Feed lost: ${failed.join(', ')}`
          : 'Live data current',
    );
    tag(feedLine, 'state', busy.length ? 'load' : failed.length ? 'fail' : 'ok');
  }

  /** Fills the aircraft key and the Air Traffic tab. */
  function paintKinds(): void {
    const n = total.toLocaleString('en-US');
    for (const el of hud.querySelectorAll<HTMLElement>('[data-air="total"]')) put(el, n);
    for (const [feed] of KINDS) {
      const count = kinds[feed] ?? 0;
      const text = count.toLocaleString('en-US');
      for (const el of hud.querySelectorAll<HTMLElement>(`[data-k="${feed}"], [data-air="${feed}"]`)) put(el, text);
      hud.querySelector<HTMLElement>(`[data-bar="${feed}"]`)?.style.setProperty('--w', String(total ? count / total : 0));
    }
  }

  /** Reads what a feed answered, without changing what the layer receives. */
  function read(key: Key, data: any): void {
    if (key === 'planes') {
      if (!data.total) return;
      total = 0;
      for (const [feed] of KINDS) {
        const n = data[feed]?.length ?? 0;
        total += n;
        kinds[feed] = n;
        if (feed === 'military_flights') military = n;
      }
      paintKinds();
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
    let group: HTMLElement | null = null;
    for (const key of KEYS) {
      const button = document.getElementById(key);
      if (!button) continue;
      const title = GROUPS[key];
      if (title) {
        group = document.createElement('section');
        group.className = 'grp';
        group.setAttribute('aria-label', title);
        group.innerHTML = `${FX}<header>${svg(key === 'wind' ? CLOUD : ICONS[key])}<h3>${title}</h3></header>`;
        rows.append(group);
      }
      const text = `<span class="tx"><b>${NAMES[key]}</b><em>${
        key === 'planes' ? '<span class="src"></span><span class="st"></span>' : ''
      }</em><small></small></span><i></i>`;
      button.innerHTML =
        key === 'planes' ? `${FX}<span class="big">${svg(ICONS[key])}</span>${text}` : `${FX}${svg(ICONS[key])}${text}`;
      cells[key] = {
        button,
        meta: button.querySelector<HTMLElement>('em')!,
        src: button.querySelector<HTMLElement>('.src'),
        st: button.querySelector<HTMLElement>('.st'),
        small: button.querySelector<HTMLElement>('small')!,
      };
      button.addEventListener('click', render);
      (group ?? rows).append(button);
      if (key === 'planes') {
        const legend = document.createElement('dl');
        legend.innerHTML = KINDS.map(
          ([feed, label]) =>
            `<div class="k-${feed}">${FX}${svg(KIND_ICONS[feed])}<dt>${label}</dt><dd data-k="${feed}">--</dd></div>`,
        ).join('');
        rows.append(legend);
      }
    }
    document.getElementById('looks')?.append(feedLine);
    render();
    window.setInterval(render, 1000);
  });
}
