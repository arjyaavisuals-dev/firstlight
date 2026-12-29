// The left-hand HUD: a live readout, the data layers panel, and the feed status
// line under the look buttons.
//
// The panel's markup and look are those of God's Eye View's Data Layers panel
// (Copyright (c) 2026 Bilawal Sidhu, MIT License,
// https://github.com/bilawalsidhu/gods-eye-view), rebuilt here without Vue: the same
// classes, the same rows (icon and name, count, ON/OFF toggle, source line), the same
// feed-state chips. The layers keep their own buttons; this moves each into its row.
import type { Map as MapLibreMap } from 'maplibre-gl';
import './hud.css';
import { createIntel } from './intel';

type Key = 'planes' | 'planes-private' | 'planes-military' | 'wind' | 'temperature' | 'pressure' | 'radar' | 'humidity' | 'solar' | 'cape' | 'rain' | 'clouds' | 'bases' | 'fuds' | 'cameras' | 'iss' | 'satellites' | 'imagery' | 'cyclones' | 'radio' | 'passes';
type State = 'wait' | 'load' | 'ok' | 'fail';

const KEYS = ['planes', 'planes-private', 'planes-military', 'wind', 'temperature', 'pressure', 'radar', 'humidity', 'solar', 'cape', 'rain', 'clouds', 'bases', 'fuds', 'cameras', 'iss', 'satellites', 'imagery', 'cyclones', 'radio', 'passes'] as const;
const NAMES: Record<Key, string> = {
  planes: 'Commercial planes',
  'planes-private': 'Private planes',
  'planes-military': 'Military planes',
  wind: 'Wind',
  temperature: 'Temperature',
  pressure: 'Pressure',
  radar: 'Radar (GFS)',
  humidity: 'Humidity',
  solar: 'Solar',
  cape: 'CAPE',
  rain: 'Rain',
  clouds: 'Clouds',
  bases: 'Military bases',
  fuds: 'Former defense sites',
  cameras: 'Traffic cameras',
  iss: 'ISS',
  satellites: 'Satellites',
  imagery: 'Recent imagery',
  cyclones: 'Cyclones',
  radio: 'World radio',
  passes: 'Sat passes',
};
const SOURCES: Record<Key, string> = {
  planes: 'adsb.fi / adsb.lol',
  'planes-private': 'adsb.fi / adsb.lol',
  'planes-military': 'adsb.fi / adsb.lol',
  wind: 'NOAA GFS 10 m',
  temperature: 'NOAA GFS 2 m',
  pressure: 'NOAA GFS sea level',
  radar: 'NOAA GFS reflectivity',
  humidity: 'NOAA GFS 2 m',
  solar: 'NOAA GFS surface sunlight',
  cape: 'NOAA GFS storm energy',
  rain: 'RainViewer radar',
  clouds: 'NOAA satellites',
  bases: 'MIRTA via USDOT BTS',
  fuds: 'USACE FUDS',
  cameras: 'NDOT / Caltrans / NYC DOT',
  iss: 'wheretheiss.at',
  satellites: 'CelesTrak',
  imagery: 'NASA HLS',
  cyclones: 'GDACS',
  radio: 'Radio Browser',
  passes: 'CelesTrak / SatNOGS',
};
/** The heading that opens each group of rows, above the first layer in it. */
const GROUPS: Partial<Record<Key, string>> = { planes: 'Air traffic', wind: 'Weather', bases: 'Defense sites', cameras: 'Cameras', iss: 'Space', cyclones: 'Hazards', radio: 'Explore' };
/** The three aircraft rows share one feed; each counts and labels its own kinds. */
const PLANE_KEYS = ['planes', 'planes-private', 'planes-military'] as const;
type PlaneKey = (typeof PLANE_KEYS)[number];
const isPlanes = (key: Key): key is PlaneKey => (PLANE_KEYS as readonly Key[]).includes(key);
const KINDS: Record<PlaneKey, readonly (readonly [string, string, string])[]> = {
  planes: [['commercial_flights', 'Airline', '#ffffff']],
  'planes-private': [['private_flights', 'Private', '#ffd700'], ['private_jets', 'Jet', '#ff9500']],
  'planes-military': [['military_flights', 'Military', '#f97316']],
};
const PLANE_ICON = '<path d="M12 2l1.5 2v5l8 5v2l-8-2.5V19l2.5 2v1L12 21l-4 1v-1l2.5-2v-5.500L2.500 16v-2l8-5V4z"/>';
const ICONS: Record<Key, string> = {
  planes: PLANE_ICON,
  'planes-private': PLANE_ICON,
  'planes-military': PLANE_ICON,
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h7" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  temperature:
    '<path d="M10 14.5V5a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 9v7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // Two isobars round a centre.
  pressure:
    '<path d="M3 12a9 7 0 1 0 18 0a9 7 0 1 0-18 0M8 12a4 3 0 1 0 8 0a4 3 0 1 0-8 0" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  // A sweep on a radar screen.
  radar:
    '<path d="M12 3a9 9 0 1 0 9 9M12 7.5a4.500 4.500 0 1 0 4.500 4.500M12 12l6.500-6.500" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // A water drop.
  humidity:
    '<path d="M12 3c3.500 4.500 6 7.600 6 11a6 6 0 0 1-12 0c0-3.400 2.500-6.500 6-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  // A sun.
  solar:
    '<path d="M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // A lightning bolt.
  cape:
    '<path d="M13 2L5 14h6l-1 8 9-13h-6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  clouds: '<path d="M7 18a4.500 4.500 0 0 1-.5-9 6 6 0 0 1 11.3 1.5A3.800 3.800 0 0 1 17 18z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  rain: '<path d="M7 15a4 4 0 0 1-.5-8 6 6 0 0 1 11.3 1.5A3.300 3.300 0 0 1 17 15zM8 18l-1 3M12.500 18l-1 3M17 18l-1 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // A shield with a star.
  bases:
    '<path d="M12 2.8l7 2.6v5.6c0 4.4-2.9 8.2-7 9.8-4.1-1.6-7-5.4-7-9.8V5.4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 8.2l1.2 2.5 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4z" fill="currentColor"/>',
  cameras:
    '<path d="M3 7h12v10H3zM15 10.5l6-3v9l-6-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="7" cy="11" r="1.4" fill="currentColor"/>',
  // A dashed property line around a warning mark.
  iss: '<path d="M10 9l2-2 2 2-2 2zM3 12l5-3 1 1-5 3zM20 12l-5-3-1 1 5 3zM8 16l1 1-4 2zM16 16l-1 1 4 2z"/><circle cx="12" cy="15" r="1.6"/>',
  // A satellite and its two panels.
  satellites:
    '<path d="M9.5 9.5l5 5M14.5 9.5l-5 5M3 7l4-4 4 4-4 4zM13 17l4-4 4 4-4 4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  // A framed picture of the ground.
  imagery:
    '<path d="M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="16" cy="9" r="1.6"/>',
  // A hurricane swirl.
  cyclones:
    '<path d="M12 12m-1.6 0a1.600 1.600 0 1 0 3.200 0a1.600 1.600 0 1 0-3.200 0M12 4.500c4 0 7 2.800 7 6M12 19.500c-4 0-7-2.800-7-6M5 13.500c0-4 3-7.500 7.500-7.500M19 10.500c0 4-3 7.500-7.500 7.500" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // A radio with an antenna.
  radio:
    '<path d="M4 9h16v10H4zM8 9l8-5.500" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><circle cx="9" cy="14" r="2.200" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M14.500 12.500h3M14.500 15.500h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // A satellite's arc over the horizon.
  passes:
    '<path d="M3 18c3-8 15-8 18 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2 2.500"/><path d="M11 6l1.500-1.500L14 6l-1.500 1.500zM7.500 8.500l3 1-1 1-3-1zM17.500 8.500l-3 1 1 1 3-1z"/>',
  fuds:
    '<path d="M4 7l8-4 8 4v10l-8 4-8-4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-dasharray="3 2.4"/><path d="M12 8.5v4.5M12 15.6v.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
};

/** What each layer's count counts, where it is not sites. */
const UNITS: Partial<Record<Key, string>> = { cameras: 'cameras', cyclones: 'storms', radio: 'stations', imagery: 'days', satellites: 'satellites', passes: 'passes' };

/** One value for every layer. */
const blank = <T>(value: T) => Object.fromEntries(KEYS.map(key => [key, value])) as Record<Key, T>;

/** A row's count, as God's Eye View shortens it: 12.3K from a thousand up. */
const formatCount = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

/** How long ago, in God's Eye View's words. */
function timeAgo(seconds: number): string {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

/** The parts of one row that change. */
type Row = { button: HTMLButtonElement; count: HTMLElement; meta: HTMLElement; controls: HTMLElement; info: HTMLElement };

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
    <div id="data-panel" class="panel-collapsible active">
      <div class="panel-glow"></div>
      <div class="data-panel-inner">
        <div class="panel-header">
          <span class="panel-title">DATA LAYERS</span>
          <span class="panel-divider"></span>
          <button type="button" class="panel-collapse-btn" aria-controls="data-toggles" aria-expanded="true" aria-label="Collapse DATA LAYERS" title="Collapse DATA LAYERS">−</button>
        </div>
        <div id="data-toggles" class="data-toggle-list"></div>
      </div>
    </div>`;
  const intel = createIntel(map);
  hud.prepend(intel.el);
  document.body.append(hud);
  const panel = hud.querySelector<HTMLElement>('#data-panel')!;
  const rows = hud.querySelector<HTMLElement>('#data-toggles')!;
  const fold = hud.querySelector<HTMLButtonElement>('.panel-collapse-btn')!;
  fold.addEventListener('click', () => {
    const open = panel.classList.contains('collapsed');
    panel.classList.toggle('collapsed', !open);
    fold.textContent = open ? '−' : '+';
    fold.setAttribute('aria-expanded', String(open));
    const words = `${open ? 'Collapse' : 'Expand'} DATA LAYERS`;
    fold.setAttribute('aria-label', words);
    fold.title = words;
  });

  const parts = new Map<Key, Row>();
  const feedLine = document.createElement('p');
  feedLine.className = 'hud-feed';

  function render(): void {
    const now = Date.now();
    const busy: string[] = [];
    const failed: string[] = [];
    const active = blank(false);
    for (const key of KEYS) {
      const part = parts.get(key);
      if (!part) continue;
      const { button, count, meta, controls, info } = part;
      const on = button.getAttribute('aria-pressed') === 'true';
      active[key] = on;
      const s = state[key];
      if (on && (s === 'load' || s === 'wait')) busy.push(NAMES[key]);
      if (on && s === 'fail') failed.push(NAMES[key]);
      const stamp = at[key];
      const age = stamp ? Math.max(0, Math.round((now - stamp) / 1000)) : 0;
      const ago = timeAgo(age);
      const live = on && !!stamp && s !== 'fail';

      button.dataset.state = !on ? 'off' : s === 'wait' ? 'load' : s;

      // The toggle: OFF, ENABLING while the layer starts, LOADING while a feed is coming in,
      // ON, or UNAVAILABLE when the feed is lost.
      const classes = ['data-toggle-btn'];
      let label = 'OFF';
      if (on) {
        classes.push('active');
        if (s === 'fail') {
          classes.push('feed-unavailable');
          label = 'UNAVAILABLE';
        } else if (s === 'wait') {
          classes.push('transitioning', 'enabling');
          label = 'ENABLING';
        } else if (s === 'load') {
          classes.push('feed-loading');
          label = 'LOADING';
        } else {
          classes.push('feed-nominal');
          label = 'ON';
        }
      }
      button.className = classes.join(' ');
      button.textContent = label;
      button.setAttribute('aria-label', `${NAMES[key]}: ${label}`);
      button.setAttribute('aria-busy', String(on && (s === 'wait' || s === 'load')));

      // The count: how many the layer is drawing, or a dash.
      const n = counts[key];
      count.textContent = n ? formatCount(n) : '—';
      count.classList.toggle('data-count-empty', !n);

      // The line under the name: where the data comes from, and how fresh it is.
      meta.textContent = !on
        ? `${SOURCES[key]} · ${stamp ? ago : 'never'}`
        : s === 'fail'
          ? `UNAVAILABLE · ${SOURCES[key]}`
          : !stamp
            ? `${SOURCES[key]} · loading...`
            : `${SOURCES[key]} · ${ago}`;

      // What the layer is showing, only while it has something to say.
      const text = !on
        ? ''
        : s === 'fail'
          ? 'Retrying'
          : !live
            ? ''
            : isPlanes(key)
              ? `${(counts[key] ?? 0).toLocaleString('en-US')} tracked, ${ago}`
              : key === 'wind'
                ? `Peak ${peak} m/s, ${ago}`
                : key === 'temperature'
                  ? 'Field current'
                  : key === 'pressure'
                    ? 'Isobars current'
                    : key === 'radar' || key === 'humidity' || key === 'solar' || key === 'cape'
                      ? 'Forecast current'
                      : key === 'rain'
                    ? 'Radar current'
                    : key === 'clouds'
                      ? 'Imagery current'
                      : key === 'iss'
                        ? 'Refreshed every 30 min'
                        : `${(counts[key] ?? 0).toLocaleString('en-US')} ${UNITS[key] ?? 'sites'}`;
      info.textContent = text;
      info.hidden = !text;
      // A quiet row stays quiet while its layer is off.
      controls.hidden = !on || (!isPlanes(key) && !text);
    }
    intel.update({
      planesOn: PLANE_KEYS.some(key => active[key]),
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
      for (const row of PLANE_KEYS) {
        counts[row] = 0;
        for (const [feed] of KINDS[row]) {
          const n = data[feed]?.length ?? 0;
          total += n;
          counts[row]! += n;
          if (feed === 'military_flights') military = n;
          const cell = hud.querySelector(`[data-k="${feed}"]`);
          if (cell) cell.textContent = n.toLocaleString('en-US');
        }
        state[row] = 'ok';
        at[row] = Date.now();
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
    const rows: readonly Key[] = key === 'planes' ? PLANE_KEYS : [key];
    const mark = (next: State) => rows.forEach(row => { state[row] = next; });
    if (!at[key]) mark('load');
    try {
      const res = await plainFetch(input, init);
      if (res.ok) void res.clone().json().then(d => read(key, d)).catch(() => {});
      else mark('fail');
      return res;
    } catch (e) {
      mark('fail');
      throw e;
    }
  };

  // Temperature, Rain, Clouds and the defense layers draw through the map, so they report their own state.
  window.addEventListener('layer-status', event => {
    const { key, state: next, count } = (event as CustomEvent<{ key: Key; state: State; count?: number }>).detail;
    if (key !== 'temperature' && key !== 'pressure' && key !== 'radar' && key !== 'humidity' && key !== 'solar' && key !== 'cape' && key !== 'rain' && key !== 'clouds' && key !== 'bases' && key !== 'fuds' && key !== 'cameras' && key !== 'iss' && key !== 'satellites' && key !== 'imagery' && key !== 'cyclones' && key !== 'radio' && key !== 'passes') return;
    state[key] = next;
    if (typeof count === 'number') counts[key] = count;
    if (next === 'load') delete at[key];
    if (next === 'ok') at[key] = Date.now();
    render();
  });

  // The layers and look buttons are created right after this call: collect them then.
  queueMicrotask(() => {
    for (const key of KEYS) {
      const button = document.getElementById(key) as HTMLButtonElement | null;
      if (!button) continue;
      const group = GROUPS[key];
      if (group) {
        const heading = document.createElement('h3');
        heading.className = 'data-layer-group-heading';
        heading.textContent = group;
        rows.append(heading);
      }

      const row = document.createElement('div');
      row.className = 'data-toggle-row';
      row.dataset.layerId = key;
      row.innerHTML = `
        <div class="data-toggle-top">
          <div class="data-toggle-left">
            <span class="data-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor">${ICONS[key]}</svg></span>
            <span class="data-name">${NAMES[key]}</span>
          </div>
          <div class="data-toggle-right"><span class="data-count data-count-empty">—</span></div>
        </div>
        <div class="data-toggle-meta"></div>
        <div class="data-toggle-controls" hidden>${
          isPlanes(key)
            ? KINDS[key].map(
                ([feed, label, color]) =>
                  `<span class="data-toggle-legend-item"><span class="data-toggle-legend-swatch" style="background:${color}"></span><span>${label} <span data-k="${feed}">--</span></span></span>`,
              ).join('')
            : ''
        }<div class="data-toggle-controls-info" hidden></div></div>`;
      // The layer's own button is the toggle: it keeps its id and its click handler.
      button.className = 'data-toggle-btn';
      button.textContent = 'OFF';
      row.querySelector('.data-toggle-right')!.append(button);
      rows.append(row);

      parts.set(key, {
        button,
        count: row.querySelector<HTMLElement>('.data-count')!,
        meta: row.querySelector<HTMLElement>('.data-toggle-meta')!,
        controls: row.querySelector<HTMLElement>('.data-toggle-controls')!,
        info: row.querySelector<HTMLElement>('.data-toggle-controls-info')!,
      });
      button.addEventListener('click', render);
    }
    document.getElementById('looks')?.append(feedLine);
    render();
    window.setInterval(render, 1000);
  });
}
