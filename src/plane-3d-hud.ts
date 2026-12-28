// The head-up display over the 3D view: a heading tape and bank arc at the top, a pitch ladder
// round the middle, speed and altitude tapes at the sides, a telemetry strip and the camera view
// switch at the foot. The middle is left open so the plane stays clear.
//
// plane-3d.ts hands it the numbers every frame; it only draws them.
import './plane-3d-hud.css';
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
  lng: number;
  lat: number;
  /** ICAO type code, such as B738. */
  typeCode: string;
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
const KT_PER_MS = 1.94384;
const TEXT_EVERY_MS = 80;
const TOAST_MS = 1800;
/** Descending below this height above the ground raises the warning, ft. */
const LOW_FT = 1000;
/** Pixels per degree on the pitch ladder. */
const PITCH_PX = 10;
/** Pixels per degree on the heading tape. */
const HDG_PX = 5;
/** Pixels between marks on the side tapes. */
const TAPE_PX = 26;
/** The vertical speed that fills the bar, ft/min. */
const VSI_FULL = 3000;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const int = (n: number) => Math.round(n).toLocaleString('en-US');
const NAMES: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const TAPE_SLOTS = range(-9, 9);
const HDG_SLOTS = range(-12, 12);

const ladder = () =>
  range(-6, 6)
    .map(n => {
      const deg = n * 5;
      const kind = deg === 0 ? 'zero' : deg < 0 ? 'down' : 'up';
      const label = deg === 0 ? '' : String(Math.abs(deg));
      return `<div class="fh-rung fh-${kind}" style="top:${-deg * PITCH_PX}px"><b>${label}</b><i></i><i></i><b>${label}</b></div>`;
    })
    .join('');

/** A point on the bank arc, `deg` from straight up. */
const arc = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  return `${(Math.sin(a) * r).toFixed(1)} ${(-Math.cos(a) * r).toFixed(1)}`;
};
const bankScale = () =>
  `<path d="M${arc(-45, 170)}A170 170 0 0 1 ${arc(45, 170)}"/>` +
  [-45, -30, -20, -10, 10, 20, 30, 45]
    .map(d => `<path d="M${arc(d, 170)}L${arc(d, Math.abs(d) % 30 === 0 ? 183 : 177)}"/>`)
    .join('') +
  '<path class="fh-fill" d="M0 -171l-6 -11h12z"/>';

const tape = (kind: 'spd' | 'alt', label: string, unit: string) => `
  <div class="fh-tape fh-${kind}">
    <span class="fh-name">${label}</span>
    <div class="fh-scale" data-k="${kind}Scale">${TAPE_SLOTS.map(() => '<span><b></b></span>').join('')}</div>
    <div class="fh-value"><strong data-k="${kind}">---</strong></div>
    <span class="fh-unit">${unit}</span>
  </div>`;

const cell = (label: string, key: string) => `<div class="fh-cell fh-c-${key}"><dt>${label}</dt><dd data-k="${key}">---</dd></div>`;

/** Line icons for the camera buttons, on a 24-unit grid. */
const VIEW_ICONS: Record<ViewId, string> = {
  cockpit: '<path d="M3 17l3-9h12l3 9zM12 8v9M7 20h10"/>',
  wing: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M7 16l10-5"/>',
  drone: '<circle cx="6" cy="7" r="3"/><circle cx="18" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M8 9l8 6M16 9l-8 6"/>',
  chase: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 7l4 10-4-2.5-4 2.5z"/>',
};

export function createPlane3DHud(hooks: { onView: (id: ViewId) => void }): Plane3DHud {
  const root = document.createElement('div');
  root.id = 'p3d';
  root.hidden = true;
  root.dataset.instruments = 'on';
  root.dataset.view = 'chase';
  root.innerHTML = `
    <div class="p3d-sun" data-k="sun"></div>
    <div class="hud" aria-hidden="true">
      <div class="fh-shade"></div>
      <div class="fh-heading">
        <div class="fh-hscale" data-k="hdgScale">${HDG_SLOTS.map(() => '<span><b></b></span>').join('')}</div>
        <div class="fh-hvalue"><strong data-k="hdg">---</strong><small>°</small></div>
      </div>
      <svg class="fh-bank" viewBox="-130 -188 260 72">${bankScale()}<path class="fh-fill" data-k="bank" d="M0 -168l-7 13h14z"/></svg>
      <div class="fh-att"><div class="fh-origin" data-k="roll"><div data-k="ladder">${ladder()}</div></div></div>
      <svg class="fh-bore" viewBox="-40 -12 80 24"><path d="M-36 0h18l9 9 9-9 9 9 9-9h18"/></svg>
      <svg class="fh-path" data-k="path" viewBox="-20 -20 40 40"><circle r="7"/><path d="M-18 0h11M7 0h11M0-7v-8"/></svg>
      ${tape('spd', 'Ground speed', 'kt')}
      ${tape('alt', 'Altitude', 'ft')}
      <div class="fh-vsi"><i data-k="vsi"></i></div>
      <dl class="fh-data">
        ${cell('Aircraft', 'type')}
        ${cell('Phase', 'phase')}
        ${cell('Vertical ft/min', 'vs')}
        ${cell('Above ground', 'agl')}
        ${cell('Position', 'pos')}
        ${cell('UTC', 'utc')}
      </dl>
      <p class="fh-warn" data-k="warn" hidden>Low altitude</p>
    </div>
    <nav class="p3d-views" aria-label="Camera view">
      ${VIEWS.map(v => `<button type="button" data-view="${v.id}" aria-pressed="false" title="${v.label} view (V)"><svg viewBox="0 0 24 24" aria-hidden="true">${VIEW_ICONS[v.id]}</svg><span>${v.label}</span></button>`).join('')}
      <button type="button" data-act="instruments" aria-pressed="true" title="Show or hide the display (H)"><i aria-hidden="true"></i><span>HUD</span></button>
    </nav>
    <p class="p3d-toast" data-k="toast" role="status"></p>`;
  document.body.append(root);

  const q: Record<string, HTMLElement | SVGElement> = {};
  root.querySelectorAll<HTMLElement>('[data-k]').forEach(n => {
    q[n.dataset.k!] = n;
  });
  const text = (el: Element, v: string) => {
    if (el.textContent !== v) el.textContent = v;
  };
  const put = (k: string, v: string) => text(q[k], v);
  const kids = (k: string) => [...q[k].children] as HTMLElement[];
  const scales = { spd: kids('spdScale'), alt: kids('altScale') };
  const headingMarks = kids('hdgScale');

  /** Slides a side tape so that `value` sits at its middle, higher values above. */
  const runTape = (key: 'spd' | 'alt', value: number, step: number) => {
    const units = Math.max(0, value) / step;
    const anchor = Math.floor(units);
    scales[key].forEach((el, i) => {
      const n = anchor + TAPE_SLOTS[i];
      el.hidden = n < 0;
      el.style.transform = `translateY(${((units - n) * TAPE_PX).toFixed(1)}px)`;
      el.classList.toggle('major', n % 5 === 0 || n % 5 === -0);
      text(el.firstElementChild!, n % 2 === 0 ? int(n * step) : '');
    });
  };
  const runHeading = (heading: number) => {
    const centre = Math.round(heading / 5) * 5;
    headingMarks.forEach((el, i) => {
      const at = centre + HDG_SLOTS[i] * 5;
      const deg = (at + 360) % 360;
      el.style.transform = `translateX(${((at - heading) * HDG_PX).toFixed(1)}px)`;
      el.classList.toggle('major', deg % 15 === 0);
      text(el.firstElementChild!, deg % 15 === 0 ? NAMES[deg] ?? String(deg).padStart(3, '0') : '');
    });
  };

  const sun = q.sun as HTMLElement;
  const toast = q.toast as HTMLElement;
  const viewButtons = [...root.querySelectorAll<HTMLButtonElement>('button[data-view]')];
  const panelButton = root.querySelector<HTMLButtonElement>('[data-act="instruments"]')!;

  let toastTimer = 0;
  let lastText = 0;
  let panelOn = true;

  const setPanel = (on: boolean) => {
    panelOn = on;
    lastText = 0;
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
      lastText = 0;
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
      root.dataset.view = id;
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
      const feet = d.altM * FT_PER_M;
      const fpm = d.vsMs * FPM_PER_MS;

      // The moving parts follow every frame.
      runTape('spd', d.speedKt ?? 0, 10);
      runTape('alt', feet, feet < 5000 ? 100 : feet < 20000 ? 200 : 500);
      runHeading(hdg);
      q.roll.style.transform = `rotate(${(-d.rollDeg).toFixed(2)}deg)`;
      q.ladder.style.transform = `translateY(${(d.pitchDeg * PITCH_PX).toFixed(1)}px)`;
      q.bank.setAttribute('transform', `rotate(${(-clamp(d.rollDeg, -45, 45)).toFixed(2)})`);
      // Where the plane is really going, against where its nose points.
      const speedMs = (d.speedKt ?? 0) / KT_PER_MS;
      const moving = !d.onGround && speedMs > 20;
      const climbDeg = moving ? (Math.atan2(d.vsMs, speedMs) * 180) / Math.PI : 0;
      q.path.style.visibility = moving ? 'visible' : 'hidden';
      q.path.style.transform = `translate(-50%, calc(-50% + ${(clamp(d.pitchDeg - climbDeg, -15, 15) * PITCH_PX).toFixed(1)}px))`;
      const share = clamp(fpm / VSI_FULL, -1, 1);
      q.vsi.style.transform = `scaleY(${share.toFixed(3)})`;

      const now = performance.now();
      if (now - lastText < TEXT_EVERY_MS) return;
      lastText = now;
      put('spd', d.speedKt === null ? '---' : int(d.speedKt));
      put('alt', d.onGround ? 'GND' : int(feet));
      put('hdg', String(Math.round(hdg) % 360).padStart(3, '0'));
      put('type', d.typeCode || 'Unknown');
      put('phase', d.onGround ? 'On ground' : fpm > 500 ? 'Climbing' : fpm < -500 ? 'Descending' : 'Level');
      const rounded = d.onGround ? 0 : Math.round(fpm / 50) * 50;
      put('vs', `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${int(Math.abs(rounded))}`);
      put('agl', d.onGround ? '0 ft' : d.aglM === null ? '---' : `${int(d.aglM * FT_PER_M)} ft`);
      put('pos', `${Math.abs(d.lat).toFixed(3)}°${d.lat >= 0 ? 'N' : 'S'} ${Math.abs(d.lng).toFixed(3)}°${d.lng >= 0 ? 'E' : 'W'}`);
      put('utc', new Date().toISOString().slice(11, 19));
      q.warn.toggleAttribute('hidden', !(d.aglM !== null && !d.onGround && d.aglM * FT_PER_M < LOW_FT && fpm < -300));
    },
  };
}
