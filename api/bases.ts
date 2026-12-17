// The military bases for the Military bases layer: the Department of Defense's
// Military Installations, Ranges, and Training Areas (MIRTA), as the USDOT
// Bureau of Transportation Statistics publishes it in the National
// Transportation Atlas Database. A public ArcGIS feature service, no key.
//
// This pages through every site boundary, thins the outlines, keeps four short
// properties and caches the result for a day: the data changes about once a year.

const LAYER = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NTAD_Military_Bases/FeatureServer/0';
const FIELDS = 'featureName,siteName,siteReportingComponent,stateNameCode,countryName,isJointBase';
const PAGE = 1000;
const MAX_PAGES = 20;
const TTL_MS = 24 * 60 * 60 * 1000;

type Feature = { type: 'Feature'; geometry: { type: string; coordinates: unknown } | null; properties: Record<string, unknown> | null };
type Body = { type: 'FeatureCollection'; features: Feature[] };

let cached: { body: Body; expiresAt: number } | null = null;
let pending: Promise<Body> | null = null;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Every feature of the layer, a page at a time. */
async function queryAll(): Promise<Feature[]> {
  const out: Feature[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({
      where: '1=1',
      outFields: FIELDS,
      returnGeometry: 'true',
      outSR: '4326',
      // About 100 m: sharp enough up close, small enough to send.
      maxAllowableOffset: '0.001',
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
    .filter(f => f.geometry)
    .map((f): Feature => {
      const p = f.properties ?? {};
      return {
        type: 'Feature',
        geometry: f.geometry,
        // n name, c military component, s state or country, j joint base
        properties: {
          n: text(p.featureName) || text(p.siteName),
          c: text(p.siteReportingComponent),
          s: text(p.stateNameCode) || text(p.countryName),
          j: text(p.isJointBase).toLowerCase() === 'yes' ? 1 : 0,
        },
      };
    });
  if (!features.length) throw new Error('no military bases');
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
      console.warn('[bases]', e);
      if (!cached) return Response.json({ error: 'Military bases unavailable' }, { status: 502 });
    }
  }
  return Response.json(cached.body, {
    headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' },
  });
}
