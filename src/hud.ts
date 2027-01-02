// The left-hand HUD: a live readout, the data layers panel, and the feed status
// line under the look buttons.
//
// The panel's markup and look are those of God's Eye View's Data Layers panel
// (Copyright (c) 2026 Bilawal Sidhu, MIT License,
// https://github.com/bilawalsidhu/gods-eye-view), rebuilt here without Vue: the same
// classes, the same rows (icon and name, count, ON/OFF toggle, source line), the same
// feed-state chips. The layers keep their own buttons; this moves each into its row.
import './hud.css';

type Key = 'planes' | 'planes-private' | 'planes-military' | 'wind' | 'temperature' | 'pressure' | 'radar' | 'humidity' | 'solar' | 'cape' | 'rain' | 'clouds' | 'bases' | 'fuds' | 'cameras' | 'antarctica' | 'antarctica-bases' | 'icebergs' | 'iss' | 'satellites' | 'imagery' | 'cyclones' | 'radio' | 'passes';
type State = 'wait' | 'load' | 'ok' | 'fail';

const KEYS = ['planes', 'planes-private', 'planes-military', 'wind', 'temperature', 'pressure', 'radar', 'humidity', 'solar', 'cape', 'rain', 'clouds', 'bases', 'fuds', 'cameras', 'antarctica', 'antarctica-bases', 'icebergs', 'iss', 'satellites', 'imagery', 'cyclones', 'radio', 'passes'] as const;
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
  antarctica: 'Antarctica cams',
  'antarctica-bases': 'Antarctica bases',
  icebergs: 'Icebergs',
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
  antarctica: 'USAP / AAD / BAS / Antarctica NZ',
  'antarctica-bases': 'COMNAP / Antarctic Treaty',
  icebergs: 'US National Ice Center',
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
const ICONS: Record<Key, string> = {
  planes: '✈️',
  'planes-private': '🛩️',
  'planes-military': '🪖',
  wind: '💨',
  temperature: '🌡️',
  pressure: '🧭',
  radar: '📡',
  humidity: '💧',
  solar: '☀️',
  cape: '⚡',
  rain: '🌧️',
  clouds: '☁️',
  bases: '🎖️',
  fuds: '⚠️',
  cameras: '📷',
  antarctica: '🐧',
  'antarctica-bases': '🧊',
  icebergs: '🏔️',
  iss: '🧑‍🚀',
  satellites: '🛰️',
  imagery: '🖼️',
  cyclones: '🌀',
  radio: '📻',
  passes: '🔭',
};

/** What each layer's count counts, where it is not sites. */
const UNITS: Partial<Record<Key, string>> = { cameras: 'cameras', antarctica: 'cameras', 'antarctica-bases': 'stations', icebergs: 'icebergs', cyclones: 'storms', radio: 'stations', imagery: 'days', satellites: 'satellites', passes: 'passes' };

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

export function addHud(): void {
  const state = blank<State>('wait');
  const at: Partial<Record<Key, number>> = {};
  /** How many sites the defense layers are drawing. */
  const counts: Partial<Record<Key, number>> = {};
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
      for (const row of PLANE_KEYS) {
        counts[row] = 0;
        for (const [feed] of KINDS[row]) {
          const n = data[feed]?.length ?? 0;
          counts[row]! += n;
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
    if (key !== 'temperature' && key !== 'pressure' && key !== 'radar' && key !== 'humidity' && key !== 'solar' && key !== 'cape' && key !== 'rain' && key !== 'clouds' && key !== 'bases' && key !== 'fuds' && key !== 'cameras' && key !== 'antarctica' && key !== 'antarctica-bases' && key !== 'icebergs' && key !== 'iss' && key !== 'satellites' && key !== 'imagery' && key !== 'cyclones' && key !== 'radio' && key !== 'passes') return;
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
            <span class="data-icon" aria-hidden="true">${ICONS[key]}</span>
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
