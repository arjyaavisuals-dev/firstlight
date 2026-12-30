// Ported from Aegis Martin (src/app/api/flights/route.ts), MIT License.
// Runs as a Vercel function at /api/flights.

// Keyless flight feed. No account, token or environment variable is needed.
//
// Aircraft come from the free community ADS-B aggregators adsb.fi and
// adsb.lol. A sweep walks a grid of 250 nm regions covering the busy
// airspace and the main ocean corridors, and merges every answer into a
// per-instance memory of aircraft keyed by hex code. Each sweep has a time
// budget and starts where the last one stopped, so every region is visited
// over a couple of sweeps even though one request cannot fit all of them.
// Positions that are a little old are moved forward along their heading
// before they are sent, so the map does not lag behind the aircraft.
//
// Etiquette: both feeds are free community services. Requests carry an
// honest User-Agent, are paced to about one per second per feed, and a feed
// that answers 403/429 is left alone for a minute.

type Region = { lat: number; lon: number; ocean?: boolean };

const REGIONS: Region[] = [
  // North America
  { lat: 39.8,  lon: -98.5 }, // Central US
  { lat: 41.0,  lon: -74.0 }, // Northeast (NYC/Boston/DC)
  { lat: 33.0,  lon: -84.0 }, // Southeast (Atlanta)
  { lat: 42.0,  lon: -88.0 }, // Midwest (Chicago)
  { lat: 30.0,  lon: -97.0 }, // Texas (Dallas/Houston)
  { lat: 47.0,  lon:-122.0 }, // Pacific Northwest (Seattle)
  { lat: 34.0,  lon:-118.0 }, // SoCal (LA)
  { lat: 45.0,  lon: -73.0 }, // Canada East (Montreal/Toronto)
  { lat: 49.0,  lon: -97.0 }, // Canada Prairies
  // Europe
  { lat: 50.0,  lon:  15.0 }, // Central Europe
  { lat: 51.5,  lon:  -1.0 }, // UK / Ireland
  { lat: 47.0,  lon:   2.0 }, // France / Alps
  { lat: 40.0,  lon:  -4.0 }, // Iberia
  { lat: 42.0,  lon:  13.0 }, // Italy / Adriatic
  { lat: 60.0,  lon:  15.0 }, // Scandinavia
  { lat: 52.0,  lon:  22.0 }, // Eastern Europe / Baltics
  { lat: 39.0,  lon:  35.0 }, // Turkey / Aegean
  // Middle East & South Asia
  { lat: 25.0,  lon:  45.0 }, // Arabian Gulf (Dubai/Riyadh)
  { lat: 22.0,  lon:  78.0 }, // India
  // East Asia & Pacific
  { lat: 35.0,  lon: 105.0 }, // China
  { lat: 35.0,  lon: 136.0 }, // Japan
  { lat: 37.0,  lon: 127.0 }, // Korea
  { lat: 13.0,  lon: 100.0 }, // SE Asia (Bangkok)
  { lat:  1.0,  lon: 104.0 }, // Singapore / Malacca Strait
  // Australia
  { lat:-25.0,  lon: 133.0 }, // Central Australia
  { lat:-33.0,  lon: 151.0 }, // Eastern Australia (Sydney)
  // Africa
  { lat:  0.0,  lon:  20.0 }, // Central Africa
  { lat:-26.0,  lon:  28.0 }, // South Africa
  // South America
  { lat:-15.0,  lon: -60.0 }, // Brazil Central
  { lat:-23.0,  lon: -46.0 }, // São Paulo / Rio
  // Ocean corridors — receivers are sparse here, so expect fewer aircraft.
  { lat: 50.0,  lon: -30.0, ocean: true }, // North Atlantic
  { lat: 45.0,  lon: -50.0, ocean: true }, // North Atlantic west
  { lat: 20.0,  lon: -40.0, ocean: true }, // Mid Atlantic
  { lat: 45.0,  lon:-160.0, ocean: true }, // North Pacific
  { lat: 33.0,  lon:-150.0, ocean: true }, // Central Pacific
  { lat: 21.0,  lon:-157.0, ocean: true }, // Hawaii
  { lat:  0.0,  lon:  75.0, ocean: true }, // Indian Ocean
  { lat: 25.0,  lon: 140.0, ocean: true }, // West Pacific
];

const HELI_TYPES = new Set([
  'R22','R44','R66','B06','B06T','B204','B205','B206','B212','B222','B230',
  'B407','B412','B427','B429','B430','B505','B525',
  'AS32','AS35','AS50','AS55','AS65',
  'EC20','EC25','EC30','EC35','EC45','EC55','EC75',
  'H125','H130','H135','H145','H155','H160','H175','H215','H225',
  'S55','S58','S61','S64','S70','S76','S92',
  'A109','A119','A139','A169','A189','AW09',
  'MD52','MD60','MDHI','MD90','NOTR',
  'B47G','HUEY','GAMA','CABR','EXE',
]);

const PRIVATE_JET_TYPES = new Set([
  'G150','G200','G280','GLEX','G500','G550','G600','G650','G700',
  'GLF2','GLF3','GLF4','GLF5','GLF6','GL5T','GL7T','GV','GIV',
  'CL30','CL35','CL60','BD70','BD10',
  'C25A','C25B','C25C','C500','C510','C525','C550','C560','C56X','C680','C700','C750',
  'E35L','E50P','E55P','E545','E550',
  'FA50','FA7X','FA8X','F900','F2TH',
  'LJ35','LJ40','LJ45','LJ60','LJ70','LJ75',
  'PC12','PC24','TBM7','TBM8','TBM9',
  'PRM1','SF50','EA50','VLJ',
]);

const MILITARY_INDICATORS = new Set([
  'C17','C5M','C130','C30J','KC10','KC46','KC35','E3CF','E3TF','E8A',
  'B1B','B2','B52','F16','F15','F18','F22','F35','A10','F117',
  'RC135','E6B','P8A','P3','MQ9','RQ4','U2','EP3','RC12',
  'V22','CH47','UH60','AH64','AH1Z','MV22',
  'EUFI','RFAL','TORD','TYP','GR4',
]);

// Airliner and regional types. A typed airliner stays commercial whatever its
// callsign says.
const AIRLINER_TYPES = new Set([
  'A319','A320','A321','A332','A333','A339','A343','A359','A388',
  'B737','B738','B739','B38M','B39M','B752','B753','B763','B764',
  'B772','B77L','B77W','B788','B789','B78X',
  'E170','E175','E190','E195','CRJ7','CRJ9','AT43','AT72','DH8D',
]);

// Fractional-ownership and charter operators file under a 3-letter ICAO
// designator exactly like an airline, so AIRLINE_CODE_RE matches them and they
// would otherwise be counted as commercial traffic.
const BIZJET_OPERATORS = new Set([
  'EJA','EJM','NJE','LXJ','FJO','VJT','XOJ','JTL','WUP','GAJ','DPJ','CLY','TWY',
]);

const AIRLINE_CODE_RE = /^([A-Z]{3})\d/;

// A callsign that is not an airline designator + flight number is a
// registration: what general-aviation aircraft broadcast once the hyphen is
// stripped — DMMKG (D-MMKG), HBYKO (HB-YKO), OEDLH (OE-DLH), N425RS, CGABC.
const CALLSIGN_RE = /^[A-Z0-9]{3,8}$/;

// Business jets cruise in the mid-thirties at transonic speed; nothing flying
// under a civil registration reaches FL280 at 300 kt without turbofans.
const JET_CRUISE_ALT_M = 8500;
const JET_CRUISE_KTS = 300;

// ── Feeds ───────────────────────────────────────────────────────────────────
const FLIGHT_UA = 'firstlight/0.1 (+https://github.com/arjyaavisuals-dev/firstlight)';
const ADSB_MAX_DIST = 250; // nm — hard cap the providers enforce
const ADSBFI_BASE = 'https://opendata.adsb.fi/api/v2';
const FETCH_TIMEOUT_MS = 8000;
const BACKOFF_MS = 60_000;

interface Source {
  name: 'adsb.fi' | 'adsb.lol';
  gapMs: number;
  url: (lat: number, lon: number) => string;
  pick: (j: any) => any[];
  nextAt: number;
  blockedUntil: number;
}

// Both limit to roughly one request per second per IP.
const FI: Source = {
  name: 'adsb.fi', gapMs: 1100, nextAt: 0, blockedUntil: 0,
  url: (la, lo) => `${ADSBFI_BASE}/lat/${la}/lon/${lo}/dist/${ADSB_MAX_DIST}`,
  pick: j => j?.ac || j?.aircraft || [],
};
const LOL: Source = {
  name: 'adsb.lol', gapMs: 1100, nextAt: 0, blockedUntil: 0,
  url: (la, lo) => `https://api.adsb.lol/v2/point/${la}/${lo}/${ADSB_MAX_DIST}`,
  pick: j => j?.ac || [],
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Aircraft for one region, [] for a healthy empty answer, null if the feed failed or refused. */
async function fetchRegion(src: Source, r: Region): Promise<any[] | null> {
  try {
    const res = await fetch(src.url(r.lat, r.lon), {
      headers: { 'User-Agent': FLIGHT_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (res.status === 403 || res.status === 429) {
      src.blockedUntil = Date.now() + BACKOFF_MS;
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) { await res.body?.cancel(); return null; }
    return src.pick(await res.json());
  } catch {
    return null;
  }
}

// ── Aircraft memory ─────────────────────────────────────────────────────────
// Lives as long as the warm server instance. Regions not reached in a sweep
// keep their last aircraft until they go stale.
const FLIGHTS = new Map<string, { ac: any; ts: number }>();
const FLIGHT_STALE_MS = 6 * 60 * 1000;
const MAX_EXTRAPOLATE_S = 300;
let sweepCursor = 0;
let lolOffUntil = 0;

function ingest(raw: any[]): number {
  const ts = Date.now();
  let n = 0;
  for (const ac of raw) {
    const hex = (ac?.hex || '').toLowerCase().trim();
    if (!hex || ac.lat == null || ac.lon == null) continue;
    FLIGHTS.set(hex, { ac, ts });
    n++;
  }
  return n;
}

// Sweeps as many regions as fit before the deadline. adsb.fi and adsb.lol each
// run their own paced worker over a shared queue. adsb.lol has been seen
// answering 200 with no aircraft, so an empty answer from it is handed to
// adsb.fi to confirm, and three empty answers in a row over land switch it off
// for ten minutes.
async function sweep(deadline: number) {
  const n = REGIONS.length;
  const start = sweepCursor % n;
  const queue = REGIONS.slice(start).concat(REGIONS.slice(0, start));
  const retry: Region[] = [];
  const retried = new Set<Region>();
  const stats = { attempted: 0, fiAircraft: 0, lolAircraft: 0 };
  let lolActive = 0;

  const worker = async (src: Source) => {
    const isLol = src === LOL;
    let bad = 0;
    if (isLol) lolActive++;
    try {
      while (Date.now() < deadline && Date.now() >= src.blockedUntil) {
        let region = isLol ? undefined : retry.shift();
        if (!region) {
          region = queue.shift();
          if (region) stats.attempted++;
        }
        if (!region) {
          if (!isLol && lolActive > 0) { await sleep(200); continue; }
          break;
        }
        const wait = src.nextAt - Date.now();
        if (wait > 0) await sleep(wait);
        src.nextAt = Date.now() + src.gapMs;

        const ac = await fetchRegion(src, region);
        if (ac && ac.length) {
          const got = ingest(ac);
          if (isLol) stats.lolAircraft += got; else stats.fiAircraft += got;
          bad = 0;
        } else if (isLol) {
          if (!retried.has(region)) { retried.add(region); retry.push(region); }
          if (!region.ocean && ++bad >= 3) { lolOffUntil = Date.now() + 10 * 60 * 1000; break; }
        }
      }
    } finally {
      if (isLol) lolActive--;
    }
  };

  const workers = [worker(FI)];
  if (Date.now() >= lolOffUntil) workers.push(worker(LOL));
  await Promise.all(workers);

  sweepCursor = (start + stats.attempted) % n;
  return stats;
}

/** Worldwide military aircraft, from adsb.fi's dedicated feed. */
async function fetchMilitary(): Promise<number> {
  if (Date.now() < FI.blockedUntil) return 0;
  const wait = FI.nextAt - Date.now();
  if (wait > 0) await sleep(wait);
  FI.nextAt = Date.now() + FI.gapMs;
  try {
    const res = await fetch(`${ADSBFI_BASE}/mil`, {
      headers: { 'User-Agent': FLIGHT_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    });
    if (res.status === 403 || res.status === 429) { FI.blockedUntil = Date.now() + BACKOFF_MS; await res.body?.cancel(); return 0; }
    if (!res.ok) { await res.body?.cancel(); return 0; }
    const data = await res.json();
    return ingest(data.ac || []);
  } catch (e) {
    console.warn('[flights] adsb.fi mil feed failed:', e);
    return 0;
  }
}

/** Moves an aircraft forward along its heading by the age of its last position. */
function ageAircraft(ac: any, ts: number, now: number): any {
  const seen = typeof ac.seen_pos === 'number' ? ac.seen_pos : 0;
  // A plane coming in to land must not be carried on past the runway.
  const landing = typeof ac.alt_baro === 'number' && ac.alt_baro < 10_000 && ac.baro_rate < -300;
  const dt = Math.min(landing ? 45 : MAX_EXTRAPOLATE_S, (now - ts) / 1000 + seen);
  const gs = ac.gs;
  if (dt < 2 || typeof gs !== 'number' || gs < 40 || typeof ac.track !== 'number' || ac.alt_baro === 'ground') return ac;
  const dist = gs * 0.514444 * dt;                      // metres
  const brg = (ac.track * Math.PI) / 180;
  const R = 6371008.8;
  const lat = Math.max(-85, Math.min(85, ac.lat + ((dist * Math.cos(brg)) / R) * (180 / Math.PI)));
  const cosLat = Math.max(0.05, Math.cos((ac.lat * Math.PI) / 180));
  let lon = ac.lon + ((dist * Math.sin(brg)) / (R * cosLat)) * (180 / Math.PI);
  if (lon > 180) lon -= 360; else if (lon < -180) lon += 360;
  return { ...ac, lat, lon };
}

function classifyFlight(f: any) {
  const modelUpper = (f.t || '').toUpperCase();
  const flightStr = (f.flight || '').trim().toUpperCase();
  const dbFlags = (f.dbFlags || 0);

  if (modelUpper === 'TWR') return null;

  const lat = f.lat;
  const lon = f.lon;
  if (lat == null || lon == null) return null;

  const callsign = flightStr || f.hex || 'UNKNOWN';
  const altRaw = f.alt_baro;
  const altMeters = typeof altRaw === 'number' ? altRaw * 0.3048 : 0;
  const speedKnots = typeof f.gs === 'number' ? Math.round(f.gs * 10) / 10 : null;
  const heading = f.track || 0;
  const isHeli = HELI_TYPES.has(modelUpper) || f.category_os === 8;
  // The feeds send the word 'ground'. A very low number at taxi speed means the same.
  const isGrounded = altRaw === 'ground' || (typeof altRaw === 'number' && altRaw < 100 && (speedKnots ?? 0) < 80);
  const rate = typeof f.baro_rate === 'number' ? f.baro_rate : f.geom_rate;

  const isOsMilitary = f.category_os === 14;
  const isOsHighPerf = f.category_os === 7;
  const isOsLight = f.category_os === 2;
  // Large / high-vortex large / heavy — airline or cargo metal by weight alone.
  const isOsHeavy = f.category_os === 4 || f.category_os === 5 || f.category_os === 6;

  const airlineMatch = AIRLINE_CODE_RE.exec(callsign);
  const airlineCode = airlineMatch ? airlineMatch[1] : '';

  const isGaCallsign = !airlineCode && CALLSIGN_RE.test(flightStr);
  const cruisesLikeAJet =
    altMeters > JET_CRUISE_ALT_M && (speedKnots ?? 0) > JET_CRUISE_KTS;

  let category: 'commercial' | 'private' | 'jet' | 'military' = 'commercial';
  if (isOsMilitary || dbFlags & 1 || MILITARY_INDICATORS.has(modelUpper) || (f.flight || '').match(/^(RCH|KING|DUKE|EVAC|JAKE|REACH|CONVOY)\d/i)) {
    category = 'military';
  } else if (AIRLINER_TYPES.has(modelUpper) || isOsHeavy) {
    category = 'commercial';
  } else if (
    BIZJET_OPERATORS.has(airlineCode) ||
    PRIVATE_JET_TYPES.has(modelUpper) ||
    isOsHighPerf ||
    (isGaCallsign && cruisesLikeAJet)
  ) {
    category = 'jet';
  } else if (isGaCallsign || isOsLight) {
    category = 'private';
  }

  return {
    callsign,
    lat: Math.round(lat * 100000) / 100000,
    lng: Math.round(lon * 100000) / 100000,
    alt: Math.round(altMeters),
    heading: Math.round(heading),
    speed_knots: speedKnots,
    model: f.t || 'Unknown',
    icao24: f.hex || '',
    registration: f.r || 'N/A',
    squawk: f.squawk || '',
    airline_code: airlineCode,
    aircraft_category: isHeli ? 'heli' : 'plane',
    category,
    grounded: isGrounded,
    vertical_rate: typeof rate === 'number' ? rate : null,
    nac_p: f.nac_p,
    type: 'flight',
  };
}

let cachedData: any = null;
let lastFetchTime = 0;
// A minute between sweeps keeps the load on the free feeds modest; the
// positions are advanced to "now" on every response, so the map stays current.
const CACHE_TTL = 60000;
const SWEEP_BUDGET_MS = 46000; // 60 s limit minus a request in flight and classification
let fetchPromise: Promise<any> | null = null;

// ── The area in view ─────────────────────────────────────────────────────────
// One small request for where a viewer is zoomed in, so planes at an airport move every few seconds.
const NEAR_DIST_NM = 80;
const NEAR_TTL = 8000;
const near = new Map<string, { at: number; data: Promise<any> }>();

async function fetchNear(lat: number, lon: number) {
  for (const [src, url] of [
    [FI, `${ADSBFI_BASE}/lat/${lat}/lon/${lon}/dist/${NEAR_DIST_NM}`],
    [LOL, `https://api.adsb.lol/v2/point/${lat}/${lon}/${NEAR_DIST_NM}`],
  ] as const) {
    // Shares the feed's one-a-second pace with the worldwide sweep.
    const slot = Math.max(Date.now(), src.nextAt);
    if (Date.now() < src.blockedUntil || slot - Date.now() > 3000) continue;
    src.nextAt = slot + src.gapMs;
    await sleep(slot - Date.now());
    const raw = await fetchRegion({ ...src, url: () => url }, { lat, lon });
    if (!raw?.length) continue;
    ingest(raw);
    const now = Date.now();
    const out: Record<string, any[]> = { commercial: [], private: [], jet: [], military: [] };
    for (const ac of raw) {
      const rec = FLIGHTS.get((ac?.hex || '').toLowerCase().trim());
      const flight = rec && classifyFlight(ageAircraft(rec.ac, rec.ts, now));
      if (flight) out[flight.category]!.push(flight);
    }
    return {
      commercial_flights: out.commercial,
      private_flights: out.private,
      private_jets: out.jet,
      military_flights: out.military,
      total: raw.length,
      timestamp: new Date(now).toISOString(),
    };
  }
  return null;
}

async function nearResponse(lat: number, lon: number) {
  const key = `${lat},${lon}`;
  const now = Date.now();
  for (const [k, v] of near) if (now - v.at >= NEAR_TTL) near.delete(k);
  let hit = near.get(key);
  if (!hit) near.set(key, (hit = { at: now, data: fetchNear(lat, lon) }));
  const data = await hit.data;
  return Response.json(data ?? { total: 0 }, {
    headers: { 'Cache-Control': data ? 'public, s-maxage=8' : 'no-store, max-age=0' },
  });
}

export async function GET(request?: Request) {
  const query = new URL(request?.url ?? '/', 'http://localhost').searchParams;
  if (query.has('lat') || query.has('lon')) {
    const lat = Number(query.get('lat') ?? NaN), lon = Number(query.get('lon') ?? NaN);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return Response.json({ error: 'bad_position' }, { status: 400 });
    return nearResponse(lat, lon);
  }

  const now = Date.now();

  if (cachedData && now - lastFetchTime < CACHE_TTL) {
    return Response.json(cachedData, {
      headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30' },
    });
  }

  if (fetchPromise) {
    try {
      const data = await fetchPromise;
      return Response.json(data, {
        headers: { 'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30' },
      });
    } catch {
      return Response.json({ error: 'Failed to fetch flight data' }, { status: 500 });
    }
  }

  const JAMMING_NACAP_THRESHOLD = 4;

  fetchPromise = (async () => {
    const startedAt = Date.now();
    const milCount = await fetchMilitary();
    const stats = await sweep(startedAt + SWEEP_BUDGET_MS);

    // Forget aircraft not seen for a while.
    const nowPrune = Date.now();
    for (const [hex, rec] of FLIGHTS) {
      if (rec.ts < nowPrune - FLIGHT_STALE_MS) FLIGHTS.delete(hex);
    }

    if (FLIGHTS.size === 0) {
      console.error('[flights] adsb.fi and adsb.lol returned no aircraft — both feeds may be down or refusing this IP');
    }

    // ── Classify ──────────────────────────────────────────────────────────────
    const commercial: any[] = [];
    const privateFl: any[] = [];
    const jets: any[] = [];
    const military: any[] = [];
    const gpsJamming: any[] = [];

    const nowMs = Date.now();
    for (const { ac, ts } of FLIGHTS.values()) {
      const flight = classifyFlight(ageAircraft(ac, ts, nowMs));
      if (!flight) continue;

      if (typeof flight.nac_p === 'number' && flight.nac_p <= JAMMING_NACAP_THRESHOLD && !flight.grounded) {
        gpsJamming.push({ lat: flight.lat, lng: flight.lng, nac_p: flight.nac_p, callsign: flight.callsign });
      }

      switch (flight.category) {
        case 'military': military.push(flight); break;
        case 'jet':      jets.push(flight);     break;
        case 'private':  privateFl.push(flight); break;
        default:         commercial.push(flight);
      }
    }

    return {
      commercial_flights: commercial,
      private_flights:    privateFl,
      private_jets:       jets,
      military_flights:   military,
      gps_jamming:        aggregateJamming(gpsJamming, JAMMING_NACAP_THRESHOLD),
      total:              FLIGHTS.size,
      source:             'regional',
      // Per-feed counts so a provider that starts answering 200 with no aircraft
      // is visible in the payload rather than silently emptying the map. The
      // opensky_* keys are kept (empty) so existing readers of this payload
      // do not break; OpenSky is no longer used.
      providers: {
        adsbfi_mil:       milCount,
        adsbfi_regional:  stats.fiAircraft,
        adsblol_regional: stats.lolAircraft,
        regions_swept:    stats.attempted,
        regions_total:    REGIONS.length,
        adsblol_enabled:  Date.now() >= lolOffUntil,
        opensky:          0,
        opensky_auth:     false,
        opensky_age_s:    null,
      },
      timestamp:          new Date().toISOString(),
    };
  })();

  try {
    const data = await fetchPromise;
    cachedData = data;
    lastFetchTime = Date.now();
    fetchPromise = null;
    return Response.json(data, {
      headers: {
        'Cache-Control': data.total < 100 ? 'no-store, max-age=0' : 'public, s-maxage=15, stale-while-revalidate=30',
      },
    });
  } catch (error) {
    console.error('[flights] Flight fetch error:', error);
    fetchPromise = null;
    // Stale-cache fallback: return last known good data instead of blank map
    if (cachedData) {
      console.warn('[flights] Returning stale flight cache as fallback');
      return Response.json({ ...cachedData, source: (cachedData.source || 'unknown') + '+stale' }, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }
    return Response.json({ error: 'Failed to fetch flight data' }, { status: 500 });
  }
}

function aggregateJamming(points: any[], threshold: number) {
  if (points.length === 0) return [];
  const grid = new Map<string, { lat: number; lng: number; count: number; total_nac_p: number }>();
  const GRID_SIZE = 2;

  for (const p of points) {
    const gLat = Math.floor(p.lat / GRID_SIZE) * GRID_SIZE;
    const gLng = Math.floor(p.lng / GRID_SIZE) * GRID_SIZE;
    const key = `${gLat},${gLng}`;
    if (!grid.has(key)) grid.set(key, { lat: gLat + GRID_SIZE / 2, lng: gLng + GRID_SIZE / 2, count: 0, total_nac_p: 0 });
    const cell = grid.get(key)!;
    cell.count++;
    cell.total_nac_p += p.nac_p;
  }

  return Array.from(grid.values())
    .filter(z => z.count >= 3)
    .map(z => ({
      lat: z.lat,
      lng: z.lng,
      severity: Math.round((1 - (z.total_nac_p / z.count) / threshold) * 100),
      count: z.count,
    }));
}
