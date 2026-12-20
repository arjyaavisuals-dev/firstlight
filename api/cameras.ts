// The US traffic cameras for the Traffic cameras layer, from three public
// sources, none of which needs a key (South Korea's are in cameras-korea.ts, so a
// slow Korean server never holds these up):
//   - Nevada DOT, the statewide list from nvroads.com
//   - Caltrans, the District 4 feed from its Commercial Wholesale Web Portal
//     (https://cwwp2.dot.ca.gov), kept to San Francisco cameras with a stream
//   - NYC DOT, the Manhattan cameras from webcams.nyctmc.org (snapshots only:
//     the city publishes no video stream)
//
// Video and snapshots load in the browser straight from each agency's servers.
// One source being down does not take the others with it.

const BASE = 'https://www.nvroads.com';
const PAGE = 100; // the server caps a response at 100 rows
const MAX_PAGES = 20;
const TTL_MS = 15 * 60 * 1000;
/** How long to keep a list that is missing a source, before asking again. */
const PARTIAL_TTL_MS = 60 * 1000;
const PACIFIC = 'America/Los_Angeles';
const NYC = 'https://webcams.nyctmc.org/api/cameras';
/** NYC DOT ids are UUIDs: they are hashed into this range. */
const NYC_ID = 100_000_000;
const CALTRANS = 'https://cwwp2.dot.ca.gov/data/d4/cctv/cctvStatusD04.json';
/** Keeps Caltrans ids clear of NDOT's, which are small numbers. */
const CALTRANS_ID = 10_000_000;

type Camera = { id: number; agency: string; tz: string; name: string; road: string; lat: number; lng: number; image?: string; video?: string };
type Row = {
  id?: unknown;
  roadway?: unknown;
  location?: unknown;
  latLng?: { geography?: { wellKnownText?: unknown } | null } | null;
  images?: {
    description?: unknown;
    imageUrl?: unknown;
    videoUrl?: unknown;
    blocked?: boolean;
    disabled?: boolean;
    videoDisabled?: boolean;
  }[] | null;
};

let cached: { body: Camera[]; expiresAt: number } | null = null;
let pending: Promise<{ body: Camera[]; ttl: number }> | null = null;

const text = (value: unknown): string => (typeof value === 'string' && value.trim() !== 'N/A' ? value.trim() : '');

function toCamera(row: Row): Camera | null {
  if (typeof row?.id !== 'number') return null;
  // A camera can list several images, and the stream is not always on the first.
  const usable = (row.images ?? []).filter(i => i && !i.blocked && !i.disabled);
  const img = usable.find(i => !i.videoDisabled && text(i.videoUrl).startsWith('https://')) ?? usable[0];
  if (!img) return null;

  const point = text(row.latLng?.geography?.wellKnownText).match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
  if (!point) return null;
  const lng = Number(point[1]);
  const lat = Number(point[2]);
  // Drops mis-geocoded rows.
  if (lat < 34.9 || lat > 42.1 || lng < -120.1 || lng > -113.9) return null;

  const path = text(img.imageUrl);
  const image = path.startsWith('/') && !path.startsWith('//') ? `${BASE}${path}` : undefined;
  const stream = text(img.videoUrl);
  const video = !img.videoDisabled && stream.startsWith('https://') ? stream : undefined;
  if (!image && !video) return null;

  const road = text(row.roadway);
  return {
    id: row.id,
    agency: 'Nevada DOT',
    tz: PACIFIC,
    name: text(img.description) || text(row.location) || road || `Camera ${row.id}`,
    road,
    lat,
    lng,
    image,
    video,
  };
}

async function page(start: number): Promise<{ rows: Row[]; total: number }> {
  const query = JSON.stringify({
    columns: [{ data: null, name: '' }, { name: 'sortOrder', s: true }, { name: 'roadway', s: true }, { data: 3, name: '' }],
    order: [{ column: 1, dir: 'asc' }],
    start,
    length: PAGE,
    search: { value: '' },
  });
  const res = await fetch(`${BASE}/List/GetData/Cameras?query=${encodeURIComponent(query)}&lang=en-US`, {
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
    headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`NDOT ${res.status}`);
  const data = await res.json();
  return { rows: Array.isArray(data?.data) ? data.data : [], total: Number(data?.recordsTotal) || 0 };
}

async function nevada(): Promise<Camera[]> {
  const first = await page(0);
  const starts: number[] = [];
  for (let s = PAGE; s < first.total && s < PAGE * MAX_PAGES; s += PAGE) starts.push(s);
  const rest = await Promise.allSettled(starts.map(page));
  const rows = [...first.rows, ...rest.flatMap(r => (r.status === 'fulfilled' ? r.value.rows : []))];
  const byId = new Map<number, Camera>();
  for (const row of rows) {
    const cam = toCamera(row);
    if (cam) byId.set(cam.id, cam);
  }
  if (!byId.size) throw new Error('NDOT: no cameras');
  return [...byId.values()];
}

type CaltransRow = {
  cctv?: {
    index?: unknown;
    inService?: unknown;
    location?: { locationName?: unknown; county?: unknown; route?: unknown; latitude?: unknown; longitude?: unknown };
    imageData?: { streamingVideoURL?: unknown; static?: { currentImageURL?: unknown } };
  };
};

/** The address, if it is https on a dot.ca.gov host. The feed says "Not Reported" for a missing one. */
function caltransUrl(value: unknown): string | undefined {
  try {
    const url = new URL(text(value));
    return url.protocol === 'https:' && url.hostname.endsWith('.dot.ca.gov') ? url.href : undefined;
  } catch {
    return undefined;
  }
}

async function sanFrancisco(): Promise<Camera[]> {
  const res = await fetch(CALTRANS, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`Caltrans ${res.status}`);
  const data = await res.json();
  const out: Camera[] = [];
  for (const { cctv } of (Array.isArray(data?.data) ? data.data : []) as CaltransRow[]) {
    const at = cctv?.location;
    if (!cctv || !at || text(at.county).toLowerCase() !== 'san francisco') continue;
    if (String(cctv.inService).toLowerCase() !== 'true') continue;
    const video = caltransUrl(cctv.imageData?.streamingVideoURL);
    const index = Number(cctv.index);
    const lat = Number(at.latitude);
    const lng = Number(at.longitude);
    if (!video || !Number.isInteger(index) || !(lat > 37.6 && lat < 37.95 && lng > -123.1 && lng < -122.25)) continue;
    const road = text(at.route);
    out.push({
      id: CALTRANS_ID + index,
      agency: 'Caltrans',
      tz: PACIFIC,
      name: text(at.locationName).replace(/^TV\w*\s*-+\s*/i, '') || road || `Camera ${index}`,
      road,
      lat,
      lng,
      image: caltransUrl(cctv.imageData?.static?.currentImageURL),
      video,
    });
  }
  if (!out.length) throw new Error('Caltrans: no San Francisco cameras');
  return out;
}

type NycRow = { id?: unknown; name?: unknown; area?: unknown; latitude?: unknown; longitude?: unknown; isOnline?: unknown };

/** A stable number for a UUID (FNV-1a). */
function hash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

async function manhattan(): Promise<Camera[]> {
  const res = await fetch(NYC, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`NYC DOT ${res.status}`);
  const data = await res.json();
  const out: Camera[] = [];
  for (const row of (Array.isArray(data) ? data : []) as NycRow[]) {
    const uuid = text(row?.id);
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) continue;
    if (text(row.area).toLowerCase() !== 'manhattan' || String(row.isOnline).toLowerCase() === 'false') continue;
    const lat = Number(row.latitude);
    const lng = Number(row.longitude);
    if (!(lat > 40.68 && lat < 40.89 && lng > -74.05 && lng < -73.9)) continue;
    out.push({
      id: NYC_ID + hash(uuid),
      agency: 'NYC DOT',
      tz: 'America/New_York',
      name: text(row.name) || 'Manhattan camera',
      road: '',
      lat,
      lng,
      image: `/api/camera?kind=image&id=${uuid}`,
    });
  }
  if (!out.length) throw new Error('NYC DOT: no Manhattan cameras');
  return out;
}

async function build(): Promise<{ body: Camera[]; ttl: number }> {
  const results = await Promise.allSettled([nevada(), sanFrancisco(), manhattan()]);
  const body: Camera[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') body.push(...r.value);
    else console.warn('[cameras]', r.reason);
  }
  if (!body.length) throw new Error('no camera source answered');
  return { body, ttl: results.every(r => r.status === 'fulfilled') ? TTL_MS : PARTIAL_TTL_MS };
}

export async function GET() {
  if (!cached || Date.now() > cached.expiresAt) {
    try {
      pending ??= build().finally(() => {
        pending = null;
      });
      const { body, ttl } = await pending;
      cached = { body, expiresAt: Date.now() + ttl };
    } catch (e) {
      console.warn('[cameras]', e);
      if (!cached) return Response.json({ error: 'Traffic cameras unavailable' }, { status: 502 });
    }
  }
  return Response.json(cached.body, {
    headers: {
      'Cache-Control':
        cached.expiresAt - Date.now() > PARTIAL_TTL_MS ? 'public, s-maxage=900, stale-while-revalidate=3600' : 'public, s-maxage=60',
    },
  });
}
