// The sites for the Former defense sites layer: the U.S. Army Corps of
// Engineers' Formerly Used Defense Sites (FUDS), property points. A public
// ArcGIS feature service, no key.
//
// This pages through every property, keeps five short properties and caches the
// result for a day: the inventory is updated about once a year.

const LAYER = 'https://services7.arcgis.com/n1YM8pTrFmm7L4hs/ArcGIS/rest/services/FUDS_Data/FeatureServer/1';
const FIELDS = 'FEATURENAME,STATE,STATUS,CLOSESTCITY,USACEDISTRICT';
const PAGE = 1000;
const MAX_PAGES = 40;
const TTL_MS = 24 * 60 * 60 * 1000;

type Feature = { type: 'Feature'; geometry: { type: string; coordinates: unknown } | null; properties: Record<string, unknown> | null };
type Body = { type: 'FeatureCollection'; features: Feature[] };

let cached: { body: Body; expiresAt: number } | null = null;
let pending: Promise<Body> | null = null;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** 1: the property has projects. 2: all its projects are at site closeout. 0: it has none. */
function statusOf(status: string): number {
  const s = status.toLowerCase();
  if (s.includes('closeout')) return 2;
  if (s.includes('without')) return 0;
  return s.includes('with') ? 1 : 0;
}

/** Every feature of the layer, a page at a time. */
async function queryAll(): Promise<Feature[]> {
  const out: Feature[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({
      where: '1=1',
      outFields: FIELDS,
      returnGeometry: 'true',
      outSR: '4326',
      geometryPrecision: '4',
      orderByFields: 'OBJECTID',
      resultOffset: String(out.length),
      resultRecordCount: String(PAGE),
      f: 'geojson',
    });
    const res = await fetch(`${LAYER}/query?${query}`, { signal: AbortSignal.timeout(20_000), cache: 'no-store' });
    if (!res.ok) throw new Error(`ArcGIS ${res.status}`);
    const body = await res.json();
    if (body?.error) throw new Error(`ArcGIS: ${body.error.message ?? body.error.code}`);
    const features: Feature[] = Array.isArray(body?.features) ? body.features : [];
    out.push(...features);
    if (!features.length || (features.length < PAGE && !body.exceededTransferLimit)) break;
  }
  return out;
}

async function build(): Promise<Body> {
  const features = (await queryAll())
    .filter(f => f.geometry?.type === 'Point')
    .map((f): Feature => {
      const p = f.properties ?? {};
      return {
        type: 'Feature',
        geometry: f.geometry,
        // n name, s state, c closest city, d USACE district, t status (see statusOf)
        properties: {
          n: text(p.FEATURENAME),
          s: text(p.STATE),
          c: text(p.CLOSESTCITY),
          d: text(p.USACEDISTRICT),
          t: statusOf(text(p.STATUS)),
        },
      };
    });
  if (!features.length) throw new Error('no defense sites');
  return { type: 'FeatureCollection', features };
}

export async function GET() {
  if (!cached || Date.now() > cached.expiresAt) {
    try {
      pending ??= build().finally(() => {
        pending = null;
      });
      cached = { body: await pending, expiresAt: Date.now() + TTL_MS };
    } catch (e) {
      console.warn('[fuds]', e);
      if (!cached) return Response.json({ error: 'Defense sites unavailable' }, { status: 502 });
    }
  }
  return Response.json(cached.body, {
    headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' },
  });
}
