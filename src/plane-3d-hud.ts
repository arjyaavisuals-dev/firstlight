// The head-up display over the 3D view: a compass along the top, speed and altitude rails at the
// sides, a pitch ladder and flight-path marker round the plane, camera view buttons and the glare
// of the sun.
//
// plane-3d.ts hands it the numbers every frame; it only draws them. Moving parts move by transform,
// with no blur, to stay cheap.
import './plane-3d-hud.css';
import './plane-3d-hud-sim.css';
import { sunScreenPos, VIEWS, type ViewId } from './plane-3d-view';

export type HudData = {
  headingDeg: number;
  /** Metres above sea level. */
  altM: number;
  speedKt: number | null;
  /** Climb rate, m/s. */
  vsMs: number;
  rollDeg: number;
  pitchDeg: number;
  /** Metres above the ground, or null when the ground's height is not known. */
  aglM: number | null;
  onGround: boolean;
  sunAzimuthDeg: number | null;
  sunElevationDeg: number | null;
  camBearingDeg: number;
  camPitchDeg: number;
  /** The colour of the air at the horizon. */
  haze: string;
};

export interface Plane3DHud {
  show(): void;
  hide(): void;
  update(d: HudData): void;
  setView(id: ViewId, announce?: boolean): void;
  toggleInstruments(): void;
}

const FT_PER_M = 3.28084;
const FPM_PER_MS = 196.85;
const KT_TO_MS = 1852 / 3600;
/** Ladder units per degree of pitch. */
const LADDER = 9;
/** Compass pixels per degree. */
const COMPASS = 4;
const TEXT_EVERY_MS = 70;
const TOAST_MS = 1800;
/** Descending below this height above the ground raises the warning, ft. */
const LOW_FT = 1000;
/** The tick pattern repeats every this many pixels. */
const TICK_PERIOD = 50;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const int = (n: number) => Math.round(n).toLocaleString('en-US');
const NAMES: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };

/** Slide a rail's ticks to where the value puts them, on whole screen pixels so the lines stay sharp. */
function runTicks(el: HTMLElement | SVGElement, px: number): void {
  const ratio = window.devicePixelRatio || 1;
  const within = ((px % TICK_PERIOD) + TICK_PERIOD) % TICK_PERIOD;
  const value = `${(Math.round(within * ratio) / ratio).toFixed(3)}px`;
  if (el.dataset.run === value) return;
  el.dataset.run = value;
  el.style.setProperty('--run', value);
}

function compass(): string {
  let out = '';
  // Runs past both ends of the circle so the strip never shows a gap.
  for (let d = -60; d <= 420; d += 10) {
    const v = (d + 360) % 360;
    const label = d % 30 === 0 ? (NAMES[v] ?? String(v / 10).padStart(2, '0')) : '';
    out += `<i style="left:${d * COMPASS}px" data-major="${d % 30 === 0}">${label}</i>`;
  }
  return out;
}

function ladder(): string {
  let out = '';
  for (let d = -30; d <= 30; d += 5) {
    const y = -d * LADDER;
    if (d === 0) {
      out += '<path d="M-260 0H-90M90 0H260"/>';
      continue;
    }
    const tip = d > 0 ? 7 : -7;
    const dash = d < 0 ? ' stroke-dasharray="9 6"' : '';
    out += `<path${dash} d="M-150 ${y}H-90M90 ${y}H150"/><path d="M-90 ${y}v${tip}M90 ${y}v${tip}"/>`;
    out += `<text x="-158" y="${y + 4}" text-anchor="end">${d}</text><text x="158" y="${y + 4}">${d}</text>`;
  }
  return out;
}

/** The numbered scale on a rail: what one step is worth, and how many pixels a unit takes. */
const SCALE = { spd: { step: 25, px: 2 }, alt: { step: 500, px: 0.1 } } as const;
const MARKS = [-3, -2, -1, 0, 1, 2, 3, 4];

/** The bank scale: an arc above the attitude, with marks at the usual angles. */
function bankScale(): string {
  const at = (deg: number, r: number) => {
    const a = (deg * Math.PI) / 180;
    return `${(Math.sin(a) * r).toFixed(1)} ${(-Math.cos(a) * r).toFixed(1)}`;
  };
  let out = `<path d="M${at(-45, 150)}A150 150 0 0 1 ${at(45, 150)}"/>`;
  for (const d of [-45, -30, -20, -10, 0, 10, 20, 30, 45]) out += `<path d="M${at(d, 150)}L${at(d, d % 30 === 0 ? 163 : 157)}"/>`;
  return out;
}

/** Climb or descent that fills the vertical speed gauge, fpm. */
const VSI_FULL = 3000;

const rail = (side: 'l' | 'r', name: string, key: string, sub: string) => `
  <div class="hud-rail hud-${side}">
    <div class="hud-ticks" data-k="${key}Ticks"></div>
    <div class="hud-marks" data-k="${key}Marks">${MARKS.map(() => '<i></i>').join('')}</div>
    <div class="hud-read"><span>${name}</span><b data-k="${key}">—</b><small data-k="${sub}"></small></div>
  </div>`;

/** Line icons for the camera buttons, on a 24-unit grid. */
const VIEW_ICONS: Record<ViewId, string> = {
  cockpit: '<path d="M3 17l3-9h12l3 9zM12 8v9M7 20h10"/>',
  wing: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M7 16l10-5"/>',
  drone: '<circle cx="6" cy="7" r="3"/><circle cx="18" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M8 9l8 6M16 9l-8 6"/>',
  chase: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 7l4 10-4-2.5-4 2.5z"/>',
};

export function createPlane3DHud(hooks: { onView: (id: ViewId) => void }): Plane3DHud {
  if (!document.getElementById('p3d-font')) {
    const font = document.createElement('link');
    font.id = 'p3d-font';
    font.rel = 'stylesheet';
    font.href = 'https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700;800&family=Share+Tech+Mono&family=Rajdhani:wght@500;600;700&display=swap';
    document.head.append(font);
  }
  const root = document.createElement('div');
  root.id = 'p3d';
  root.hidden = true;
  root.dataset.instruments = 'on';
  root.innerHTML = `
    <div class="p3d-vignette"></div>
    <div class="p3d-sun" data-k="sun"></div>
    <div class="hud" aria-hidden="true">
      <div class="hud-frame"><i></i><i></i><i></i><i></i></div>
      <div class="hud-data"><span data-k="utc"></span><span data-k="cam"></span><span data-k="sunel"></span></div>
      <div class="hud-compass"><div class="hud-strip" data-k="strip">${compass()}</div></div>
      <div class="hud-hdg" data-k="hdg">—</div>
      <svg class="hud-att" viewBox="-260 -180 520 360">
        <g data-k="roll"><g class="hud-ladder" data-k="ladder">${ladder()}</g></g>
        <g class="hud-fpm" data-k="fpm"><circle r="9"/><path d="M-9 0h-16M9 0h16M0-9v-10"/></g>
      </svg>
      <svg class="hud-bank" viewBox="-130 -175 260 60">${bankScale()}<path class="hud-bank-pointer" data-k="bank" d="M0 -148l-6 11h12z"/></svg>
      ${rail('l', 'GS · KT', 'spd', 'spd2')}
      ${rail('r', 'ALT · FT', 'alt', 'vs')}
      <div class="hud-vsi"><span>V/S</span><div><i data-k="vsi"></i></div></div>
      <dl class="hud-status">
        <div><dt>Pitch</dt><dd data-k="pitch">—</dd></div>
        <div><dt>Bank</dt><dd data-k="bankText">—</dd></div>
        <div><dt>Radar alt</dt><dd data-k="ralt">—</dd></div>
      </dl>
      <div class="hud-foot"><strong data-k="warn" hidden>Low altitude</strong></div>
    </div>
    <nav class="p3d-views" aria-label="Camera view">
      ${VIEWS.map(v => `<button type="button" data-view="${v.id}" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true">${VIEW_ICONS[v.id]}</svg><span>${v.label}</span></button>`).join('')}
      <button type="button" data-act="instruments" aria-pressed="true" title="Show or hide the display (H)"><i aria-hidden="true"></i><span>HUD</span></button>
    </nav>
    <p class="p3d-toast" data-k="toast" role="status"></p>`;
  document.body.append(root);

  const q: Record<string, HTMLElement | SVGElement> = {};
  root.querySelectorAll<HTMLElement>('[data-k]').forEach(n => {
    q[n.dataset.k!] = n;
  });
  const put = (k: string, v: string) => {
    if (q[k].textContent !== v) q[k].textContent = v;
  };
  const marks = { spd: [...q.spdMarks.children] as HTMLElement[], alt: [...q.altMarks.children] as HTMLElement[] };
  /** Moves a rail's numbers with the value: the same speed as its ticks. */
  const runMarks = (key: 'spd' | 'alt', value: number) => {
    const { step, px } = SCALE[key];
    const base = Math.floor(value / step) * step;
    marks[key].forEach((el, i) => {
      const n = base + MARKS[i] * step;
      const text = n < 0 ? '' : String(n);
      if (el.textContent !== text) el.textContent = text;
      el.style.transform = `translate3d(0, ${((value - n) * px).toFixed(1)}px, 0)`;
    });
  };
  const sun = q.sun as HTMLElement;
  const toast = q.toast as HTMLElement;
  const viewButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-view]')];
  const panelButton = root.querySelector<HTMLButtonElement>('[data-act="instruments"]')!;

  let toastTimer = 0;
  let lastText = 0;
  let panelOn = true;

  const setPanel = (on: boolean) => {
    panelOn = on;
    root.dataset.instruments = on ? 'on' : 'off';
    panelButton.setAttribute('aria-pressed', String(on));
  };

  root.addEventListener('click', e => {
    const button = (e.target as HTMLElement | null)?.closest('button');
    if (!button) return;
    const view = button.dataset.view as ViewId | undefined;
    if (view) hooks.onView(view);
    else if (button.dataset.act === 'instruments') setPanel(!panelOn);
  });

  const glare = (d: HudData) => {
    if (d.sunAzimuthDeg === null || d.sunElevationDeg === null) {
      sun.style.opacity = '0';
      return;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const p = sunScreenPos(d.sunAzimuthDeg, d.sunElevationDeg, d.camBearingDeg, d.camPitchDeg, w / h);
    if (!p) {
      sun.style.opacity = '0';
      return;
    }
    const edge = Math.max(Math.abs(p.x), Math.abs(p.y));
    const strength = clamp((d.sunElevationDeg + 1.5) / 9, 0, 1) * clamp(1 - (edge - 1.1) / 1.4, 0, 1) * clamp((p.z - 0.05) / 0.2, 0, 1);
    sun.style.transform = `translate3d(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px, 0) translate(-50%, -50%)`;
    sun.style.opacity = strength.toFixed(3);
    // Low sun is orange.
    sun.style.color = d.sunElevationDeg < 9 ? '#ffb067' : '#fff1d6';
  };

  return {
    show() {
      root.hidden = false;
    },
    hide() {
      root.hidden = true;
      sun.style.opacity = '0';
      toast.dataset.on = 'false';
      window.clearTimeout(toastTimer);
    },
    toggleInstruments() {
      setPanel(!panelOn);
    },
    setView(id, announce = true) {
      for (const b of viewButtons) b.setAttribute('aria-pressed', String(b.dataset.view === id));
      if (!announce) return;
      toast.textContent = `${VIEWS.find(v => v.id === id)?.label ?? id} view`;
      toast.dataset.on = 'true';
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toast.dataset.on = 'false';
      }, TOAST_MS);
    },
    update(d) {
      glare(d);
      if (!panelOn) return;
      const hdg = ((d.headingDeg % 360) + 360) % 360;
      q.strip.style.transform = `translateX(${(-hdg * COMPASS).toFixed(1)}px)`;
      q.roll.setAttribute('transform', `rotate(${(-d.rollDeg).toFixed(2)})`);
      q.ladder.setAttribute('transform', `translate(0 ${(clamp(d.pitchDeg, -30, 30) * LADDER).toFixed(1)})`);
      // Where the plane is really going: the climb angle against where the nose points.
      const speed = (d.speedKt ?? 0) * KT_TO_MS;
      const path = speed > 30 ? (Math.atan2(d.vsMs, speed) * 180) / Math.PI : d.pitchDeg;
      q.fpm.setAttribute('transform', `translate(0 ${(clamp(d.pitchDeg - path, -15, 15) * LADDER).toFixed(1)})`);
      // The rail ticks run with the value: 10 px for each 5 kt or 100 ft.
      runTicks(q.spdTicks, (d.speedKt ?? 0) * 2);
      runTicks(q.altTicks, d.altM * FT_PER_M * 0.1);
      runMarks('spd', d.speedKt ?? 0);
      runMarks('alt', d.altM * FT_PER_M);
      q.bank.setAttribute('transform', `rotate(${clamp(-d.rollDeg, -45, 45).toFixed(2)})`);
      const climb = clamp((d.vsMs * FPM_PER_MS) / VSI_FULL, -1, 1);
      q.vsi.style.transform = `scaleY(${(d.onGround ? 0 : -climb).toFixed(3)})`;

      const now = performance.now();
      if (now - lastText < TEXT_EVERY_MS) return;
      lastText = now;
      put('spd', d.speedKt === null ? '—' : int(d.speedKt));
      put('spd2', d.speedKt === null ? '' : `${int(d.speedKt * 1.852)} km/h`);
      put('alt', d.onGround ? 'GND' : int(d.altM * FT_PER_M));
      const vs = d.vsMs * FPM_PER_MS;
      put('vs', d.onGround ? '' : `${vs > 50 ? '▲' : vs < -50 ? '▼' : '='} ${int(Math.abs(vs))} fpm`);
      put('hdg', `${String(Math.round(hdg) % 360).padStart(3, '0')}°`);
      put('utc', `${new Date().toISOString().slice(11, 19)}Z`);
      put('cam', `CAM ${String(Math.round((d.camBearingDeg + 360) % 360) % 360).padStart(3, '0')}/${Math.round(d.camPitchDeg)}`);
      put('sunel', d.sunElevationDeg === null ? '' : `SUN ${Math.round(d.sunElevationDeg)}°`);
      put('pitch', `${d.pitchDeg >= 0 ? '+' : '−'}${Math.abs(d.pitchDeg).toFixed(1)}°`);
      put('bankText', Math.abs(d.rollDeg) < 0.5 ? '0°' : `${Math.round(Math.abs(d.rollDeg))}° ${d.rollDeg > 0 ? 'R' : 'L'}`);
      put('ralt', d.onGround ? 'GND' : d.aglM === null ? '—' : `${int(d.aglM * FT_PER_M)} FT`);
      q.warn.toggleAttribute('hidden', !(d.aglM !== null && !d.onGround && d.aglM * FT_PER_M < LOW_FT && vs < -300));
    },
  };
}
