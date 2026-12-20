// The World radio player: a light, hardware-style recorder drawn to the supplied reference
// (a 590 x 280 design box that is scaled to fit the screen) and driven by the station's live stream.
//
// Waveform and ruler: one bar for every 0.83 s listened, moving left past a fixed red playhead.
// Level meters: read from the stream when the station's server allows it (CORS); otherwise they
// move with the playing state only, because a browser may not look inside a cross-origin stream.
import './radio-player.css';

export type Station = {
  id: string;
  name: string;
  url: string;
  country: string;
  tags: string;
  codec?: string;
  bitrate?: string | number;
  /** Where the station is: [longitude, latitude]. */
  at?: [number, number];
};

export type RadioPlayer = {
  /** Opens the player on these stations, ready on the first one. */
  show(stations: Station[]): void;
  /** Stops the sound and hides the player. */
  hide(): void;
};

type Mode = 'idle' | 'loading' | 'playing' | 'paused' | 'failed';

const W = 590;
const WAVE_H = 76;
const MID = 38;
/** x of the red playhead, in design pixels. */
const PLAYHEAD = 371;
/** Design pixels the ruler moves for each second listened: 72.2 px between its 15 s labels. */
const PX_PER_SEC = 72.2 / 15;
const BAR_PITCH = 4;
const BAR_SEC = BAR_PITCH / PX_PER_SEC;
const TICK_SEC = 3.75;
const FONT = "Inter, -apple-system, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif";

/** The dB marks under the meters, and where each sits along the 70 px bar (0 to 1). */
const SCALE: [number, number][] = [
  [-60, 0],
  [-40, 0.3],
  [-20, 0.57],
  [-12, 0.74],
  [-6, 0.86],
  [0, 1],
];

const ICONS = {
  search:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="m10.5 10.5 3.5 3.5"/></svg>',
  up: '<svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 6.5 3.5-3.5 3.5 3.5"/></svg>',
  down: '<svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 3.5 3.5 3.5 3.5-3.5"/></svg>',
  prev: '<svg viewBox="0 0 12 10" width="11" height="9" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 1.5 2 5l3.5 3.5M10 1.5 6.5 5 10 8.5"/></svg>',
  next: '<svg viewBox="0 0 12 10" width="11" height="9" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 1.5 5.5 5 2 8.5M6.5 1.5 10 5 6.5 8.5"/></svg>',
  play: '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 1.4v9.2L10.6 6z" fill="currentColor"/></svg>',
  pause:
    '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 1.5h2.2v9H3zM6.8 1.5H9v9H6.8z" fill="currentColor"/></svg>',
};

function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** The markup is one of the constants above, never text from a feed. */
function icon(markup: string): HTMLSpanElement {
  const node = h('span', 'rp-ic');
  node.innerHTML = markup;
  return node;
}

function button(className: string, label: string, content: string | Node, onClick: () => void): HTMLButtonElement {
  const node = h('button', className);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  if (typeof content === 'string') node.textContent = content;
  else node.append(content);
  node.addEventListener('click', onClick);
  return node;
}

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

function rulerLabel(seconds: number): string {
  const s = Math.round(seconds);
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(s % 60)}` : `${pad2(minutes)}:${pad2(s % 60)}`;
}

const toDb = (level: number): number => (level < 0.001 ? -Infinity : 20 * Math.log10(level));
const formatDb = (db: number): string => (Number.isFinite(db) ? `${Math.round(db)}dB` : '-∞dB');

function meterFraction(db: number): number {
  if (!Number.isFinite(db) || db <= -60) return 0;
  if (db >= 0) return 1;
  for (let i = 1; i < SCALE.length; i++) {
    const [d1, f1] = SCALE[i];
    if (db <= d1) {
      const [d0, f0] = SCALE[i - 1];
      return f0 + ((db - d0) / (d1 - d0)) * (f1 - f0);
    }
  }
  return 1;
}

function peak(analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buffer);
  let top = 0;
  for (const v of buffer) {
    const d = Math.abs(v - 128);
    if (d > top) top = d;
  }
  return top / 128;
}

export function createRadioPlayer(options: { onHome(station: Station): void; onClose(): void }): RadioPlayer {
  if (!document.getElementById('rp-font')) {
    const link = document.createElement('link');
    link.id = 'rp-font';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
    document.head.append(link);
  }

  /* ── The faces ───────────────────────────────────────────────────────────────────────────── */

  const root = h('section', 'rp');
  root.hidden = true;
  root.setAttribute('aria-label', 'World radio player');
  const shell = h('div', 'rp-shell');
  const stage = h('div', 'rp-stage');

  const canvas = h('canvas', 'rp-wave');
  canvas.setAttribute('aria-hidden', 'true');
  const g = canvas.getContext('2d');
  const rule = h('div', 'rp-rule');

  // The black display.
  const lcd = h('div', 'rp-lcd');
  const head = h('div', 'rp-head');
  const pill = h('span', 'rp-pill');
  pill.setAttribute('aria-live', 'polite');
  const pillText = h('b');
  pill.append(h('i'), pillText);
  const quality = h('span', 'rp-q');
  head.append(pill, quality);
  const count = h('span', 'rp-count');
  const spec = h('span', 'rp-spec');
  const hh = h('span', 'rp-n rp-hh');
  const mm = h('span', 'rp-n rp-mm');
  const ss = h('span', 'rp-n rp-ss');
  lcd.append(
    head,
    count,
    spec,
    hh,
    h('span', 'rp-u rp-uh', 'H'),
    mm,
    h('span', 'rp-u rp-um', 'M'),
    ss,
    h('span', 'rp-u rp-us', 'S'),
  );

  // The grey card: station and meters.
  const card = h('div', 'rp-card');
  const title = h('div', 'rp-title');
  const sub = h('div', 'rp-sub');
  const meterRow = (channel: string, top: number) => {
    const row = h('div', 'rp-row');
    row.style.top = `${top}px`;
    const meter = h('div', 'rp-meter');
    const fill = h('b');
    meter.append(fill);
    const readout = h('span', 'rp-db', '-∞dB');
    row.append(h('span', 'rp-ch', channel), meter, readout);
    return { row, fill, readout };
  };
  const left = meterRow('L', 50);
  const right = meterRow('R', 77);
  const scale = h('div', 'rp-scale');
  scale.setAttribute('aria-hidden', 'true');
  for (const [mark, at] of [
    ['-60', 8],
    ['-40', 27],
    ['-20', 46],
    ['-12', 58],
    ['-6', 68],
    ['0', 76],
  ] as const) {
    const label = h('span', mark === '-12' ? 'rp-mark rp-strong' : 'rp-mark', mark);
    label.style.left = `${at}px`;
    scale.append(label);
  }
  card.append(title, sub, left.row, right.row, scale);

  // The pad.
  const pad = h('div', 'rp-pad');
  const centre = button('rp-key rp-centre', 'Play', icon(ICONS.play), () => toggle());
  pad.append(
    centre,
    button('rp-key rp-arrow rp-up', 'Louder', icon(ICONS.up), () => nudgeVolume(0.1)),
    button('rp-key rp-arrow rp-down', 'Quieter', icon(ICONS.down), () => nudgeVolume(-0.1)),
    button('rp-key rp-arrow rp-prev', 'Previous station', icon(ICONS.prev), () => select(index - 1, true)),
    button('rp-key rp-arrow rp-next', 'Next station', icon(ICONS.next), () => select(index + 1, true)),
  );

  // Stop and mute.
  const square = h('i', 'rp-sq');
  const stopKey = button('rp-round rp-stop', 'Stop', square, () => stopEverything());
  const dot = h('i', 'rp-rec');
  const muteKey = button('rp-round rp-mute', 'Mute', dot, () => {
    muted = !muted;
    applyVolume();
    render();
  });
  muteKey.setAttribute('aria-pressed', 'false');
  const stopCap = h('span', 'rp-cap rp-cap-stop', 'STOP');
  const muteCap = h('span', 'rp-cap rp-cap-mute', 'MUTE');

  // The tray under the display.
  const bar = h('div', 'rp-bar');
  const searchKey = button('rp-search', 'Find a station', icon(ICONS.search), () => toggleDrawer(true));
  bar.append(
    searchKey,
    button('rp-txt rp-home', 'Home', 'HOME', () => {
      const s = list[index];
      if (s) options.onHome(s);
    }),
    button('rp-txt rp-back', 'Back', 'BACK', () => back()),
    button('rp-tab rp-divide', 'Station list', 'DIVIDE', () => toggleDrawer(false)),
    button('rp-tab rp-options', 'Close player', 'OPTIONS', () => {
      hide();
      options.onClose();
    }),
  );

  stage.append(canvas, rule, lcd, card, bar, pad, stopKey, stopCap, muteKey, muteCap);
  shell.append(stage);

  // The station list, above the player.
  const drawer = h('div', 'rp-drawer');
  drawer.hidden = true;
  const find = h('input', 'rp-find');
  find.type = 'search';
  find.placeholder = 'Find a station';
  find.setAttribute('aria-label', 'Find a station');
  find.autocomplete = 'off';
  const stations = h('ul', 'rp-stations');
  drawer.append(find, stations);

  root.append(drawer, shell);
  document.body.append(root);

  /* ── State ───────────────────────────────────────────────────────────────────────────────── */

  let mode: Mode = 'idle';
  let list: Station[] = [];
  let index = 0;
  const played: Station[] = [];
  let volume = 1;
  let muted = false;
  let volumeUntil = 0;

  /** Seconds listened to this station. */
  let T = 0;
  let acc = 0;
  let accPeak = 0;
  const bars: { t: number; a: number }[] = [];
  let levelL = 0;
  let levelR = 0;
  let shownSecond = -1;
  let readoutAt = 0;
  let raf = 0;
  let last = 0;
  const bufL = new Uint8Array(512);
  const bufR = new Uint8Array(512);

  /* ── Sound ───────────────────────────────────────────────────────────────────────────────── */

  // Two players for one stream. The first asks for CORS so the meters can listen; a server that
  // refuses fails it, and the second plays the same address without looking inside it.
  const corsEl = new Audio();
  corsEl.crossOrigin = 'anonymous';
  corsEl.preload = 'none';
  const plainEl = new Audio();
  plainEl.preload = 'none';
  let active: HTMLAudioElement = corsEl;
  let ctx: AudioContext | null = null;
  let analysers: [AnalyserNode, AnalyserNode] | null = null;
  let wired = false;

  function wire(): void {
    if (wired) return;
    wired = true;
    try {
      const Ctx =
        window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const context = new Ctx();
      const source = context.createMediaElementSource(corsEl);
      const split = context.createChannelSplitter(2);
      const a = context.createAnalyser();
      const b = context.createAnalyser();
      a.fftSize = 512;
      b.fftSize = 512;
      source.connect(context.destination);
      source.connect(split);
      split.connect(a, 0);
      split.connect(b, 1);
      ctx = context;
      analysers = [a, b];
    } catch {
      ctx = null;
      analysers = null;
    }
  }

  function release(el: HTMLAudioElement): void {
    el.pause();
    if (el.getAttribute('src') !== null) {
      el.removeAttribute('src');
      el.load();
    }
  }

  function applyVolume(): void {
    for (const el of [corsEl, plainEl]) {
      el.volume = volume;
      el.muted = muted;
    }
  }

  function rejected(error: unknown): void {
    // The browser wants a tap before it plays. Other failures arrive as an 'error' event.
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      mode = 'paused';
      render();
    }
  }

  function playCurrent(): void {
    const s = list[index];
    if (!s) return;
    release(corsEl);
    release(plainEl);
    wire();
    ctx?.resume().catch(() => {});
    mode = 'loading';
    active = corsEl;
    applyVolume();
    corsEl.src = s.url;
    corsEl.play().catch(rejected);
    render();
  }

  function stopAudio(): void {
    release(corsEl);
    release(plainEl);
    active = corsEl;
  }

  corsEl.addEventListener('error', () => {
    if (corsEl.getAttribute('src') === null || active !== corsEl) return;
    const s = list[index];
    if (!s) return;
    active = plainEl;
    release(corsEl);
    plainEl.src = s.url;
    applyVolume();
    plainEl.play().catch(rejected);
  });
  plainEl.addEventListener('error', () => {
    if (plainEl.getAttribute('src') === null || active !== plainEl) return;
    mode = 'failed';
    render();
  });
  for (const el of [corsEl, plainEl]) {
    el.addEventListener('playing', () => {
      if (el !== active || mode === 'paused') return;
      mode = 'playing';
      render();
    });
    el.addEventListener('waiting', () => {
      if (el !== active || mode !== 'playing') return;
      mode = 'loading';
      render();
    });
  }

  /* ── Actions ─────────────────────────────────────────────────────────────────────────────── */

  function resetTimeline(): void {
    T = 0;
    acc = 0;
    accPeak = 0;
    bars.length = 0;
    shownSecond = -1;
  }

  function select(next: number, autoplay: boolean): void {
    const n = list.length;
    if (!n) return;
    const to = ((next % n) + n) % n;
    const before = list[index];
    if (before && to !== index && (mode !== 'idle' || T > 0)) played.push(before);
    index = to;
    resetTimeline();
    if (autoplay) {
      playCurrent();
    } else {
      stopAudio();
      mode = 'idle';
      render();
    }
    renderDrawer();
  }

  function back(): void {
    const before = played.pop();
    if (!before) return;
    const i = list.findIndex(s => s.id === before.id);
    if (i < 0) return;
    index = i;
    resetTimeline();
    playCurrent();
    renderDrawer();
  }

  function toggle(): void {
    if (mode === 'playing' || mode === 'loading') {
      active.pause();
      mode = 'paused';
      render();
    } else {
      playCurrent();
    }
  }

  function stopEverything(): void {
    stopAudio();
    mode = 'idle';
    resetTimeline();
    render();
  }

  function nudgeVolume(delta: number): void {
    volume = Math.min(1, Math.max(0, Math.round((volume + delta) * 10) / 10));
    volumeUntil = performance.now() + 1400;
    applyVolume();
  }

  /* ── Station list ────────────────────────────────────────────────────────────────────────── */

  function toggleDrawer(focusFind: boolean): void {
    drawer.hidden = !drawer.hidden;
    if (!drawer.hidden) {
      renderDrawer();
      if (focusFind) find.focus();
    }
  }

  function renderDrawer(): void {
    const q = find.value.trim().toLowerCase();
    const rows = list
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => !q || `${s.name} ${s.country} ${s.tags}`.toLowerCase().includes(q));
    if (!rows.length) {
      stations.replaceChildren(h('li', 'rp-none', 'No station matches.'));
      return;
    }
    stations.replaceChildren(
      ...rows.map(({ s, i }) => {
        const item = h('li');
        const pick = h('button');
        pick.type = 'button';
        pick.append(s.name);
        const meta = [s.country, s.tags].filter(Boolean).join(' · ');
        if (meta) pick.append(h('span', '', meta));
        if (i === index) pick.setAttribute('aria-current', 'true');
        pick.addEventListener('click', () => {
          drawer.hidden = true;
          select(i, true);
        });
        item.append(pick);
        return item;
      }),
    );
  }

  find.addEventListener('input', renderDrawer);
  find.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    drawer.hidden = true;
    searchKey.focus();
  });

  /* ── What the display says ───────────────────────────────────────────────────────────────── */

  const PILL: Record<Mode, string> = { idle: 'READY', loading: 'WAIT', playing: 'LIVE', paused: 'PAUSE', failed: 'ERROR' };

  function specText(now: number): string {
    if (now < volumeUntil) return `Volume ${Math.round(volume * 100)}%`;
    const s = list[index];
    if (!s) return '';
    const rate = Number(s.bitrate) || 0;
    const parts = [rate ? `${rate} kbps` : '', (s.codec ?? '').toUpperCase()].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Live stream';
  }

  function render(): void {
    const s = list[index];
    const running = mode === 'playing' || mode === 'loading';
    setText(pillText, PILL[mode]);
    const rate = Number(s?.bitrate) || 0;
    setText(quality, rate >= 128 ? 'HD' : rate > 0 ? 'SD' : '');
    setText(count, list.length ? `${index + 1}/${list.length}` : '');
    setText(title, s ? s.name : '');
    const place = s ? [s.country, (s.tags || '').split(',')[0]?.trim()].filter(Boolean).join(' · ') : '';
    setText(sub, mode === 'failed' ? 'Cannot play this station' : place || 'Internet radio');
    centre.replaceChildren(icon(running ? ICONS.pause : ICONS.play));
    centre.setAttribute('aria-label', running ? 'Pause' : 'Play');
    muteKey.setAttribute('aria-pressed', String(muted));
  }

  /* ── Drawing ─────────────────────────────────────────────────────────────────────────────── */

  function draw(): void {
    if (!g) return;
    g.clearRect(0, 0, W, WAVE_H);

    g.fillStyle = '#e2e2e2';
    g.fillRect(0, 39, W, 1);

    g.fillStyle = '#3b3b3d';
    for (const b of bars) {
      const x = PLAYHEAD - (T - b.t) * PX_PER_SEC;
      if (x < 4) continue;
      const barHeight = 4 + Math.min(1, b.a * 2.2) * 28;
      g.fillRect(x - 1, MID - barHeight / 2, 2, barHeight);
    }

    // The ruler: a label every 15 s, a tick every 3.75 s, moving with the time listened.
    g.font = `500 10px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const first = Math.ceil((T - (PLAYHEAD + 30) / PX_PER_SEC) / TICK_SEC);
    const lastTick = Math.floor((T + (W - PLAYHEAD + 30) / PX_PER_SEC) / TICK_SEC);
    for (let i = Math.max(0, first); i <= lastTick; i++) {
      const t = i * TICK_SEC;
      const x = PLAYHEAD - (T - t) * PX_PER_SEC;
      if (i % 4 === 0) {
        g.fillStyle = '#1c1c1e';
        g.fillText(rulerLabel(t), x, 67.5);
      } else {
        g.fillStyle = '#bcbcbc';
        g.fillRect(x - 0.5, 64.5, 1, 6);
      }
    }

    g.fillStyle = '#d9363e';
    g.fillRect(PLAYHEAD - 0.75, 17, 1.5, WAVE_H - 17);
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    const playing = mode === 'playing';
    if (playing) T += dt;

    let tl = 0;
    let tr = 0;
    if (playing) {
      const an = analysers;
      if (an && active === corsEl) {
        tl = peak(an[0], bufL);
        tr = peak(an[1], bufR);
      } else {
        const base = 0.2 + 0.1 * Math.sin(now / 610) + 0.06 * Math.sin(now / 230 + 1);
        tl = Math.max(0, base + (Math.random() - 0.5) * 0.2);
        tr = Math.max(0, base * 0.95 + (Math.random() - 0.5) * 0.2);
      }
    }
    levelL = Math.max(tl, levelL * 0.9);
    levelR = Math.max(tr, levelR * 0.9);

    if (playing) {
      accPeak = Math.max(accPeak, (levelL + levelR) / 2);
      acc += dt;
      if (acc >= BAR_SEC) {
        acc -= BAR_SEC;
        bars.push({ t: T, a: accPeak });
        accPeak = 0;
      }
    }
    while (bars.length && PLAYHEAD - (T - bars[0].t) * PX_PER_SEC < -4) bars.shift();

    draw();

    const second = Math.floor(T);
    if (second !== shownSecond) {
      shownSecond = second;
      setText(hh, pad2(Math.floor(second / 3600) % 100));
      setText(mm, pad2(Math.floor((second % 3600) / 60)));
      setText(ss, pad2(second % 60));
    }
    setText(spec, specText(now));
    left.fill.style.width = `${(meterFraction(toDb(levelL)) * 100).toFixed(1)}%`;
    right.fill.style.width = `${(meterFraction(toDb(levelR)) * 100).toFixed(1)}%`;
    if (now - readoutAt > 120) {
      readoutAt = now;
      setText(left.readout, formatDb(toDb(levelL)));
      setText(right.readout, formatDb(toDb(levelR)));
    }
  }

  /** Scales the 590 x 280 design to the screen and keeps the waveform sharp. */
  function layout(): void {
    const bottom = window.innerHeight >= 600 ? 150 : 24;
    const k = Math.max(0.35, Math.min(1, (window.innerWidth - 16) / W, (window.innerHeight - bottom - 16) / 280));
    root.style.setProperty('--rp-k', String(k));
    root.style.setProperty('--rp-bottom', `${bottom}px`);
    const room = (window.innerHeight - bottom - 280 * k - 12) / k - 68;
    root.style.setProperty('--rp-list', `${Math.max(60, Math.min(170, room))}px`);
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(W * dpr * k);
    const ph = Math.round(WAVE_H * dpr * k);
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    g?.setTransform(pw / W, 0, 0, ph / WAVE_H, 0, 0);
  }
  window.addEventListener('resize', () => {
    if (!root.hidden) layout();
  });

  /* ── Opening and closing ────────────────────────────────────────────────────────────────── */

  function show(next: Station[]): void {
    stopAudio();
    list = next;
    index = 0;
    played.length = 0;
    mode = 'idle';
    resetTimeline();
    find.value = '';
    drawer.hidden = true;
    root.hidden = false;
    layout();
    render();
    renderDrawer();
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }

  function hide(): void {
    stopAudio();
    mode = 'idle';
    resetTimeline();
    root.hidden = true;
    drawer.hidden = true;
    cancelAnimationFrame(raf);
    raf = 0;
  }

  return { show, hide };
}
