// The head-up display over the 3D view: a cockpit visor with curved speed and altitude dials, a
// roll arc, pitch rails, a horizon guide, large readouts over an arched compass, camera view buttons
// and the glare of the sun. The layout and styling are ported from God's Eye View by Bilawal Sidhu
// (src/ui/views/CockpitView.vue and src/ui/styles/cockpit.css, MIT License, Copyright (c) 2026).
//
// plane-3d.ts hands it the numbers every frame; it only draws them.
import './plane-3d-hud.css';
import './plane-3d-hud-cockpit.css';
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
const TEXT_EVERY_MS = 70;
const TOAST_MS = 1800;
/** Descending below this height above the ground raises the warning, ft. */
const LOW_FT = 1000;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const int = (n: number) => Math.round(n).toLocaleString('en-US');
const NAMES: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
const SLOTS = [-4, -3, -2, -1, 0, 1, 2, 3, 4];

/** How far in from the dial's edge a mark sits, so that the marks follow the circle. */
const curve = (slot: number) => 1 - Math.sqrt(1 - Math.min(0.92, Math.abs(slot) * 0.16) ** 2);

const rim = (kind: 'speed' | 'alt', label: string) => `
  <div class="ck-rim ck-rim-${kind}">
    <span class="ck-rim-label">${label}</span>
    <div class="ck-rim-rail"></div>
    <div class="ck-rim-scale" data-k="${kind}Scale">${SLOTS.map(() => '<span><b></b><i></i></span>').join('')}</div>
    <div class="ck-rim-pointer"><em></em><strong data-k="${kind}Rim">—</strong></div>
  </div>`;

const readout = (label: string, key: string, unit: string) =>
  `<div class="ck-readout"><span>${label}</span><strong data-k="${key}">---</strong><small>${unit}</small></div>`;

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
    <div class="hud ck" aria-hidden="true">
      <div class="ck-visor">
        <div class="ck-roll">${[-3, -2, -1, 0, 1, 2, 3].map(n => `<span style="--slot:${n};--depth:${Math.abs(n)}">${n > 0 ? '+' : ''}${n * 10}</span>`).join('')}<i data-k="bank"></i></div>
        <div class="ck-pitch ck-pitch-l" data-k="pitchL">${['+20', '+10', '00', '−10', '−20'].map(v => `<span${v === '00' ? ' class="active"' : ''}>${v}</span>`).join('')}</div>
        <div class="ck-pitch ck-pitch-r" data-k="pitchR">${['+20', '+10', '00', '−10', '−20'].map(v => `<span${v === '00' ? ' class="active"' : ''}>${v}</span>`).join('')}</div>
        <div class="ck-horizon" data-k="horizon"><span></span><small>LEVEL</small><span></span></div>
        <div class="ck-status ck-status-l">OPTICAL PLANE · 01</div>
        <div class="ck-status ck-status-r">VISOR LOCK · ACTIVE</div>
      </div>
      ${rim('speed', 'GROUND SPEED · KTS')}
      ${rim('alt', 'ALTITUDE · FT')}
      <div class="ck-title"><span data-k="kicker">CHASE VIEW</span><strong data-k="type">—</strong><small data-k="meta"></small></div>
      <svg class="ck-reticle" viewBox="0 0 48 48"><circle cx="24" cy="24" r="11"/><circle cx="24" cy="24" r="2.5"/><path d="M24 4v11M24 33v11M4 24h11M33 24h11"/></svg>
      <div class="ck-compass">
        <div class="ck-row">
          ${readout('GROUND SPEED', 'spd', 'KTS')}
          <div class="ck-heading"><b data-k="hdg">---</b><small>°</small></div>
          ${readout('ALTITUDE', 'alt', 'FT')}
        </div>
        <div class="ck-caret"></div>
        <div class="ck-tape" data-k="tape">${SLOTS.map(() => '<span></span>').join('')}</div>
      </div>
      <div class="ck-position"><span data-k="utc"></span><span data-k="pos"></span><span data-k="sunel"></span></div>
      <div class="ck-help">V VIEW <span>·</span> H HUD <span>·</span> DRAG TO LOOK</div>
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
  const kids = (k: string) => [...q[k].children] as HTMLElement[];
  const scales = { speed: kids('speedScale'), alt: kids('altScale') };
  const tape = kids('tape');
  const text = (el: HTMLElement, v: string) => {
    if (el.textContent !== v) el.textContent = v;
  };
  /** Moves a dial's marks round its edge, higher values above the pointer. */
  const runRim = (key: 'speed' | 'alt', value: number, step: number, digits: number) => {
    const units = Math.max(0, value) / step;
    const anchor = Math.floor(units);
    scales[key].forEach((el, i) => {
      const n = anchor + SLOTS[i];
      const slot = n - units;
      el.hidden = n < 0;
      el.style.setProperty('--slot', slot.toFixed(3));
      el.style.setProperty('--curve', curve(slot).toFixed(4));
      el.classList.toggle('major', n % 2 === 0);
      text(el.firstElementChild as HTMLElement, String(Math.max(0, n * step)).padStart(digits, '0'));
    });
  };
  /** The compass: marks every 30 degrees sliding under a fixed caret. */
  const runTape = (heading: number) => {
    const centre = Math.round(heading / 30) * 30;
    tape.forEach((el, i) => {
      const division = (centre + SLOTS[i] * 30 + 720) % 360;
      const slot = (centre + SLOTS[i] * 30 - heading) / 30;
      el.hidden = Math.abs(slot) > 3.5;
      el.style.setProperty('--slot', slot.toFixed(3));
      el.style.setProperty('--depth', Math.abs(slot).toFixed(3));
      el.classList.toggle('active', SLOTS[i] === 0);
      text(el, NAMES[division] ?? String(division).padStart(3, '0'));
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
      put('kicker', `${(VIEWS.find(v => v.id === id)?.label ?? id).toUpperCase()} VIEW`);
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
      const now = performance.now();
      if (now - lastText < TEXT_EVERY_MS) return;
      lastText = now;
      const hdg = ((d.headingDeg % 360) + 360) % 360;
      const feet = d.altM * FT_PER_M;
      const vs = d.vsMs * FPM_PER_MS;
      runRim('speed', d.speedKt ?? 0, 10, 3);
      runRim('alt', feet, feet < 5000 ? 100 : feet < 15000 ? 250 : 500, 5);
      runTape(hdg);
      // The arc's mark and the horizon follow the plane.
      const bank = clamp(d.rollDeg, -30, 30) / 10;
      q.bank.style.setProperty('--slot', bank.toFixed(3));
      q.bank.style.setProperty('--depth', Math.abs(bank).toFixed(3));
      q.horizon.style.transform = `translate(-50%, calc(-50% + ${(clamp(d.pitchDeg, -20, 20) * 4).toFixed(1)}px)) rotate(${(-d.rollDeg).toFixed(2)}deg)`;

      const speed = d.speedKt === null ? '---' : int(d.speedKt);
      put('spd', speed);
      put('speedRim', speed);
      put('alt', d.onGround ? 'GND' : int(feet));
      put('altRim', d.onGround ? 'GND' : int(feet));
      put('hdg', String(Math.round(hdg) % 360).padStart(3, '0'));
      put('type', d.typeCode || 'AIRCRAFT');
      put('meta', [
        d.onGround ? 'ON GROUND' : `V/S ${vs > 50 ? '+' : vs < -50 ? '−' : ''}${int(Math.abs(vs))} FPM`,
        d.aglM === null || d.onGround ? '' : `${int(d.aglM * FT_PER_M)} FT ABOVE GROUND`,
      ].filter(Boolean).join(' · '));
      put('utc', `${new Date().toISOString().slice(11, 19)}Z`);
      put('pos', `${Math.abs(d.lat).toFixed(3)}°${d.lat >= 0 ? 'N' : 'S'} ${Math.abs(d.lng).toFixed(3)}°${d.lng >= 0 ? 'E' : 'W'}`);
      put('sunel', d.sunElevationDeg === null ? '' : `SUN ${Math.round(d.sunElevationDeg)}°`);
      q.warn.toggleAttribute('hidden', !(d.aglM !== null && !d.onGround && d.aglM * FT_PER_M < LOW_FT && vs < -300));
    },
  };
}
