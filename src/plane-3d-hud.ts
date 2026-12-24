// The extras on top of the 3D view: buttons for the camera views, a small glass-cockpit panel
// (attitude, speed, altitude, climb rate, heading, height above ground), the glare of the sun
// when it is in front of the camera, and a light vignette.
//
// plane-3d.ts hands it the numbers every frame; it only draws them.
import './plane-3d-hud.css';
import { horizonFromTop, sunScreenPos, VIEWS, type ViewId } from './plane-3d-view';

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
/** Viewbox units the attitude indicator moves per degree of pitch. */
const PITCH_UNITS_PER_DEG = 2.4;
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const TEXT_EVERY_MS = 70;
const TOAST_MS = 1800;
/** The haze never rises above this share of the screen, so the far ground is softened even when
    the horizon is out of view. */
const HAZE_MIN_TOP = 0.08;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const int = (n: number) => Math.round(n).toLocaleString('en-US');

function ladder(): string {
  let out = '';
  for (const d of [-20, -15, -10, -5, 5, 10, 15, 20]) {
    const y = -d * PITCH_UNITS_PER_DEG;
    const w = d % 10 === 0 ? 20 : 11;
    out += `<path d="M${-w} ${y}H${w}" stroke="#fff" stroke-width="1.2" opacity=".85"/>`;
    if (d % 10 === 0) out += `<text x="${w + 4}" y="${y + 3}" fill="#fff" font-size="8" opacity=".85">${Math.abs(d)}</text>`;
  }
  return out;
}

function bankTicks(): string {
  return [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]
    .map(a => `<path d="M0 -66V${a % 30 === 0 ? -74 : -71}" transform="rotate(${a})" stroke="#fff" stroke-width="1.4" opacity=".8"/>`)
    .join('');
}

export function createPlane3DHud(hooks: { onView: (id: ViewId) => void }): Plane3DHud {
  const root = document.createElement('div');
  root.id = 'p3d';
  root.hidden = true;
  root.dataset.instruments = 'on';
  root.innerHTML = `
    <div class="p3d-haze" data-k="haze"></div>
    <div class="p3d-vignette"></div>
    <div class="p3d-sun" data-k="sun"></div>
    <nav class="p3d-views" aria-label="Camera view">
      ${VIEWS.map(v => `<button type="button" data-view="${v.id}" aria-pressed="false">${v.label}</button>`).join('')}
      <span class="p3d-sep" aria-hidden="true"></span>
      <button type="button" data-act="instruments" aria-pressed="true" title="Instruments (H)">Panel</button>
    </nav>
    <p class="p3d-toast" data-k="toast" role="status"></p>
    <div class="p3d-pfd" aria-hidden="true">
      <div class="p3d-tape"><span>GS kt</span><b data-k="spd">—</b><small data-k="spd2"></small></div>
      <svg class="p3d-adi" viewBox="-80 -80 160 160">
        <defs><clipPath id="p3d-adi-clip"><circle r="66"/></clipPath></defs>
        <g clip-path="url(#p3d-adi-clip)">
          <g data-k="horizon">
            <rect x="-300" y="-600" width="600" height="600" fill="#3b78c4"/>
            <rect x="-300" y="0" width="600" height="600" fill="#7a5a3a"/>
            <path d="M-300 0H300" stroke="#fff" stroke-width="1.6"/>
            ${ladder()}
          </g>
        </g>
        <circle r="66" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="2"/>
        ${bankTicks()}
        <g data-k="roll"><path d="M0 -64 l-6 10 h12z" fill="#ffb020"/></g>
        <path d="M-30 0h19l7 7M30 0h-19l-7 7" fill="none" stroke="#ffb020" stroke-width="3" stroke-linejoin="round"/>
        <circle r="2.4" fill="#ffb020"/>
      </svg>
      <div class="p3d-tape"><span>ALT ft</span><b data-k="alt">—</b><small data-k="vs"></small></div>
      <div class="p3d-hdg"><i>HDG</i><span data-k="hdg">—</span><i data-k="agl"></i></div>
      <div class="p3d-keys">V view · H panel · drag to look</div>
    </div>`;
  document.body.append(root);

  const q: Record<string, Element> = {};
  root.querySelectorAll('[data-k]').forEach(n => {
    q[n.getAttribute('data-k') ?? ''] = n;
  });
  const put = (k: string, v: string) => {
    const n = q[k];
    if (n && n.textContent !== v) n.textContent = v;
  };
  const sun = q.sun as HTMLElement;
  const haze = q.haze as HTMLElement;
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
    const strength = clamp01((d.sunElevationDeg + 1.5) / 9) * clamp01(1 - (edge - 1.1) / 1.4) * clamp01((p.z - 0.05) / 0.2);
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
      const label = VIEWS.find(v => v.id === id)?.label ?? id;
      toast.textContent = `${label} view`;
      toast.dataset.on = 'true';
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toast.dataset.on = 'false';
      }, TOAST_MS);
    },
    update(d) {
      glare(d);
      haze.style.color = d.haze;
      haze.style.transform = `translate3d(0, ${(Math.max(HAZE_MIN_TOP, horizonFromTop(d.camPitchDeg)) * window.innerHeight).toFixed(1)}px, 0)`;
      if (!panelOn) return;
      // The horizon moves with every frame; the numbers only need to change a few times a second.
      const pitchShift = Math.max(-40, Math.min(40, d.pitchDeg)) * PITCH_UNITS_PER_DEG;
      q.horizon?.setAttribute('transform', `rotate(${(-d.rollDeg).toFixed(2)}) translate(0 ${pitchShift.toFixed(2)})`);
      q.roll?.setAttribute('transform', `rotate(${(-d.rollDeg).toFixed(2)})`);
      const now = performance.now();
      if (now - lastText < TEXT_EVERY_MS) return;
      lastText = now;
      put('spd', d.speedKt === null ? '—' : int(d.speedKt));
      put('spd2', d.speedKt === null ? '' : `${int(d.speedKt * 1.852)} km/h`);
      put('alt', d.onGround ? 'GND' : int(d.altM * FT_PER_M));
      const vs = d.vsMs * FPM_PER_MS;
      put('vs', d.onGround ? '' : `${vs > 50 ? '▲' : vs < -50 ? '▼' : '='} ${int(Math.abs(vs))} fpm`);
      const hdg = ((Math.round(d.headingDeg) % 360) + 360) % 360;
      put('hdg', `${String(hdg).padStart(3, '0')}° ${POINTS[Math.round(hdg / 45) % 8]}`);
      put('agl', d.aglM === null || d.onGround ? '' : `AGL ${int(d.aglM * FT_PER_M)} ft`);
    },
  };
}
