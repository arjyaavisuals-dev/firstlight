// Live Muni vehicle positions from 511.org. Needs the FIVE11_API_KEY environment variable.
// 511 allows 60 requests an hour per key, so one answer is kept for 65 seconds and shared.
import { muniUrl, parseMuni, type Vehicle } from './_muni-parse.js';

const TTL_MS = 65_000;


let cached: { body: Vehicle[]; at: number } | null = null;
let triedAt = 0;
let pending: Promise<Vehicle[]> | null = null;

async function build(key: string): Promise<Vehicle[]> {
  const res = await fetch(muniUrl(key), { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`511.org ${res.status}`);
  return parseMuni(await res.text());
}

export async function GET() {
  const key = process.env.FIVE11_API_KEY;
  if (!key) return Response.json({ error: 'FIVE11_API_KEY is not set' }, { status: 503 });
  if (pending || Date.now() - triedAt > TTL_MS) {
    try {
      if (!pending) {
        triedAt = Date.now();
        pending = build(key).finally(() => {
          pending = null;
        });
      }
      cached = { body: await pending, at: Date.now() };
    } catch (e) {
      console.warn('[muni]', e);
    }
  }
  if (!cached) return Response.json({ error: 'Muni positions unavailable' }, { status: 502 });
  return Response.json(cached, { headers: { 'Cache-Control': 'public, s-maxage=65' } });
}
