// The stations for the World radio layer: popular geolocated internet radio stations
// from the Radio Browser directory (no key). Ported from Aegis Martin (MIT License):
// src/app/api/explore/radio/route.ts and radioFeatures in src/lib/explore.ts.

const MIRRORS = ['de1', 'de2', 'nl1'];
const QUERY = 'has_geo_info=true&hidebroken=true&is_https=true&order=clickcount&reverse=true&limit=4000';

type Point = {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: Record<string, string>;
};

const text = (v: unknown, max = 160): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function point(lng: unknown, lat: unknown): [number, number] | null {
  if (lng === null || lat === null || lng === '' || lat === '') return null;
  const x = Number(lng);
  const y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90 || (x === 0 && y === 0)) return null;
  return [x, y];
}

/** Stations a browser on an https page can play directly. */
function radioFeatures(body: unknown): Point[] {
  if (!Array.isArray(body)) return [];
  const out: Point[] = [];
  for (const s of body) {
    const at = point(s?.geo_long, s?.geo_lat);
    const url = text(s?.url_resolved, 500);
    // HLS needs a player of its own; plain http would be blocked on an https page.
    if (!at || !url.startsWith('https://') || s.hls) continue;
    out.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: at },
      properties: {
        id: text(s.stationuuid, 40),
        name: text(s.name, 80) || 'Unnamed station',
        url,
        country: text(s.country, 60),
        tags: text(s.tags, 80).split(',').slice(0, 3).join(', '),
      },
    });
  }
  return out;
}

export async function GET() {
  for (const mirror of MIRRORS) {
    try {
      const res = await fetch(`https://${mirror}.api.radio-browser.info/json/stations/search?${QUERY}`, {
        headers: { 'User-Agent': 'FirstLight/1.0' },
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`Radio Browser ${res.status}`);
      const features = radioFeatures(await res.json());
      if (!features.length) throw new Error('No stations returned');
      return Response.json(
        { type: 'FeatureCollection', features },
        { headers: { 'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=86400' } },
      );
    } catch (error) {
      console.warn(`[radio] (${mirror})`, error);
    }
  }
  return Response.json({ error: 'Radio directory unavailable' }, { status: 502 });
}
