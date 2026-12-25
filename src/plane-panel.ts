// The panel for a clicked aircraft: who it is, where it is and how it is flying.
// Modelled on Aegis Martin's aircraft card, without the 3D and cockpit views, and dressed
// like the traffic camera panel. It only draws what planes.ts hands it; every second
// planes.ts calls update() with fresh numbers.
import './plane-panel.css';
import './plane-panel-min.css';
import { createBanner } from './plane-3d-banner';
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

function ago(s: number): string {
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}

/** The same airliner outline the map draws, nose up, in a 100-unit box. */
const GLYPH =
  'M0,-42 C 3.8,-40 4.6,-34 4.6,-26 L 4.6,-14 L 32,4 L 34,6 L 34,10 L 31.4,9.2 L 4.6,2.4 ' +
  'L 4.2,20 L 14,28 L 14,32 L 0,28.6 L -14,32 L -14,28 L -4.2,20 ' +
  'L -4.6,2.4 L -31.4,9.2 L -34,10 L -34,6 L -32,4 L -4.6,-14 L -4.6,-26 C -4.6,-34 -3.8,-40 0,-42 Z';

function clock(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' });
}

const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16L16 8M9 8h7v7"/></svg>';

export function createPlanePanel(handlers: { close: () => void; track: (on: boolean) => void; view3d: (on: boolean) => void }) {
  const el = document.createElement('aside');
  el.id = 'plane';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.innerHTML = `
    <div class="pl-fill"><div class="pl-frame"><div class="pl-body">
    <p class="pl-tab" aria-hidden="true">FLIGHT // 02</p>
    <div class="pl-emerg" role="alert" hidden><b data-k="emcode"></b><span data-k="emtext"></span></div>
    <header class="pl-head">
      <svg class="pl-glyph" viewBox="-50 -50 100 100" aria-hidden="true"><path d="${GLYPH}"/></svg>
      <div class="pl-title">
        <h2 data-k="call"></h2>
        <p data-k="model"></p>
      </div>
      <button type="button" data-act="min" aria-label="Minimize panel" aria-expanded="true" title="Minimize" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <button type="button" data-act="close" aria-label="Close aircraft" title="Close (Esc)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </header>
    <figure class="pl-photo" hidden>
      <a target="_blank" rel="noopener"><img alt="Photo of this aircraft" /></a>
      <figcaption></figcaption>
    </figure>
    <div class="pl-tags">
      <span class="pl-chip"><i aria-hidden="true"></i><span data-k="cat"></span></span>
      <span class="pl-chip pl-phase" data-k="phase"></span>
      <span class="pl-fresh" data-k="fresh"></span>
    </div>
    <section class="pl-route" aria-label="Route" hidden>
      <div class="pl-ends">
        <div>
          <span class="pl-lbl">From</span>
          <b data-k="from"></b>
          <small data-k="fromcity"></small>
        </div>
        <svg class="pl-leg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M14 6l6 6-6 6"/></svg>
        <div class="pl-to">
          <span class="pl-lbl">To</span>
          <b data-k="to"></b>
          <small data-k="tocity"></small>
        </div>
      </div>
      <span class="pl-bar"><i data-k="routebar"></i></span>
      <div class="pl-times">
        <span data-k="dep"></span>
        <span data-k="routepct"></span>
        <span data-k="arr"></span>
      </div>
      <p class="pl-routenote" data-k="routenote"></p>
    </section>
    <section class="pl-main" aria-label="Flight data">
      <div class="pl-stat">
        <span class="pl-lbl">Altitude</span>
        <b data-k="alt"></b>
        <small data-k="alt2"></small>
        <span class="pl-bar"><i data-k="altbar"></i></span>
      </div>
      <div class="pl-stat">
        <span class="pl-lbl">Ground speed</span>
        <b data-k="spd"></b>
        <small data-k="spd2"></small>
        <span class="pl-bar"><i data-k="spdbar"></i></span>
      </div>
      <div class="pl-stat">
        <span class="pl-lbl">Heading</span>
        <b data-k="hdg"></b>
        <small data-k="hdg2"></small>
        <span class="pl-bar pl-ticks" aria-hidden="true"><i data-k="hdgbar"></i></span>
      </div>
    </section>
    <dl class="pl-grid">
      <div><dt>Registration</dt><dd data-k="reg"></dd></div>
      <div><dt>Type code</dt><dd data-k="type"></dd></div>
      <div><dt>Squawk</dt><dd data-k="sq"></dd></div>
      <div><dt>Operator code</dt><dd data-k="op"></dd></div>
      <div class="pl-hex">
        <dt>ICAO24 address</dt>
        <dd><span data-k="hex"></span>
          <button type="button" data-act="copy" aria-label="Copy ICAO24 address" title="Copy">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>
          </button>
        </dd>
      </div>
      <div class="pl-wide"><dt>Position</dt><dd data-k="pos"></dd></div>
    </dl>
    <div class="pl-actions">
      <div class="pl-modes">
        <button type="button" class="pl-track" data-act="track" aria-pressed="false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg>
          <span data-k="tracklabel">Track aircraft</span>
        </button>
        <button type="button" class="pl-track" data-act="view3d" aria-pressed="false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9"/></svg>
          <span data-k="view3dlabel">3D view</span>
        </button>
      </div>
      <p class="pl-hint" data-k="hint3d" hidden>Drag to turn, pinch or scroll to zoom. Esc leaves.</p>
      <nav class="pl-links" aria-label="Open elsewhere">
        <a data-link="fa" target="_blank" rel="noopener noreferrer">FlightAware ${ARROW}</a>
        <a data-link="adsb" target="_blank" rel="noopener noreferrer">ADS-B Exchange ${ARROW}</a>
        <a data-link="ps" target="_blank" rel="noopener noreferrer">Planespotters ${ARROW}</a>
      </nav>
    </div>
    </div></div></div>`;
  document.body.append(el);

  const node = (k: string) => el.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
  const text = (k: string, v: string) => {
    const n = node(k);
    if (n.textContent !== v) n.textContent = v;
  };
  const glyph = el.querySelector<SVGElement>('.pl-glyph')!;
  const emerg = el.querySelector<HTMLElement>('.pl-emerg')!;
  const routeBox = el.querySelector<HTMLElement>('.pl-route')!;
  const track = el.querySelector<HTMLButtonElement>('[data-act="track"]')!;
  const view3d = el.querySelector<HTMLButtonElement>('[data-act="view3d"]')!;
  const minimize = el.querySelector<HTMLButtonElement>('[data-act="min"]')!;
  const copy = el.querySelector<HTMLButtonElement>('[data-act="copy"]')!;
  const link = (k: string) => el.querySelector<HTMLAnchorElement>(`[data-link="${k}"]`)!;

  let shown = '';
  let hex = '';
  let copyTimer = 0;

  const photo = el.querySelector<HTMLElement>('.pl-photo')!;
  const photoImg = photo.querySelector('img')!;
  let photoHex = '';
  // A picture that will not load takes its space away.
  photoImg.addEventListener('error', () => {
    photo.hidden = true;
  });

  /** Ask for the aircraft's photo only once the card is open: the small card has none. */
  const loadPhoto = () => {
    if (el.dataset.min === 'true' || !hex || hex === photoHex) return;
    const mine = (photoHex = hex);
    photo.hidden = true;
    photoImg.removeAttribute('src');
    void findPhoto(mine).then(found => {
      // Not found, or another plane has been chosen since.
      if (!found || mine !== photoHex) return;
      photoImg.src = found.src;
      photo.querySelector('a')!.href = found.link;
      photo.querySelector('figcaption')!.textContent = `© ${found.photographer} · Planespotters.net`;
      photo.hidden = false;
    });
  };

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
  copy.addEventListener('click', () => {
    if (!hex) return;
    void navigator.clipboard?.writeText(hex).then(() => {
      el.dataset.copied = 'true';
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => delete el.dataset.copied, 1400);
    }).catch(() => {});
  });

  function setTrack(on: boolean): void {
    track.setAttribute('aria-pressed', String(on));
    text('tracklabel', on ? 'Tracking' : 'Track aircraft');
  }

  /** Shrink the panel to its name and mode buttons, or open it up again. */
  function setMinimized(min: boolean): void {
    el.dataset.min = String(min);
    minimize.setAttribute('aria-expanded', String(!min));
    minimize.setAttribute('aria-label', min ? 'Expand panel' : 'Minimize panel');
    minimize.title = min ? 'Expand' : 'Minimize';
    loadPhoto();
  }

  const banner = createBanner();

  function setView3d(on: boolean): void {
    banner.show(on);
    view3d.setAttribute('aria-pressed', String(on));
    text('view3dlabel', on ? 'In 3D view' : '3D view');
    node('hint3d').hidden = !on;
    // The 3D view needs the screen, so the panel starts out small; the chevron opens it again.
    el.dataset.in3d = String(on);
    minimize.hidden = !on;
    setMinimized(on);
  }

  function update(v: PlaneView): void {
    hex = v.icao24.toUpperCase();
    loadPhoto();
    el.style.setProperty('--accent', v.color);
    const title = v.callsign || v.registration || hex || 'Unknown aircraft';
    el.setAttribute('aria-label', `Aircraft ${title}`);
    el.dataset.state = v.lost ? 'lost' : v.onGround ? 'ground' : 'air';
    glyph.style.transform = `rotate(${v.heading ?? 0}deg)`;

    text('call', title);
    const name = TYPES[v.type.toUpperCase()] ?? v.type;
    const model = [name, v.registration && v.registration !== title ? v.registration : ''].filter(Boolean).join(' · ');
    text('model', model || 'Aircraft type not reported');
    text('cat', v.category);
    text('phase', v.lost ? 'Signal lost' : v.onGround ? 'On ground' : 'In flight');
    text('fresh', v.lost ? 'No recent report' : v.ageS < 20 ? 'Live' : `Reported ${ago(v.ageS)} ago · position estimated`);

    // Altitude, with the flight level a pilot would say above 18,000 ft.
    if (v.onGround) {
      text('alt', 'Ground');
      text('alt2', 'At or near the surface');
    } else if (v.altFt === null) {
      text('alt', '—');
      text('alt2', '');
    } else {
      text('alt', `${int(v.altFt)} ft`);
      const fl = v.altFt >= 18000 ? `FL${String(Math.round(v.altFt / 100)).padStart(3, '0')} · ` : '';
      text('alt2', `${fl}${int(v.altFt * 0.3048)} m`);
    }
    node('altbar').style.width = `${Math.round(clamp((v.altFt ?? 0) / 45000) * 100)}%`;

    if (v.speedKt === null) {
      text('spd', '—');
      text('spd2', '');
    } else {
      text('spd', `${int(v.speedKt)} kt`);
      text('spd2', `${int(v.speedKt * 1.852)} km/h`);
    }
    node('spdbar').style.width = `${Math.round(clamp((v.speedKt ?? 0) / 600) * 100)}%`;

    if (v.heading === null) {
      text('hdg', '—');
      text('hdg2', '');
    } else {
      text('hdg', `${String(Math.round(v.heading) % 360).padStart(3, '0')}°`);
      text('hdg2', compass(v.heading));
    }
    node('hdgbar').style.left = `${Math.round(((v.heading ?? 0) % 360) / 3.6)}%`;

    text('reg', v.registration || '—');
    text('type', v.type || '—');
    text('op', v.airline || '—');
    text('hex', hex || '—');
    text('pos', `${v.lat.toFixed(4)}°, ${v.lng.toFixed(4)}°`);

    const em = EMERGENCY[v.squawk];
    text('sq', v.squawk || '—');
    emerg.hidden = !em;
    if (em) {
      text('emcode', `Squawk ${v.squawk}`);
      text('emtext', em);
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
      node('routebar').style.width = `${pct}%`;
      text('dep', `Dep ${clock(r.departure)}`);
      text('routepct', `${pct}% · ${int(r.km)} km`);
      text('arr', `Arr ${clock(r.arrival)}`);
      text('routenote', '');
    } else if (r) {
      text('from', '—');
      text('fromcity', '');
      text('to', '—');
      text('tocity', '');
      node('routebar').style.width = '0%';
      text('dep', '');
      text('routepct', '');
      text('arr', '');
      text('routenote', r === 'loading' ? 'Looking up the route…' : 'Route not available for this flight');
    }

    const way = r && typeof r === 'object' ? r : null;
    banner.update({
      flight: title,
      aircraft: name,
      route: way && {
        from: `${way.from.city || way.from.name} (${way.from.code})`,
        to: `${way.to.city || way.to.name} (${way.to.code})`,
        progress: way.progress,
        km: way.km,
        arrival: way.arrival,
      },
      note: v.lost ? 'Signal lost' : r === 'loading' ? 'Looking up the route…' : 'Route not available for this flight',
    });

    // Links only change when the aircraft does.
    const key = `${v.callsign}|${hex}`;
    if (key !== shown) {
      shown = key;
      const fa = link('fa');
      fa.hidden = !v.callsign;
      fa.href = `https://www.flightaware.com/live/flight/${encodeURIComponent(v.callsign)}`;
      link('adsb').href = `https://globe.adsbexchange.com/?icao=${encodeURIComponent(hex.toLowerCase())}`;
      const ps = link('ps');
      ps.hidden = !hex;
      ps.href = `https://www.planespotters.net/hex/${encodeURIComponent(hex)}`;
    }
  }

  return {
    open(v: PlaneView): void {
      setTrack(false);
      setView3d(false);
      shown = '';
      update(v);
      el.hidden = false;
    },
    update,
    setTrack,
    setView3d,
    hide(): void {
      setView3d(false);
      el.hidden = true;
      shown = '';
    },
  };
}
