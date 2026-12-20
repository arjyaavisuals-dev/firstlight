// The stations for the World radio layer: popular geolocated internet radio stations
// from the Radio Browser directory (no key). Ported from Aegis Martin (MIT License):
// src/app/api/explore/radio/route.ts and radioFeatures in src/lib/explore.ts.

// Radio Browser retires and adds mirrors, so the list is asked for first; these are only a fallback.
const FALLBACK = ['all.api.radio-browser.info', 'de2.api.radio-browser.info', 'fi1.api.radio-browser.info', 'at1.api.radio-browser.info'];
const QUERY = 'has_geo_info=true&hidebroken=true&is_https=true&order=clickcount&reverse=true&limit=4000';

async function servers(): Promise<string[]> {
  try {
    const res = await fetch('https://all.api.radio-browser.info/json/servers', { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
    if (!res.ok) throw new Error(`servers ${res.status}`);
    const names = ((await res.json()) as { name?: unknown }[])
      .map(s => (typeof s?.name === 'string' ? s.name : ''))
      .filter(name => /^[a-z0-9.-]+\.radio-browser\.info$/i.test(name));
    if (names.length) return [...names.sort(() => Math.random() - 0.5), ...FALLBACK];
  } catch (error) {
    console.warn('[radio] server list', error);
  }
  return FALLBACK;
}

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
        // What the player's display shows: the codec, and the bit rate in kbps (0 when unknown).
        codec: text(s.codec, 12).toLowerCase(),
        bitrate: String(Math.max(0, Math.round(Number(s.bitrate) || 0))),
      },
    });
  }
  return out;
}

export async function GET() {
  const failures: string[] = [];
  for (const host of (await servers()).slice(0, 5)) {
    try {
      const res = await fetch(`https://${host}/json/stations/search?${QUERY}`, {
        headers: { 'User-Agent': 'FirstLight/1.0' },
        signal: AbortSignal.timeout(12_000),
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
      failures.push(`${host}: ${error}`);
      console.warn(`[radio] (${host})`, error);
    }
  }
  return Response.json({ error: 'Radio directory unavailable', detail: failures }, { status: 502 });
}
