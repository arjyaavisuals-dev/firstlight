// Where a flight is going: the origin and destination airports for a callsign.
// Ported from Aegis Martin (src/app/api/flight-route/route.ts), MIT License.
// Runs as a Vercel function at /api/flight-route?callsign=UAL123&icao24=a1b2c3&lat=..&lng=..&speed=..
//
// Keyless. Three free sources are asked at once and the first usable answer wins:
//   1. ADSBDB        callsign -> route
//   2. HexDB         callsign -> route
//   3. airplanes.live  hex or callsign -> aircraft record, sometimes with a route
//
// Etiquette: these are free community services, so requests carry an honest
// User-Agent and a source that answers 429 is left alone for three minutes.
// (Aegis Martin rotates browser user agents here; firstlight does not.)
//
// Schedule data is keyed by callsign, and a callsign is reused for several legs of an
// aircraft's day, so an answer is checked against where the plane actually is and thrown
// away when it is nowhere near either end.

import { lookupAirport, lookupAirportAsync, type Airport } from './_airports.js';
import { estimateTimes, haversineKm, plausible } from './_route-math.js';

const UA = 'firstlight/1.0 (+https://github.com/arjyaavisuals-dev/firstlight)';
const FETCH_TIMEOUT_MS = 4000;
const HIT_TTL_MS = 30 * 60 * 1000;
const MISS_TTL_MS = 2 * 60 * 1000;
const COOLDOWN_MS = 3 * 60 * 1000;
const MAX_CACHE = 500;

type Pair = { origin: Airport; destination: Airport };
type Cached = { found: false } | ({ found: true; source: string } & Pair & { totalDistanceKm: number });

const cache = new Map<string, { data: Cached; at: number }>();
const cooldowns = new Map<string, number>();

const cooledDown = (src: string) => (cooldowns.get(src) ?? 0) > Date.now();

async function get(src: string, url: string): Promise<any> {
  if (cooledDown(src)) throw new Error(`${src} cooling down`);
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 429) {
    cooldowns.set(src, Date.now() + COOLDOWN_MS);
    await res.body?.cancel();
    throw new Error(`${src} 429`);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`${src} ${res.status}`);
  }
  return res.json();
}

// ── Airports ─────────────────────────────────────────────────────────────────

function fromSource(code: string, a: any): Airport | null {
  const lat = parseFloat(a?.latitude);
  const lng = parseFloat(a?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    iata: a.iata_code || '',
    icao: a.icao_code || code,
    name: a.name || code,
    city: a.municipality || '',
    country: a.country_iso_name || '',
    lat,
    lng,
  };
}

/** Both airports for a pair of codes; the source's own coordinates are the last resort. */
async function resolve(oCode?: string | null, dCode?: string | null, oSrc?: any, dSrc?: any): Promise<Pair | null> {
  if (!oCode || !dCode || oCode === dCode) return null;
  const origin = lookupAirport(oCode) || (await lookupAirportAsync(oCode)) || fromSource(oCode, oSrc);
  const destination = lookupAirport(dCode) || (await lookupAirportAsync(dCode)) || fromSource(dCode, dSrc);
  if (!origin || !destination) return null;
  if (![origin.lat, origin.lng, destination.lat, destination.lng].every(Number.isFinite)) return null;
  if (origin.lat === destination.lat && origin.lng === destination.lng) return null;
  return { origin, destination };
}

// ── Sources ──────────────────────────────────────────────────────────────────

async function fromAdsbdb(callsign: string): Promise<Pair> {
  const data = await get('adsbdb', `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`);
  const r = data?.response?.flightroute;
  if (!r?.origin || !r?.destination) throw new Error('adsbdb: no route');
  const pair = await resolve(
    r.origin.icao_code || r.origin.iata_code,
    r.destination.icao_code || r.destination.iata_code,
    r.origin,
    r.destination,
  );
  if (!pair) throw new Error('adsbdb: unresolved');
  return pair;
}

async function fromHexdb(callsign: string): Promise<Pair> {
  const data = await get('hexdb', `https://hexdb.io/api/v1/route/callsign/${encodeURIComponent(callsign)}`);
  let o: string | undefined;
  let d: string | undefined;
  if (typeof data?.route === 'string' && data.route.includes('-')) {
    const parts = data.route.split('-');
    o = parts[0]?.trim();
    d = parts[parts.length - 1]?.trim();
  } else if (data?.origin && data?.destination) {
    o = data.origin;
    d = data.destination;
  }
  const pair = await resolve(o, d);
  if (!pair) throw new Error('hexdb: unresolved');
  return pair;
}

async function fromAirplanesLive(icao24: string, callsign: string): Promise<Pair> {
  const url = icao24
    ? `https://api.airplanes.live/v2/hex/${encodeURIComponent(icao24)}`
    : `https://api.airplanes.live/v2/callsign/${encodeURIComponent(callsign)}`;
  const ac = (await get('airplaneslive', url))?.ac?.[0];
  if (!ac) throw new Error('airplaneslive: no aircraft');

  let o: string | undefined;
  let d: string | undefined;
  let oSrc: any;
  let dSrc: any;
  const box = (a: any) =>
    a?.lat && a?.lon
      ? { latitude: a.lat, longitude: a.lon, name: a.name, municipality: a.city, country_iso_name: a.country, iata_code: a.iata || '', icao_code: a.icao }
      : undefined;

  if (ac.oDB?.icao && ac.dDB?.icao) {
    o = ac.oDB.icao;
    d = ac.dDB.icao;
    oSrc = box(ac.oDB);
    dSrc = box(ac.dDB);
  } else if (ac.from && ac.to) {
    o = ac.from;
    d = ac.to;
  } else if (typeof ac.route === 'string' && ac.route.includes('-')) {
    const parts = ac.route.split('-');
    o = parts[0]?.trim();
    d = parts[parts.length - 1]?.trim();
  }
  const pair = await resolve(o, d, oSrc, dSrc);
  if (!pair) throw new Error('airplaneslive: unresolved');
  return pair;
}

// ── Handler ──────────────────────────────────────────────────────────────────

const brief = (a: Airport) => ({ iata: a.iata, icao: a.icao, name: a.name, city: a.city, country: a.country, lat: a.lat, lng: a.lng });
const headers = (s: number) => ({ 'Cache-Control': `public, s-maxage=${s}, stale-while-revalidate=${s * 2}` });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const callsign = (q.get('callsign') || '').replace(/\s+/g, '').toUpperCase();
  const icao24 = (q.get('icao24') || '').trim().toLowerCase();
  const lat = parseFloat(q.get('lat') || '');
  const lng = parseFloat(q.get('lng') || '');
  const speed = parseFloat(q.get('speed') || '') || null;
  const here = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) ? { lat, lng } : null;

  if (!callsign) return Response.json({ error: 'callsign required' }, { status: 400 });

  const answer = (c: Cached) => {
    if (!c.found) return Response.json({ found: false, callsign, icao24 }, { headers: headers(60) });
    // The cached route is the same for everyone; where the plane is along it is not.
    const times = here
      ? estimateTimes(c.origin, c.destination, here, speed)
      : { progress: 0, departureTime: null, arrivalTime: null };
    return Response.json(
      {
        found: true,
        callsign,
        icao24,
        source: c.source,
        origin: brief(c.origin),
        destination: brief(c.destination),
        totalDistanceKm: c.totalDistanceKm,
        ...times,
      },
      { headers: headers(120) },
    );
  };

  const hit = cache.get(callsign);
  if (hit && Date.now() - hit.at < (hit.data.found ? HIT_TTL_MS : MISS_TTL_MS)) {
    // Another plane may share the callsign, so a cached route is checked against this one's position too.
    if (!hit.data.found || !here || plausible(hit.data, here.lat, here.lng)) return answer(hit.data);
  }

  let found: (Pair & { source: string }) | null = null;
  try {
    const r = await Promise.any([
      fromAdsbdb(callsign).then(p => ({ ...p, source: 'adsbdb' })),
      fromHexdb(callsign).then(p => ({ ...p, source: 'hexdb' })),
      fromAirplanesLive(icao24, callsign).then(p => ({ ...p, source: 'airplanes.live' })),
    ]);
    found = r;
  } catch {
    // every source failed
  }

  if (found && here && !plausible(found, here.lat, here.lng)) found = null;

  const data: Cached = found
    ? {
        found: true,
        source: found.source,
        origin: found.origin,
        destination: found.destination,
        totalDistanceKm: Math.round(haversineKm(found.origin.lat, found.origin.lng, found.destination.lat, found.destination.lng)),
      }
    : { found: false };
  cache.set(callsign, { data, at: Date.now() });
  if (cache.size > MAX_CACHE) {
    const stale = Date.now() - HIT_TTL_MS * 2;
    for (const [k, v] of cache) if (v.at < stale) cache.delete(k);
    // Entries all younger than that still can't grow without limit.
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
  }
  return answer(data);
}
