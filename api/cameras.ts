// The US and London traffic cameras for the Traffic cameras layer, from public
// sources, none of which needs a key (South Korea's are in cameras-korea.ts, so a
// slow Korean server never holds these up):
//   - Nevada DOT, the statewide list from nvroads.com
//   - Caltrans, the District 4 feed from its Commercial Wholesale Web Portal
//     (https://cwwp2.dot.ca.gov), kept to San Francisco cameras with a stream
//   - New York (NYSDOT), Minnesota (MnDOT) and Colorado (CDOT) cameras with live
//     video, from the file each state's 511 map reads (as in aegismartin's cars511x.ts)
//   - Transport for London JamCams (as in aegismartin's tfl.ts): short video
//     clips replaced every few minutes, played by public/jamcam.html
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
const TFL = 'https://api.tfl.gov.uk/Place/Type/JamCam';
/** Keeps London ids clear of the others. */
const TFL_ID = 200_000_000;
const CALTRANS = 'https://cwwp2.dot.ca.gov/data/d4/cctv/cctvStatusD04.json';
/** Keeps Caltrans ids clear of NDOT's, which are small numbers. */
const CALTRANS_ID = 10_000_000;

type Camera = { id: number; agency: string; tz: string; name: string; road: string; lat: number; lng: number; image?: string; video?: string; embed?: string };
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

type CarsFeature = {
  geometry?: { coordinates?: unknown[] | null } | null;
  properties?: {
    id?: unknown;
    name?: unknown;
    route?: unknown;
    public?: boolean | null;
    views?: ({ type?: unknown; url?: unknown; videoPreviewUrl?: unknown; broken?: boolean | null } | null)[] | null;
  } | null;
};

const https = (value: unknown): string | undefined => {
  const url = text(value);
  return /^https:\/\//i.test(url) ? url : undefined;
};

type CarsState = {
  /** The state's code in the API host name. */
  code: string;
  agency: string;
  tz: string;
  /** Added to the site number, to keep ids clear of other sources. */
  idBase: number;
  /** South, north, west, east. */
  box: [number, number, number, number];
  skipRoutes?: string[];
};

const CARS_STATES: CarsState[] = [
  // The skipped routes are Ontario's side of the Niagara crossings.
  { code: 'nysdot', agency: 'NYSDOT', tz: 'America/New_York', idBase: 100_000_000, box: [40.4, 45.1, -79.8, -71.8], skipRoutes: ['QEW', 'HWY 405', 'HWY 406', 'Thorold Tunnel'] },
  { code: 'mn', agency: 'MnDOT', tz: 'America/Chicago', idBase: 300_000_000, box: [43.4, 49.5, -97.3, -89.4] },
  { code: 'co', agency: 'CDOT', tz: 'America/Denver', idBase: 400_000_000, box: [36.9, 41.1, -109.1, -102.0] },
];

/** One pin per site, showing its first live view. Sites without video are left out. */
async function cars511x({ code, agency, tz, idBase, box: [south, north, west, east], skipRoutes }: CarsState): Promise<Camera[]> {
  const res = await fetch(`https://api-511x-${code}.carsprogram.org/cameras/map-features`, {
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
    headers: { Accept: 'application/geo+json, application/json' },
  });
  if (!res.ok) throw new Error(`${agency} ${res.status}`);
  const data = await res.json();
  const byId = new Map<number, Camera>();
  for (const f of (Array.isArray(data?.features) ? data.features : []) as CarsFeature[]) {
    const p = f?.properties;
    if (!p || p.public === false) continue;
    const site = Number(p.id);
    const road = text(p.route);
    if (!Number.isInteger(site) || site < 0 || skipRoutes?.includes(road)) continue;
    const lng = Number(f.geometry?.coordinates?.[0]);
    const lat = Number(f.geometry?.coordinates?.[1]);
    if (!(lat > south && lat < north && lng > west && lng < east)) continue;
    const live = (p.views ?? []).find(v => v && !v.broken && v.type === 'WMP' && /\.m3u8(\?|$)/i.test(https(v.url) ?? ''));
    if (!live) continue;
    byId.set(site, {
      id: idBase + site,
      agency,
      tz,
      name: text(p.name) || `${agency} camera ${site}`,
      road,
      lat,
      lng,
      image: https(live.videoPreviewUrl),
      video: https(live.url),
    });
  }
  if (!byId.size) throw new Error(`${agency}: no live cameras`);
  return [...byId.values()];
}

type TflRow = { id?: unknown; commonName?: unknown; lat?: unknown; lon?: unknown; additionalProperties?: { key?: unknown; value?: unknown }[] | null };

/** TfL's `available` flag is not used: aegismartin found flagged cameras still sending a picture. */
async function london(): Promise<Camera[]> {
  const res = await fetch(TFL, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`TfL ${res.status}`);
  const data = await res.json();
  const out: Camera[] = [];
  for (const row of (Array.isArray(data) ? data : []) as TflRow[]) {
    const id = text(row?.id).match(/^JamCams_((\d{5})\.(\d{5}))$/);
    const lat = Number(row?.lat);
    const lng = Number(row?.lon);
    if (!id || !(lat > 51.2 && lat < 51.8 && lng > -0.6 && lng < 0.4)) continue;
    // Only cameras that list a video clip.
    if (!row.additionalProperties?.some(p => p.key === 'videoUrl' && text(p.value))) continue;
    out.push({
      id: TFL_ID + Number(id[2]) * 100_000 + Number(id[3]),
      agency: 'Transport for London',
      tz: 'Europe/London',
      name: text(row.commonName) || 'London JamCam',
      road: '',
      lat,
      lng,
      image: `https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/${id[1]}.jpg`,
      embed: `/jamcam.html?id=${id[1]}`,
    });
  }
  if (!out.length) throw new Error('TfL: no cameras');
  return out;
}

async function build(): Promise<{ body: Camera[]; ttl: number }> {
  const results = await Promise.allSettled([nevada(), sanFrancisco(), london(), ...CARS_STATES.map(cars511x)]);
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
