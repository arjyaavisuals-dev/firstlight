// Madrid's live traffic: the city's roadside counters (Ayuntamiento de Madrid, Informo), refreshed
// about every 5 minutes. Keyless, but not readable by a browser on another site, so it comes through
// here (/api/madrid-traffic, by way of api/explore.ts). These are readings at fixed points, not vehicles.

/** [longitude, latitude, service level 0 (free) to 3 (blocked), load 0 to 100]. */
export type Sensor = [number, number, number, number];

const FEED = 'https://informo.madrid.es/informo/tmadrid/pm.xml';

/** UTM zone 30 north (ETRS89, which is WGS84 to well under a metre) to [lng, lat]. */
export function fromUtm30(x: number, y: number): [number, number] {
  const a = 6378137, f = 1 / 298.257223563, k = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const mu = y / k / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const p = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu);
  const s = Math.sin(p), c = Math.cos(p), t = Math.tan(p);
  const C = ep2 * c * c, T = t * t;
  const N = a / Math.sqrt(1 - e2 * s * s);
  const R = (a * (1 - e2)) / (1 - e2 * s * s) ** 1.5;
  const D = (x - 500000) / (N * k);
  const lat = p - ((N * t) / R) * (D ** 2 / 2 - ((5 + 3 * T + 10 * C - 4 * C ** 2 - 9 * ep2) * D ** 4) / 24 + ((61 + 90 * T + 298 * C + 45 * T ** 2 - 252 * ep2 - 3 * C ** 2) * D ** 6) / 720);
  const lng = (D - ((1 + 2 * T + C) * D ** 3) / 6 + ((5 - 2 * C + 28 * T - 3 * C ** 2 + 8 * ep2 + 24 * T ** 2) * D ** 5) / 120) / c;
  return [-3 + (lng * 180) / Math.PI, (lat * 180) / Math.PI];
}

export function parseSensors(xml: string): Sensor[] {
  const out: Sensor[] = [];
  for (const [, point] of xml.matchAll(/<pm>([\s\S]*?)<\/pm>/g)) {
    const text = (name: string) => point!.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]!.trim() ?? '';
    // Numbers are written the Spanish way, with a decimal comma.
    const number = (name: string) => (text(name) ? Number(text(name).replace(',', '.')) : NaN);
    const level = number('nivelServicio');
    const x = number('st_x'), y = number('st_y');
    // A counter that reports a fault, or no level, says nothing about its road.
    if (text('error') === 'S' || !(level >= 0 && level <= 3) || !(x > 0 && y > 0)) continue;
    const [lng, lat] = fromUtm30(x, y);
    const load = number('carga');
    out.push([Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5, level, load >= 0 ? Math.min(100, Math.round(load)) : 0]);
  }
  return out;
}

export async function madridTraffic(): Promise<Response> {
  const res = await fetch(FEED, { signal: AbortSignal.timeout(12_000), cache: 'no-store', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FirstLight/1.0)' } });
  if (!res.ok) throw new Error(`informo.madrid.es ${res.status}`);
  const items = parseSensors(await res.text());
  if (!items.length) throw new Error('Madrid traffic: no readings');
  return Response.json({ at: Date.now(), items }, { headers: { 'Cache-Control': 'public, s-maxage=240, stale-while-revalidate=300' } });
}
