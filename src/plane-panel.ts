// The panel for a clicked aircraft: who it is, where it is and how it is flying.
// Built from the bottom bar's parts (control-bar.css): a stack of glass plates with stepped tabs, a
// notched core holding a compass dial and LED gauges, and two switches at the foot. It draws what planes.ts hands it (every second planes.ts calls update() with fresh
// numbers) and asks only for the aircraft's photo itself.
import './plane-panel.css';
import { findPhoto } from './plane-photo';

export type PlaneView = {
  callsign: string;
  registration: string;
  /** The ICAO type code, such as B738. */
  type: string;
  /** Commercial, Military, Helicopter and so on. */
  category: string;
  /** The plane's colour on the map; the panel's accent. */
  color: string;
  /** The airline's ICAO code, such as UAL. */
  airline: string;
  icao24: string;
  squawk: string;
  altFt: number | null;
  onGround: boolean;
  speedKt: number | null;
  heading: number | null;
  lat: number;
  lng: number;
  /** Seconds since the last report this position is worked out from. */
  ageS: number;
  /** No plane with this id is in the feed any more. */
  lost: boolean;
  /** Where it is flying from and to: null with no callsign to ask about. */
  route: PlaneRoute | 'loading' | 'none' | null;
};

type Airport = { code: string; city: string; name: string };

/** A flight's two airports and how far along it is, as the panel draws them. */
export type PlaneRoute = {
  from: Airport;
  to: Airport;
  /** 0 at the origin, 1 at the destination. */
  progress: number;
  km: number;
  /** ms since epoch, estimated from the plane's speed; null if unknown. */
  departure: number | null;
  arrival: number | null;
};

/** Common type codes in plain words; anything else shows its code. */
const TYPES: Record<string, string> = {
  A306: 'Airbus A300-600', A310: 'Airbus A310', A319: 'Airbus A319', A320: 'Airbus A320', A321: 'Airbus A321',
  A20N: 'Airbus A320neo', A21N: 'Airbus A321neo', A332: 'Airbus A330-200', A333: 'Airbus A330-300',
  A339: 'Airbus A330-900', A343: 'Airbus A340-300', A346: 'Airbus A340-600', A359: 'Airbus A350-900',
  A35K: 'Airbus A350-1000', A388: 'Airbus A380-800',
  B737: 'Boeing 737-700', B738: 'Boeing 737-800', B739: 'Boeing 737-900', B38M: 'Boeing 737 MAX 8',
  B39M: 'Boeing 737 MAX 9', B744: 'Boeing 747-400', B748: 'Boeing 747-8', B752: 'Boeing 757-200',
  B753: 'Boeing 757-300', B762: 'Boeing 767-200', B763: 'Boeing 767-300', B764: 'Boeing 767-400',
  B772: 'Boeing 777-200', B77L: 'Boeing 777-200LR', B77W: 'Boeing 777-300ER', B788: 'Boeing 787-8',
  B789: 'Boeing 787-9', B78X: 'Boeing 787-10',
  E170: 'Embraer 170', E75L: 'Embraer 175', E75S: 'Embraer 175', E190: 'Embraer 190', E195: 'Embraer 195',
  E290: 'Embraer E190-E2', E295: 'Embraer E195-E2',
  CRJ2: 'Bombardier CRJ-200', CRJ7: 'Bombardier CRJ-700', CRJ9: 'Bombardier CRJ-900', CRJX: 'Bombardier CRJ-1000',
  AT43: 'ATR 42', AT72: 'ATR 72', AT76: 'ATR 72-600', DH8C: 'Dash 8-300', DH8D: 'Dash 8 Q400',
  C172: 'Cessna 172', C182: 'Cessna 182', C208: 'Cessna 208 Caravan', PC12: 'Pilatus PC-12', SR22: 'Cirrus SR22',
  PA28: 'Piper PA-28', C56X: 'Cessna Citation Excel', C680: 'Cessna Citation Sovereign',
  CL60: 'Bombardier Challenger 600', GLEX: 'Bombardier Global Express', GLF4: 'Gulfstream IV',
  GLF5: 'Gulfstream V', GLF6: 'Gulfstream G650', E55P: 'Embraer Phenom 300', FA7X: 'Dassault Falcon 7X',
  C130: 'Lockheed C-130 Hercules', C17: 'Boeing C-17 Globemaster III', K35R: 'Boeing KC-135 Stratotanker',
  B52: 'Boeing B-52 Stratofortress', F16: 'General Dynamics F-16', R44: 'Robinson R44', R22: 'Robinson R22',
};

const EMERGENCY: Record<string, string> = { '7500': 'Hijacking', '7600': 'Radio failure', '7700': 'General emergency' };

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = (deg: number) => POINTS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

const int = (n: number) => Math.round(n).toLocaleString('en-US');

const clamp = (n: number) => Math.max(0, Math.min(1, n));

function clock(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' });
}

function ago(s: number): string {
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}

/**
 * A wing plate, drawn at its own size so its corners never stretch: the bar's wing outline, raised
 * at the top left and bottom right, with its inner hairline, lit rails, label tab and brackets.
 */
function wingPlate(w: number, h: number): string {
  const shell = `M1 15L15 1H124L136 9H${w - 13}L${w - 1} 21V${h - 15}L${w - 15} ${h - 1}H${w - 124}L${w - 136} ${h - 9}H13L1 ${h - 21}Z`;
  const inner = `M7 19L18 8H121L133 16H${w - 16}L${w - 7} 25V${h - 18}L${w - 18} ${h - 7}H${w - 121}L${w - 133} ${h - 15}H16L7 ${h - 24}Z`;
  return `
    <path d="${shell}" fill="url(#plg-wing)" stroke="url(#plg-edge)" stroke-width="1.5"/>
    <path d="${inner}" stroke="#4ea4be" stroke-opacity="0.28"/>
    <path d="M22 1L30 11H104L112 1" fill="rgba(16,36,48,0.78)" stroke="#4ea4be" stroke-opacity="0.55"/>
    <path class="pl-rail" d="M22 1H100" stroke="#58d5e8" stroke-width="2"/>
    <path d="M${w - 108} ${h - 1}H${w - 22}" stroke="#58d5e8" stroke-width="1.8" opacity="0.65"/>
    ${
      // Only the tall plates have room for corner brackets.
      h > 110
        ? `<path d="M12 34V26H20M12 ${h - 36}V${h - 28}H20M${w - 12} 34V26H${w - 20}M${w - 12} ${h - 30}V${h - 22}H${w - 20}" stroke="#58d5e8" stroke-width="1.2" opacity="0.7"/>`
        : ''
    }`;
}

/** The core plate: the voice core's notched octagon, with its halo and crosshairs. */
function corePlate(w: number, h: number): string {
  const c = 22;
  const a = w / 2 - 62;
  const b = w / 2 + 62;
  const shell = `M1 ${c}L${c} 1H${a}L${a + 10} 9H${b - 10}L${b} 1H${w - c}L${w - 1} ${c}V${h - c}L${w - c} ${h - 1}H${b}L${b - 10} ${h - 9}H${a + 10}L${a} ${h - 1}H${c}L1 ${h - c}Z`;
  const cross = (x: number, y: number) => `M${x - 4} ${y}H${x + 4}M${x} ${y - 4}V${y + 4}`;
  return `
    <path d="M1 ${c}L${c} 1H${w - c}L${w - 1} ${c}V${h - c}L${w - c} ${h - 1}H${c}L1 ${h - c}Z" stroke="#58d5e8" stroke-opacity="0.2" stroke-width="6"/>
    <path d="${shell}" fill="url(#plg-core)" stroke="url(#plg-glow)" stroke-width="1.8"/>
    <path d="M9 ${c + 3}L${c + 3} 9H${a - 4}L${a + 7} 17H${b - 7}L${b + 4} 9H${w - c - 3}L${w - 9} ${c + 3}V${h - c - 3}L${w - c - 3} ${h - 9}H${b + 4}L${b - 7} ${h - 17}H${a + 7}L${a - 4} ${h - 9}H${c + 3}L9 ${h - c - 3}Z" stroke="#58d5e8" stroke-opacity="0.28"/>
    <path class="pl-rail" d="M${a + 14} 9H${b - 14}M${a + 14} ${h - 9}H${b - 14}" stroke="#58d5e8" stroke-width="2"/>
    <path d="${cross(22, 22)}${cross(w - 22, 22)}${cross(22, h - 22)}${cross(w - 22, h - 22)}" stroke="#58d5e8" stroke-width="1.2" opacity="0.65"/>`;
}

const stops = (list: [number, string, number][]) =>
  list.map(([at, color, opacity]) => `<stop offset="${at}" stop-color="${color}" stop-opacity="${opacity}"/>`).join('');

/** The bar's gradients, shared by every plate on the card. */
const PAINTS = `
  <svg class="pl-paints" aria-hidden="true">
    <linearGradient id="plg-wing" x1="0" y1="0" x2="0" y2="1">${stops([[0, '#1e3848', 0.9], [0.5, '#12222c', 0.86], [1, '#172c38', 0.9]])}</linearGradient>
    <linearGradient id="plg-core" x1="0" y1="0" x2="0" y2="1">${stops([[0, '#224354', 0.92], [0.5, '#122631', 0.9], [1, '#1b3746', 0.92]])}</linearGradient>
    <linearGradient id="plg-edge" x1="0" y1="0" x2="1" y2="1">${stops([[0, '#58d5e8', 0.85], [0.6, '#4ea4be', 0.45], [1, '#58d5e8', 0.75]])}</linearGradient>
    <linearGradient id="plg-glow" x1="0" y1="0" x2="0" y2="1">${stops([[0, '#6ce4f5', 0.9], [0.5, '#4ea4be', 0.65], [1, '#6ce4f5', 0.9]])}</linearGradient>
  </svg>`;

const plate = (kind: 'wing' | 'core') => `<svg class="pl-plate" data-plate="${kind}" fill="none" aria-hidden="true"></svg>`;

const PLANE_PATH = 'M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z';

/** The compass rose round the plane: a tick every 10 degrees, longer at the quarters. */
const DIAL = `
  <svg class="pl-rose" viewBox="-60 -60 120 120" aria-hidden="true">
    ${Array.from({ length: 36 }, (_, i) => `<path d="M0 ${i % 9 ? -49 : -46}V-53" transform="rotate(${i * 10})"/>`).join('')}
    <text y="-35">N</text><text x="38" y="3">E</text><text y="41">S</text><text x="-38" y="3">W</text>
  </svg>`;

const leds = (key: string, count: number) =>
  `<span class="pl-leds" data-k="${key}" aria-hidden="true">${'<i></i>'.repeat(count)}</span>`;

/** The scales the two LED gauges are drawn against. */
const FULL_ALT_FT = 45_000;
const FULL_SPEED_KT = 600;

const gauge = (key: string, label: string, unit: string) => `
  <div class="pl-gauge">
    <span class="pl-lbl">${label}</span>
    <span class="pl-figure"><b data-k="${key}"></b> <span class="pl-unit">${unit}</span></span>
    ${leds(`${key}leds`, 16)}
    <span class="pl-sub" data-k="${key}2"></span>
  </div>`;

const toggleKey = (act: string, label: string, icon: string) => `
  <button type="button" class="pl-key" data-act="${act}" aria-pressed="false">
    <span class="pl-key-face">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>
      <span data-k="${act}label">${label}</span>
    </span>
    <span class="pl-rule" aria-hidden="true"></span>
  </button>`;

const detail = (key: string, label: string) =>
  `<div class="pl-cell"><span class="pl-lbl">${label}</span><span class="pl-value" data-k="${key}"></span></div>`;

const TRACK_ICON =
  '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>' +
  '<line x1="12" y1="2" x2="12" y2="5.5"/><line x1="12" y1="18.5" x2="12" y2="22"/>' +
  '<line x1="2" y1="12" x2="5.5" y2="12"/><line x1="18.5" y1="12" x2="22" y2="12"/>';
const VIEW3D_ICON = '<path d="M12 2L3 7v10l9 5 9-5V7l-9-5z"/><path d="M3 7l9 5 9-5"/><path d="M12 12v10"/>';

export function createPlanePanel(handlers: { close: () => void; track: (on: boolean) => void; view3d: (on: boolean) => void }) {
  const el = document.createElement('aside');
  el.id = 'plane';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.innerHTML = `
    ${PAINTS}
    <header class="pl-head pl-module">
      ${plate('wing')}
      <span class="pl-tab">FLIGHT // 02</span>
      <span class="pl-status" data-k="fresh">Live</span>
      <div class="pl-title"><h2 data-k="call"></h2><p data-k="model"></p></div>
      <button type="button" class="pl-btn" data-act="min" aria-label="Collapse or expand details" aria-expanded="true" title="Collapse / Expand">
        <svg class="pl-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"/></svg>
      </button>
      <button type="button" class="pl-btn" data-act="close" aria-label="Close aircraft" title="Close (Esc)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </header>
    <div class="pl-emerg" role="alert" hidden><b data-k="emcode"></b><span data-k="emtext"></span></div>
    <div class="pl-collapse">
      <div class="pl-scroll">
        <section class="pl-core pl-module" aria-label="Flight figures">
          ${plate('core')}
          <div class="pl-dialbox">
            <div class="pl-dial">
              <span class="pl-sweep" aria-hidden="true"></span>
              ${DIAL}
              <svg class="pl-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="${PLANE_PATH}" transform="translate(.5 0)"/></svg>
            </div>
            <span class="pl-heading"><b data-k="hdg"></b> <span data-k="hdg2"></span></span>
          </div>
          <div class="pl-gauges">${gauge('alt', 'ALTITUDE', 'ft')}${gauge('spd', 'GND SPEED', 'kt')}</div>
        </section>
        <section class="pl-route pl-module" aria-label="Route" hidden>
          ${plate('wing')}
          <span class="pl-tab">ROUTE // 03</span>
          <div class="pl-ends">
            <div><b data-k="from"></b><span data-k="fromcity"></span></div>
            <div><b data-k="to"></b><span data-k="tocity"></span></div>
          </div>
          <div class="pl-leg">${leds('routeleds', 28)}<svg class="pl-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="${PLANE_PATH}" transform="rotate(90 12 12)"/></svg></div>
          <div class="pl-times"><span data-k="dep"></span><span data-k="routepct"></span><span data-k="arr"></span></div>
          <p class="pl-routenote" data-k="routenote"></p>
        </section>
        <a class="pl-photo pl-module" target="_blank" rel="noopener" hidden>${plate('wing')}<span class="pl-tab">VISUAL // 04</span><img alt=""><span class="pl-credit"></span></a>
        <div class="pl-info pl-module">
          ${plate('wing')}
          <span class="pl-tab">DATA // 05</span>
          <div class="pl-cells">
            ${detail('reg', 'REGISTRATION')}
            ${detail('typecode', 'TYPE')}
            ${detail('airline', 'AIRLINE')}
            ${detail('hex', 'ICAO 24-BIT')}
            ${detail('squawk', 'SQUAWK')}
            ${detail('category', 'CATEGORY')}
            ${detail('lat', 'LATITUDE')}
            ${detail('lng', 'LONGITUDE')}
          </div>
        </div>
      </div>
      <div class="pl-actions pl-module">
        ${plate('wing')}
        ${toggleKey('track', 'Track aircraft', TRACK_ICON)}
        ${toggleKey('view3d', '3D view', VIEW3D_ICON)}
      </div>
    </div>`;
  document.body.append(el);

  const node = (k: string) => el.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
  const text = (k: string, v: string) => {
    const n = node(k);
    if (n.textContent !== v) n.textContent = v;
  };
  const outlines = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const svg = target.querySelector<SVGSVGElement>(':scope > .pl-plate')!;
      const { offsetWidth: w, offsetHeight: h } = target as HTMLElement;
      if (w && h) svg.innerHTML = (svg.dataset.plate === 'core' ? corePlate : wingPlate)(w, h);
    }
  });
  el.querySelectorAll('.pl-plate').forEach(svg => outlines.observe(svg.parentElement!, { box: 'border-box' }));

  /** Light a row of LEDs up to `share` of its length; the last lit one burns brighter. */
  const light = (key: string, share: number) => {
    const cells = node(key).children;
    const lit = Math.round(clamp(share) * cells.length);
    for (let i = 0; i < cells.length; i++) cells[i]!.className = i < lit - 1 ? 'lit' : i === lit - 1 ? 'peak' : '';
  };
  // Fade the foot of the plates while there is more to scroll to.
  const scroller = el.querySelector<HTMLDivElement>('.pl-scroll')!;
  const more = () => scroller.toggleAttribute('data-more', scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2);
  scroller.addEventListener('scroll', more, { passive: true });
  const sizes = new ResizeObserver(more);
  [scroller, ...scroller.children].forEach(child => sizes.observe(child));

  const glyph = el.querySelector<SVGElement>('.pl-glyph')!;
  const routeBox = el.querySelector<HTMLElement>('.pl-route')!;
  const emerg = el.querySelector<HTMLElement>('.pl-emerg')!;
  const track = el.querySelector<HTMLButtonElement>('[data-act="track"]')!;
  const view3d = el.querySelector<HTMLButtonElement>('[data-act="view3d"]')!;
  const minimize = el.querySelector<HTMLButtonElement>('[data-act="min"]')!;
  const collapse = el.querySelector<HTMLElement>('.pl-collapse')!;
  const photo = el.querySelector<HTMLAnchorElement>('.pl-photo')!;
  const picture = photo.querySelector('img')!;
  const credit = photo.querySelector<HTMLSpanElement>('.pl-credit')!;
  /** The aircraft whose photo was last asked for. */
  let photoHex = '';

  el.querySelector('[data-act="close"]')!.addEventListener('click', () => handlers.close());
  picture.addEventListener('error', () => { photo.hidden = true; });
  track.addEventListener('click', () => {
    const on = track.getAttribute('aria-pressed') !== 'true';
    setTrack(on);
    handlers.track(on);
  });
  view3d.addEventListener('click', () => {
    const on = view3d.getAttribute('aria-pressed') !== 'true';
    setView3d(on);
    handlers.view3d(on);
  });
  minimize.addEventListener('click', () => setMinimized(el.dataset.min !== 'true'));

  function setTrack(on: boolean): void {
    track.setAttribute('aria-pressed', String(on));
    text('tracklabel', on ? 'Tracking' : 'Track aircraft');
  }

  /** Fold the card down to its name, or open it up again. */
  function setMinimized(min: boolean): void {
    el.dataset.min = String(min);
    // Folded keys must not take focus.
    collapse.inert = min;
    minimize.setAttribute('aria-expanded', String(!min));
  }

  function setView3d(on: boolean): void {
    view3d.setAttribute('aria-pressed', String(on));
    text('view3dlabel', on ? 'In 3D view' : '3D view');
    // On a phone the 3D view needs the screen, so the card starts folded; the chevron opens it.
    setMinimized(on && window.matchMedia('(max-width: 767px)').matches);
  }

  /** Ask once per aircraft; an answer for a plane no longer shown is dropped. */
  function showPhoto(hex: string): void {
    if (hex === photoHex) return;
    photoHex = hex;
    photo.hidden = true;
    picture.removeAttribute('src');
    void findPhoto(hex).then(found => {
      if (!found || hex !== photoHex) return;
      picture.src = found.src;
      picture.alt = `Photo of this aircraft by ${found.photographer}`;
      photo.href = found.link;
      credit.textContent = `© ${found.photographer} · Planespotters.net`;
      photo.hidden = false;
    });
  }

  function update(v: PlaneView): void {
    const hex = v.icao24.toUpperCase();
    const title = v.callsign || v.registration || hex || 'Unknown aircraft';
    el.setAttribute('aria-label', `Aircraft ${title}`);
    el.dataset.state = v.lost ? 'lost' : v.onGround ? 'ground' : 'air';
    showPhoto(hex);

    text('reg', v.registration || '—');
    text('typecode', v.type.toUpperCase() || '—');
    text('airline', v.airline || '—');
    text('hex', hex || '—');
    text('squawk', v.squawk || '—');
    text('category', v.category || '—');
    text('lat', `${Math.abs(v.lat).toFixed(3)}° ${v.lat < 0 ? 'S' : 'N'}`);
    text('lng', `${Math.abs(v.lng).toFixed(3)}° ${v.lng < 0 ? 'W' : 'E'}`);

    glyph.style.transform = `rotate(${v.heading ?? 0}deg)`;
    text('call', title);
    const name = TYPES[v.type.toUpperCase()] ?? v.type;
    const model = [name, v.registration && v.registration !== title ? v.registration : ''].filter(Boolean).join(' · ');
    text('model', model || 'Aircraft type not reported');
    const fresh = v.lost ? 'lost' : v.ageS < 20 ? 'live' : 'estimate';
    node('fresh').dataset.fresh = fresh;
    text('fresh', fresh === 'lost' ? 'Signal lost' : fresh === 'live' ? 'Live' : `Est. · ${ago(v.ageS)} ago`);

    el.toggleAttribute('data-ground', v.onGround);
    light('altleds', v.onGround ? 0 : (v.altFt ?? 0) / FULL_ALT_FT);
    light('spdleds', (v.speedKt ?? 0) / FULL_SPEED_KT);

    // Altitude, with the flight level a pilot would say above 18,000 ft.
    if (v.onGround) {
      text('alt', 'Ground');
      text('alt2', 'At surface');
    } else if (v.altFt === null) {
      text('alt', '—');
      text('alt2', '');
    } else {
      text('alt', int(v.altFt));
      const fl = v.altFt >= 18000 ? `FL${String(Math.round(v.altFt / 100)).padStart(3, '0')} · ` : '';
      text('alt2', `${fl}${int(v.altFt * 0.3048)} m`);
    }

    if (v.speedKt === null) {
      text('spd', '—');
      text('spd2', '');
    } else {
      text('spd', int(v.speedKt));
      text('spd2', `${int(v.speedKt * 1.852)} km/h`);
    }

    if (v.heading === null) {
      text('hdg', '—');
      text('hdg2', '');
    } else {
      text('hdg', `${String(Math.round(v.heading) % 360).padStart(3, '0')}°`);
      text('hdg2', compass(v.heading));
    }

    // The route: the destination is what most people want to know about a plane.
    const r = v.route;
    routeBox.hidden = r === null;
    routeBox.dataset.state = r === null ? '' : typeof r === 'string' ? r : 'ready';
    if (r && typeof r === 'object') {
      text('from', r.from.code);
      text('fromcity', r.from.city || r.from.name);
      text('to', r.to.code);
      text('tocity', r.to.city || r.to.name);
      const pct = Math.round(clamp(r.progress) * 100);
      light('routeleds', r.progress);
      el.querySelector<SVGElement>('.pl-mark')!.style.left = `${pct}%`;
      text('dep', `Dep ${clock(r.departure)}`);
      text('routepct', `${pct}% · ${int(r.km)} km`);
      text('arr', `Arr ${clock(r.arrival)}`);
    } else if (r) {
      text('routenote', r === 'loading' ? 'Looking up the route…' : 'Route not available for this flight');
    }

    const em = EMERGENCY[v.squawk];
    emerg.hidden = !em;
    if (em) {
      text('emcode', `Squawk ${v.squawk}`);
      text('emtext', em);
    }
  }

  return {
    open(v: PlaneView): void {
      setTrack(false);
      setView3d(false);
      update(v);
      el.hidden = false;
    },
    update,
    setTrack,
    setView3d,
    hide(): void {
      setView3d(false);
      el.hidden = true;
    },
  };
}
