// The International Space Station's position, from wheretheiss.at.
//
// Two samples ten seconds apart give the direction of travel. The page then flies the station
// on its own between refreshes, so this answers rarely and is cached for a minute.
const ID = 25544;
const TTL_MS = 60_000;
const GAP_S = 10;

type Sample = { latitude: number; longitude: number; altitude: number; velocity: number; timestamp: number };
type Body = { lat: number; lon: number; altKm: number; velKmh: number; heading: number; t: number };

let cached: { body: Body; expiresAt: number } | null = null;
let pending: Promise<Body> | null = null;

const rad = (d: number) => (d * Math.PI) / 180;

/** The compass bearing, degrees, from the first point to the second. */
function bearing(a: Sample, b: Sample): number {
  const p1 = rad(a.latitude);
  const p2 = rad(b.latitude);
  const dl = rad(b.longitude - a.longitude);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

async function build(): Promise<Body> {
  const now = Math.floor(Date.now() / 1000);
  const url = `https://api.wheretheiss.at/v1/satellites/${ID}/positions?units=kilometers&timestamps=${now - GAP_S},${now}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`wheretheiss.at ${res.status}`);
  const rows = (await res.json()) as Sample[];
  const [a, b] = rows;
  if (!a || !b || ![b.latitude, b.longitude, b.altitude, b.velocity, b.timestamp, a.latitude, a.longitude].every(Number.isFinite)) {
    throw new Error('bad ISS reply');
  }
  return { lat: b.latitude, lon: b.longitude, altKm: b.altitude, velKmh: b.velocity, heading: bearing(a, b), t: b.timestamp * 1000 };
}

export async function GET() {
  if (!cached || Date.now() > cached.expiresAt) {
    try {
      pending ??= build().finally(() => {
        pending = null;
      });
      cached = { body: await pending, expiresAt: Date.now() + TTL_MS };
    } catch (e) {
      console.warn('[iss]', e);
      if (!cached) return Response.json({ error: 'ISS position unavailable' }, { status: 502 });
    }
  }
  return Response.json(cached.body, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } });
}
