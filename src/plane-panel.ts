// The panel for a clicked aircraft: who it is, where it is and how it is flying.
// A dark mission-control column: title, four keys, then cards for the aircraft, its route and its
// details. It draws what planes.ts hands it (every second planes.ts calls update() with fresh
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
 * The one shape every frame and fill on the card uses, drawn at the box's own size so its corners
 * never stretch: rounded at the top left and bottom left, cut at the top right and bottom right.
 */
function plate(w: number, h: number, cut: number): string {
  const t = 0.75;
  const x = w - t;
  const y = h - t;
  const r = Math.min(12, cut * 0.75);
  return (
    `M${t + r} ${t}H${x - cut - 2}Q${x - cut} ${t} ${x - cut + 1.4} ${t + 1.4}` +
    `L${x - 1.4} ${t + cut - 1.4}Q${x} ${t + cut} ${x} ${t + cut + 2}` +
    `V${y - cut - 2}Q${x} ${y - cut} ${x - 1.4} ${y - cut + 1.4}` +
    `L${x - cut + 1.4} ${y - 1.4}Q${x - cut} ${y} ${x - cut - 2} ${y}` +
    `H${t + r}Q${t} ${y} ${t} ${y - r}V${t + r}Q${t} ${t} ${t + r} ${t}Z`
  );
}

/** The fills of the lit card and the pressed keys, painted by the outline path itself. */
const PAINTS = `
  <svg class="pl-paints" aria-hidden="true">
    <linearGradient id="pl-lit" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0.1" stop-color="#151a19"/><stop offset="0.55" stop-color="#252c28"/><stop offset="1" stop-color="#3b443d"/>
    </linearGradient>
    <radialGradient id="pl-on" cx="0.4" cy="0" r="1">
      <stop offset="0" stop-color="#66705f"/><stop offset="0.55" stop-color="#2f372f"/><stop offset="1" stop-color="#1d231f"/>
    </radialGradient>
  </svg>`;

/** The scales the two bars are drawn against. */
const FULL_ALT_FT = 45_000;
const FULL_SPEED_KT = 600;

const box = (cut: number) => `<svg class="pl-plate" data-cut="${cut}" aria-hidden="true"><path/></svg>`;

const key = (act: string, label: string, pressed?: boolean) =>
  `<button type="button" class="pl-key" data-act="${act}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${box(9)}<span data-k="${act}label">${label}</span></button>`;

const meter = (key: string, label: string) => `
  <div class="pl-meter">
    <span>${label}</span><span data-k="${key}"></span>
    <span class="pl-bar" aria-hidden="true"><i data-k="${key}bar"></i></span>
  </div>`;

const detail = (key: string, label: string) =>
  `<div class="pl-cell"><span class="pl-lbl">${label}</span><span data-k="${key}"></span></div>`;

const PLANE_PATH = 'M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z';

export function createPlanePanel(handlers: { close: () => void; track: (on: boolean) => void; view3d: (on: boolean) => void }) {
  const el = document.createElement('aside');
  el.id = 'plane';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.innerHTML = `
    ${PAINTS}
    ${box(22)}
    <div class="pl-content">
      <h2 data-k="call"></h2>
      <div class="pl-emerg" role="alert" hidden><b data-k="emcode"></b> <span data-k="emtext"></span></div>
      <div class="pl-keys">
        ${key('track', 'Tracking', false)}
        ${key('view3d', '3D view', false)}
        ${key('min', 'Details', true)}
        ${key('close', 'Close')}
      </div>
      <div class="pl-collapse">
        <section class="pl-card pl-main">
          ${box(18)}
          <div class="pl-art">
            <svg class="pl-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="${PLANE_PATH}" transform="translate(.5 0)"/></svg>
          </div>
          <div class="pl-body">
            <div class="pl-top"><h3 data-k="model"></h3><span class="pl-badge" data-k="fresh">Live</span></div>
            <div class="pl-line"><span>Alt <b data-k="alt"></b></span><span data-k="age"></span></div>
            ${meter('alt2', 'Altitude')}
            ${meter('spd', 'Speed')}
          </div>
        </section>
        <a class="pl-photo" target="_blank" rel="noopener" hidden>${box(18)}<img alt=""><span></span></a>
        <section class="pl-card pl-route" aria-label="Route" hidden>
          ${box(18)}
          <div class="pl-art"><b data-k="from"></b><i aria-hidden="true"></i><b data-k="to"></b></div>
          <div class="pl-body">
            <p class="pl-routenote" data-k="routenote"></p>
            <div class="pl-ready">
              <div class="pl-cities"><span data-k="fromcity"></span><span data-k="tocity"></span></div>
              <div class="pl-line"><span data-k="dep"></span><span data-k="arr"></span></div>
              ${meter('routepct', 'Progress')}
              <div class="pl-km" data-k="km"></div>
            </div>
          </div>
        </section>
        <section class="pl-card pl-info">
          ${box(18)}
          ${detail('hdg', 'Heading')}
          ${detail('reg', 'Reg')}
          ${detail('typecode', 'Type')}
          ${detail('airline', 'Airline')}
          ${detail('hex', 'ICAO 24')}
          ${detail('squawk', 'Squawk')}
          ${detail('lat', 'Lat')}
          ${detail('lng', 'Lon')}
          ${detail('category', 'Class')}
        </section>
      </div>
    </div>`;
  document.body.append(el);

  // The card is laid out at one size and zoomed to fit the screen's height (--s in plane-panel.css).
  const fit = () => {
    const phone = window.matchMedia('(max-width: 767px)').matches;
    const s = phone ? 1 : Math.max(0.72, Math.min(1.15, (window.innerHeight - 24) / 700));
    el.style.setProperty('--s', s.toFixed(3));
  };
  window.addEventListener('resize', fit);
  fit();

  const node = (k: string) => el.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
  const text = (k: string, v: string) => {
    const n = node(k);
    if (n.textContent !== v) n.textContent = v;
  };
  const outlines = new ResizeObserver(entries => {
    for (const entry of entries) {
      const svg = entry.target.querySelector<SVGSVGElement>(':scope > .pl-plate')!;
      const { offsetWidth: w, offsetHeight: h } = entry.target as HTMLElement;
      if (w && h) svg.firstElementChild!.setAttribute('d', plate(w, h, Number(svg.dataset.cut)));
    }
  });
  el.querySelectorAll('.pl-plate').forEach(svg => outlines.observe(svg.parentElement!, { box: 'border-box' }));
  const glyph = el.querySelector<SVGElement>('.pl-glyph')!;
  const routeBox = el.querySelector<HTMLElement>('.pl-route')!;
  const badge = node('fresh');
  const emerg = el.querySelector<HTMLElement>('.pl-emerg')!;
  const track = el.querySelector<HTMLButtonElement>('[data-act="track"]')!;
  const view3d = el.querySelector<HTMLButtonElement>('[data-act="view3d"]')!;
  const minimize = el.querySelector<HTMLButtonElement>('[data-act="min"]')!;
  const collapse = el.querySelector<HTMLElement>('.pl-collapse')!;
  const photo = el.querySelector<HTMLAnchorElement>('.pl-photo')!;
  const picture = photo.querySelector('img')!;
  const credit = photo.querySelector('span')!;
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
  }

  /** Fold the card down to its name, or open it up again. */
  function setMinimized(min: boolean): void {
    el.dataset.min = String(min);
    // Folded keys must not take focus.
    collapse.inert = min;
    minimize.setAttribute('aria-expanded', String(!min));
    minimize.setAttribute('aria-pressed', String(!min));
  }

  function setView3d(on: boolean): void {
    view3d.setAttribute('aria-pressed', String(on));
    // The 3D view needs the screen, so the card starts folded; Details opens it.
    setMinimized(on);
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
    text('model', TYPES[v.type.toUpperCase()] ?? (v.type || 'Unknown type'));
    const em = EMERGENCY[v.squawk];
    text('fresh', em ? 'Alert' : v.lost ? 'Lost' : v.onGround ? 'Ground' : v.ageS < 20 ? 'Live' : 'Estimate');
    badge.dataset.alert = String(Boolean(em) || v.lost);
    const age = Math.max(0, Math.round(v.ageS));
    text('age', [age / 3600, (age / 60) % 60, age % 60].map(n => String(Math.floor(n)).padStart(2, '0')).join(':'));
    node('age').title = `${ago(age)} since the last report`;

    const meterTo = (k: string, share: number) => { node(`${k}bar`).style.width = `${clamp(share) * 100}%`; };
    const feet = v.onGround ? 0 : v.altFt;
    text('alt', v.onGround ? 'Ground' : v.altFt === null ? '—' : `${int(v.altFt * 0.3048 / 1000)} km`);
    text('alt2', feet === null ? '—' : `${int(feet)} ft`);
    meterTo('alt2', (feet ?? 0) / FULL_ALT_FT);
    text('spd', v.speedKt === null ? '—' : `${int(v.speedKt)} kt`);
    meterTo('spd', (v.speedKt ?? 0) / FULL_SPEED_KT);
    text('hdg', v.heading === null ? '—' : `${String(Math.round(v.heading) % 360).padStart(3, '0')}° ${compass(v.heading)}`);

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
      meterTo('routepct', r.progress);
      text('dep', `Dep ${clock(r.departure)}`);
      text('routepct', `${pct}%`);
      text('km', `${int(r.km)} km`);
      text('arr', `Arr ${clock(r.arrival)}`);
    } else if (r) {
      text('routenote', r === 'loading' ? 'Looking up the route…' : 'Route not available for this flight');
    }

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
