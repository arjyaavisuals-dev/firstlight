// The panel for a clicked aircraft: who it is, where it is and how it is flying.
// A chamfered instrument card: identity, three flight figures and two toggle keys. It only draws
// what planes.ts hands it; every second planes.ts calls update() with fresh numbers.
import './plane-panel.css';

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

function ago(s: number): string {
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}

const SHELL =
  'M18,2 L116,2 L126,11 L334,11 L344,2 L442,2 L458,18 L458,84 L452,90 L452,194 L458,200 ' +
  'L458,266 L442,282 L344,282 L334,273 L126,273 L116,282 L18,282 L2,266 L2,200 L8,194 L8,90 L2,84 L2,18 Z';

const FRAME = `
  <svg class="pl-frame" viewBox="0 0 460 284" preserveAspectRatio="none" aria-hidden="true">
    <path d="${SHELL}" fill="#101010"/>
    <path d="${SHELL} M22,12 L12,22 L12,262 L22,272 L110,272 L120,263 L340,263 L350,272 L438,272 L448,262 L448,22 L438,12 L350,12 L340,21 L120,21 L110,12 Z" fill="#151515" fill-rule="evenodd"/>
    <path d="${SHELL}" fill="none" stroke="#3a3a3a" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <path d="M22,12 L110,12 L120,21 L340,21 L350,12 L438,12 L448,22 L448,262 L438,272 L350,272 L340,263 L120,263 L110,272 L22,272 L12,262 L12,22 Z" fill="none" stroke="#242424" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <g fill="none" stroke="#E04F26" stroke-width="1.5" vector-effect="non-scaling-stroke">
      <polyline points="2,34 2,18 18,2 34,2"/>
      <polyline points="426,2 442,2 458,18 458,34"/>
      <polyline points="2,250 2,266 18,282 34,282"/>
      <polyline points="426,282 442,282 458,266 458,250"/>
      <line x1="186" y1="11" x2="274" y2="11"/>
      <line x1="186" y1="273" x2="274" y2="273"/>
      <line x1="8" y1="126" x2="8" y2="158"/>
      <line x1="452" y1="126" x2="452" y2="158"/>
    </g>
    <g stroke="#555555" stroke-width="1" vector-effect="non-scaling-stroke" fill="none">
      <path d="M19,26 H27 M23,22 V30"/>
      <path d="M433,26 H441 M437,22 V30"/>
      <path d="M20,256 V264 H28"/>
      <path d="M440,256 V264 H432"/>
    </g>
  </svg>`;

const KEY_FRAME = `
  <svg class="pl-key-frame" viewBox="0 0 200 62" preserveAspectRatio="none" aria-hidden="true">
    <polygon class="pl-key-border" points="8,1 192,1 199,8 199,54 192,61 8,61 1,54 1,8" fill="none" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <g class="pl-key-tick" stroke-width="1.2" vector-effect="non-scaling-stroke">
      <line x1="14" y1="1" x2="24" y2="1"/>
      <line x1="176" y1="61" x2="186" y2="61"/>
      <line x1="1" y1="14" x2="1" y2="22"/>
      <line x1="199" y1="40" x2="199" y2="48"/>
    </g>
  </svg>`;

const toggleKey = (act: string, label: string, icon: string) => `
  <button type="button" class="pl-key" data-act="${act}" aria-pressed="false">
    ${KEY_FRAME}
    <span class="pl-key-top"><span class="pl-led" aria-hidden="true"></span><span class="pl-key-status" data-k="${act}status">OFF</span></span>
    <span class="pl-key-bottom">
      <svg class="pl-key-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>
      <span class="pl-key-label">${label}</span>
    </span>
  </button>`;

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
    ${FRAME}
    <div class="pl-content">
      <div class="pl-micro">
        <span>FLIGHT // 02</span>
        <span class="pl-live"><span class="pl-dot" aria-hidden="true"></span><span data-k="fresh">LIVE</span></span>
      </div>
      <div class="pl-emerg" role="alert" hidden><b data-k="emcode"></b><span data-k="emtext"></span></div>
      <header class="pl-head">
        <div class="pl-identity">
          <div class="pl-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" transform="rotate(45 12 12)"/></svg>
          </div>
          <div class="pl-title">
            <h2 data-k="call"></h2>
            <p data-k="model"></p>
          </div>
        </div>
        <div class="pl-controls">
          <button type="button" class="pl-btn" data-act="min" aria-label="Collapse or expand telemetry" aria-expanded="true" title="Collapse / Expand">
            <svg class="pl-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"/></svg>
          </button>
          <button type="button" class="pl-btn" data-act="close" aria-label="Close aircraft" title="Close (Esc)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
          </button>
        </div>
      </header>
      <div class="pl-collapse">
        <div class="pl-collapse-inner">
          <div class="pl-telemetry">
            <div class="pl-cell"><span class="pl-lbl">Altitude</span><span class="pl-value" data-k="alt"></span><span class="pl-sub" data-k="alt2"></span></div>
            <div class="pl-cell"><span class="pl-lbl">Ground speed</span><span class="pl-value" data-k="spd"></span><span class="pl-sub" data-k="spd2"></span></div>
            <div class="pl-cell"><span class="pl-lbl">Heading</span><span class="pl-value" data-k="hdg"></span><span class="pl-sub" data-k="hdg2"></span></div>
          </div>
          <div class="pl-actions">
            ${toggleKey('track', 'Track aircraft', TRACK_ICON)}
            ${toggleKey('view3d', 'In 3D view', VIEW3D_ICON)}
          </div>
        </div>
      </div>
    </div>`;
  document.body.append(el);

  const node = (k: string) => el.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
  const text = (k: string, v: string) => {
    const n = node(k);
    if (n.textContent !== v) n.textContent = v;
  };
  const emerg = el.querySelector<HTMLElement>('.pl-emerg')!;
  const track = el.querySelector<HTMLButtonElement>('[data-act="track"]')!;
  const view3d = el.querySelector<HTMLButtonElement>('[data-act="view3d"]')!;
  const minimize = el.querySelector<HTMLButtonElement>('[data-act="min"]')!;
  const collapse = el.querySelector<HTMLElement>('.pl-collapse')!;

  el.querySelector('[data-act="close"]')!.addEventListener('click', () => handlers.close());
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
    text('trackstatus', on ? 'LOCKED' : 'OFF');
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
    text('view3dstatus', on ? '3D ON' : 'OFF');
    // The 3D view needs the screen, so the card starts folded; the chevron opens it again.
    setMinimized(on);
  }

  function update(v: PlaneView): void {
    const hex = v.icao24.toUpperCase();
    const title = v.callsign || v.registration || hex || 'Unknown aircraft';
    el.setAttribute('aria-label', `Aircraft ${title}`);
    el.dataset.state = v.lost ? 'lost' : v.onGround ? 'ground' : 'air';

    text('call', title);
    const name = TYPES[v.type.toUpperCase()] ?? v.type;
    const model = [name, v.registration && v.registration !== title ? v.registration : ''].filter(Boolean).join(' · ');
    text('model', model || 'Aircraft type not reported');
    text('fresh', v.lost ? 'SIGNAL LOST' : v.ageS < 20 ? 'LIVE' : `EST · ${ago(v.ageS).toUpperCase()} AGO`);

    // Altitude, with the flight level a pilot would say above 18,000 ft.
    if (v.onGround) {
      text('alt', 'Ground');
      text('alt2', 'At surface');
    } else if (v.altFt === null) {
      text('alt', '—');
      text('alt2', '');
    } else {
      text('alt', `${int(v.altFt)} ft`);
      const fl = v.altFt >= 18000 ? `FL${String(Math.round(v.altFt / 100)).padStart(3, '0')} · ` : '';
      text('alt2', `${fl}${int(v.altFt * 0.3048)} m`);
    }

    if (v.speedKt === null) {
      text('spd', '—');
      text('spd2', '');
    } else {
      text('spd', `${int(v.speedKt)} kt`);
      text('spd2', `${int(v.speedKt * 1.852)} km/h`);
    }

    if (v.heading === null) {
      text('hdg', '—');
      text('hdg2', '');
    } else {
      text('hdg', `${String(Math.round(v.heading) % 360).padStart(3, '0')}°`);
      text('hdg2', compass(v.heading));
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
