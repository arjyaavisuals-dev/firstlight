// The US and London traffic cameras for the Traffic cameras layer, from public
// sources, none of which needs a key (South Korea's are in cameras-korea.ts, so a
// slow Korean server never holds these up). Each follows the matching file in
// aegismartin's src/app/api/cctv:
//   - Nevada, Utah, Idaho, Arizona and Alaska: the states' 511 camera lists (ibi511.ts)
//   - California: Caltrans' statewide camera layer (caltrans.ts)
//   - Washington (wsdot.ts), Oregon (oregon.ts) and Montana (iteris-atis.ts)
//   - New York, Minnesota and Colorado: live video only (cars511x.ts)
//   - Transport for London JamCams (tfl.ts), played by public/jamcam.html
//
// Video and snapshots load in the browser straight from each agency's servers.
// One source being down does not take the others with it.

const TTL_MS = 15 * 60 * 1000;
/** How long to keep a list that is missing a source, before asking again. */
const PARTIAL_TTL_MS = 60 * 1000;
/** A source slower than this is left out, so the function answers inside its time limit. */
const SOURCE_DEADLINE_MS = 24_000;
const PACIFIC = 'America/Los_Angeles';
const MOUNTAIN = 'America/Denver';

type Camera = { id: number; agency: string; tz: string; name: string; road: string; lat: number; lng: number; image?: string; video?: string; embed?: string };
/** South, north, west, east. */
type Box = [number, number, number, number];

let cached: { body: Camera[]; expiresAt: number } | null = null;
let pending: Promise<{ body: Camera[]; ttl: number }> | null = null;

const text = (value: unknown): string => (typeof value === 'string' && value.trim() !== 'N/A' ? value.trim() : '');

const https = (value: unknown): string | undefined => {
  const url = text(value);
  return /^https:\/\//i.test(url) ? url : undefined;
};

const inside = (lat: number, lng: number, [south, north, west, east]: Box): boolean => lat > south && lat < north && lng > west && lng < east;

/** A stable number for a text id (FNV-1a). */
function hash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

async function get(url: string, headers: Record<string, string> = { Accept: 'application/json' }): Promise<Response> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
    headers: { 'User-Agent': 'firstlight', ...headers },
  });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res;
}

// ---- States on the IBI 511 platform ----

type IbiRow = {
  id?: unknown;
  source?: unknown;
  roadway?: unknown;
  location?: unknown;
  latLng?: { geography?: { wellKnownText?: unknown } | null } | null;
  images?: {
    description?: unknown;
    imageUrl?: unknown;
    videoUrl?: unknown;
    isVideoAuthRequired?: boolean;
    blocked?: boolean;
    disabled?: boolean;
    videoDisabled?: boolean;
  }[] | null;
};

type IbiState = {
  base: string;
  agency: string;
  tz: string;
  /** Added to the camera number, to keep ids clear of other sources. */
  idBase: number;
  box: Box;
  /** Neighbouring agencies whose cameras are listed elsewhere. */
  exclude?: string[];
  /** Utah serves each picture at /map/Cctv/{id}. */
  cctvPath?: boolean;
};

const IBI_STATES: IbiState[] = [
  { base: 'https://www.nvroads.com', agency: 'Nevada DOT', tz: PACIFIC, idBase: 0, box: [34.9, 42.1, -120.1, -113.9] },
  { base: 'https://prod-ut.ibi511.com', agency: 'UDOT', tz: MOUNTAIN, idBase: 500_000_000, box: [36.9, 42.1, -114.2, -108.9], cctvPath: true },
  { base: 'https://511.idaho.gov', agency: 'ITD', tz: 'America/Boise', idBase: 600_000_000, box: [41.98, 49.01, -117.25, -111.0], exclude: ['UDOT', 'ODOT', 'WSDOT', 'MTD', 'WYDOT', 'DriveBC', 'NDot'] },
  { base: 'https://az511.gov', agency: 'ADOT', tz: 'America/Phoenix', idBase: 700_000_000, box: [31.3, 37.1, -115.0, -109.0] },
  { base: 'https://511.alaska.gov', agency: 'Alaska 511', tz: 'America/Anchorage', idBase: 800_000_000, box: [51.0, 71.6, -170.0, -129.9] },
];

function ibiCamera(row: IbiRow, s: IbiState): Camera | null {
  if (typeof row?.id !== 'number' || s.exclude?.includes(text(row.source))) return null;
  // A camera can list several images, and the stream is not always on the first.
  const usable = (row.images ?? []).filter(i => i && !i.blocked && !i.disabled);
  const playable = (i: (typeof usable)[number]) => !i.videoDisabled && !i.isVideoAuthRequired && /^https:\/\/.*\.m3u8(\?|$)/i.test(text(i.videoUrl));
  const img = usable.find(playable) ?? usable[0];
  if (!img) return null;

  const point = text(row.latLng?.geography?.wellKnownText).match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
  if (!point) return null;
  const lng = Number(point[1]);
  const lat = Number(point[2]);
  if (!inside(lat, lng, s.box)) return null;

  const path = text(img.imageUrl);
  const image = s.cctvPath ? `${s.base}/map/Cctv/${row.id}` : path.startsWith('/') && !path.startsWith('//') ? `${s.base}${path}` : undefined;
  const video = playable(img) ? text(img.videoUrl) : undefined;
  if (!image && !video) return null;

  const road = text(row.roadway);
  return {
    id: s.idBase + row.id,
    agency: s.agency,
    tz: s.tz,
    name: text(img.description) || text(row.location) || road || `Camera ${row.id}`,
    road,
    lat,
    lng,
    image,
    video,
  };
}

async function ibiPage(s: IbiState, start: number): Promise<{ rows: IbiRow[]; total: number }> {
  const query = JSON.stringify({
    columns: [{ data: null, name: '' }, { name: 'sortOrder', s: true }, { name: 'roadway', s: true }, { data: 3, name: '' }],
    order: [{ column: 1, dir: 'asc' }],
    start,
    length: 100, // the server caps a response at 100 rows
    search: { value: '' },
  });
  const res = await get(`${s.base}/List/GetData/Cameras?query=${encodeURIComponent(query)}&lang=en-US`, {
    'X-Requested-With': 'XMLHttpRequest',
    Accept: 'application/json',
  });
  const data = await res.json();
  return { rows: Array.isArray(data?.data) ? data.data : [], total: Number(data?.recordsTotal) || 0 };
}

async function ibi(s: IbiState): Promise<Camera[]> {
  const first = await ibiPage(s, 0);
  const starts: number[] = [];
  for (let at = 100; at < first.total && at < 4000; at += 100) starts.push(at);
  const rows = [...first.rows];
  // Ten pages at a time: these servers throttle a bigger burst.
  for (let i = 0; i < starts.length; i += 10) {
    const batch = await Promise.allSettled(starts.slice(i, i + 10).map(at => ibiPage(s, at)));
    for (const r of batch) if (r.status === 'fulfilled') rows.push(...r.value.rows);
  }
  const byId = new Map<number, Camera>();
  for (const row of rows) {
    const cam = ibiCamera(row, s);
    if (cam) byId.set(cam.id, cam);
  }
  if (!byId.size) throw new Error(`${s.agency}: no cameras`);
  return [...byId.values()];
}

// ---- California ----

const CALTRANS = 'https://caltrans-gis.dot.ca.gov/arcgis/rest/services/CHhighway/CCTV/FeatureServer/0/query';
const CALTRANS_ID = 10_000_000;

type CaltransRow = {
  attributes?: {
    OBJECTID?: number;
    latitude?: number;
    longitude?: number;
    locationName?: unknown;
    inService?: unknown;
    currentImageURL?: unknown;
    streamingVideoURL?: unknown;
  };
};

async function california(): Promise<Camera[]> {
  const out: Camera[] = [];
  const fields = 'OBJECTID,latitude,longitude,locationName,inService,currentImageURL,streamingVideoURL';
  // The layer returns at most 2,000 rows a request.
  for (let page = 0; page < 5; page++) {
    const res = await get(`${CALTRANS}?where=1%3D1&outFields=${fields}&orderByFields=OBJECTID&resultOffset=${page * 2000}&resultRecordCount=2000&f=json`);
    const data = await res.json();
    for (const { attributes: a } of (Array.isArray(data?.features) ? data.features : []) as CaltransRow[]) {
      if (!a || typeof a.OBJECTID !== 'number' || !a.latitude || !a.longitude) continue;
      const image = https(a.currentImageURL);
      if (!image) continue;
      const stream = https(a.streamingVideoURL);
      out.push({
        id: CALTRANS_ID + a.OBJECTID,
        agency: 'Caltrans',
        tz: PACIFIC,
        name: text(a.locationName) || 'Caltrans camera',
        road: '',
        lat: a.latitude,
        lng: a.longitude,
        image,
        video: a.inService === 'True' && stream && /\.m3u8(\?|$)/i.test(stream) ? stream : undefined,
      });
    }
    if (data?.exceededTransferLimit !== true) break;
  }
  if (!out.length) throw new Error('Caltrans: no cameras');
  return out;
}

// ---- Washington ----

type WaRow = { attributes?: { CameraID?: number; CameraTitle?: unknown; ImageURL?: unknown }; geometry?: { x?: number; y?: number } };

/** The file is Windows-1252, with positions in Web Mercator. Stills only. */
async function washington(): Promise<Camera[]> {
  const res = await get('https://data.wsdot.wa.gov/travelcenter/Cameras.json');
  const data = JSON.parse(new TextDecoder('windows-1252').decode(await res.arrayBuffer()));
  const byId = new Map<number, Camera>();
  for (const { attributes: a, geometry: g } of (Array.isArray(data?.features) ? data.features : []) as WaRow[]) {
    const image = text(a?.ImageURL);
    if (typeof a?.CameraID !== 'number' || !image.startsWith('https://images.wsdot.wa.gov/')) continue;
    if (typeof g?.x !== 'number' || typeof g?.y !== 'number') continue;
    const lng = (g.x / 6378137) * (180 / Math.PI);
    const lat = (2 * Math.atan(Math.exp(g.y / 6378137)) - Math.PI / 2) * (180 / Math.PI);
    if (!inside(lat, lng, [45.3, 49.2, -125, -116])) continue;
    byId.set(a.CameraID, { id: 1_000_000_000 + a.CameraID, agency: 'WSDOT', tz: PACIFIC, name: text(a.CameraTitle) || 'WSDOT camera', road: '', lat, lng, image });
  }
  if (!byId.size) throw new Error('WSDOT: no cameras');
  return [...byId.values()];
}

// ---- Oregon ----

type OrRow = { attributes?: { cameraId?: number; filename?: unknown; latitude?: number; longitude?: number; route?: unknown; title?: unknown } };

async function oregon(): Promise<Camera[]> {
  // TripCheck refuses a JSON Accept header.
  const res = await get('https://www.tripcheck.com/Scripts/map/data/cctvinventory.js', { Accept: '*/*' });
  const data = JSON.parse(await res.text());
  const byId = new Map<number, Camera>();
  for (const { attributes: a } of (Array.isArray(data?.features) ? data.features : []) as OrRow[]) {
    if (!a || typeof a.cameraId !== 'number' || !text(a.filename)) continue;
    const lat = Number(a.latitude);
    const lng = Number(a.longitude);
    if (!inside(lat, lng, [41.9, 46.3, -124.6, -116.4])) continue;
    byId.set(a.cameraId, {
      id: 900_000_000 + a.cameraId,
      agency: 'ODOT TripCheck',
      tz: PACIFIC,
      name: text(a.title) || text(a.route) || `ODOT camera ${a.cameraId}`,
      road: text(a.route),
      lat,
      lng,
      image: `https://tripcheck.com/RoadCams/cams/${encodeURIComponent(text(a.filename))}`,
    });
  }
  if (!byId.size) throw new Error('ODOT: no cameras');
  return [...byId.values()];
}

// ---- Montana ----

type MtSite = {
  id?: string | number;
  geometry?: { coordinates?: number[] };
  properties?: { name?: unknown; description?: unknown; cameras?: { name?: unknown; image?: unknown; updateTime?: number }[] };
};

/** MDT's road-weather stations, one view each. A picture over three hours old means the camera has stopped. */
async function montana(): Promise<Camera[]> {
  const cdn = 'https://mt.cdn.iteris-atis.com/';
  const res = await get(`${cdn}geojson/icons/metadata/icons.rwis.geojson`);
  const data = await res.json();
  const out: Camera[] = [];
  for (const site of (Array.isArray(data?.features) ? data.features : []) as MtSite[]) {
    const p = site.properties;
    const [lng, lat] = site.geometry?.coordinates ?? [];
    if (!p || site.id == null || !inside(lat, lng, [44.3, 49.1, -116.1, -104])) continue;
    const current = (p.cameras ?? []).filter(v => text(v.image).startsWith(cdn) && Date.now() - Number(v.updateTime) * 1000 < 3 * 60 * 60 * 1000);
    const view = current.find(v => !/surface|roadway|pavement|illuminator/i.test(text(v.name))) ?? current[0];
    if (!view) continue;
    out.push({
      id: 1_200_000_000 + hash(String(site.id)),
      agency: 'Montana 511',
      tz: MOUNTAIN,
      name: [text(p.name), text(p.description)].filter(Boolean).join(', ') || 'Montana camera',
      road: '',
      lat,
      lng,
      image: text(view.image),
    });
  }
  if (!out.length) throw new Error('Montana: no cameras');
  return out;
}

// ---- New York, Minnesota, Colorado ----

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

type CarsState = { code: string; agency: string; tz: string; idBase: number; box: Box; skipRoutes?: string[] };

const CARS_STATES: CarsState[] = [
  // The skipped routes are Ontario's side of the Niagara crossings.
  { code: 'nysdot', agency: 'NYSDOT', tz: 'America/New_York', idBase: 100_000_000, box: [40.4, 45.1, -79.8, -71.8], skipRoutes: ['QEW', 'HWY 405', 'HWY 406', 'Thorold Tunnel'] },
  { code: 'mn', agency: 'MnDOT', tz: 'America/Chicago', idBase: 300_000_000, box: [43.4, 49.5, -97.3, -89.4] },
  { code: 'co', agency: 'CDOT', tz: MOUNTAIN, idBase: 400_000_000, box: [36.9, 41.1, -109.1, -102.0] },
];

/** One pin per site, showing its first live view. Sites without video are left out. */
async function cars511x(s: CarsState): Promise<Camera[]> {
  const res = await get(`https://api-511x-${s.code}.carsprogram.org/cameras/map-features`);
  const data = await res.json();
  const byId = new Map<number, Camera>();
  for (const f of (Array.isArray(data?.features) ? data.features : []) as CarsFeature[]) {
    const p = f?.properties;
    if (!p || p.public === false) continue;
    const site = Number(p.id);
    const road = text(p.route);
    if (!Number.isInteger(site) || site < 0 || s.skipRoutes?.includes(road)) continue;
    const lng = Number(f.geometry?.coordinates?.[0]);
    const lat = Number(f.geometry?.coordinates?.[1]);
    if (!inside(lat, lng, s.box)) continue;
    const live = (p.views ?? []).find(v => v && !v.broken && v.type === 'WMP' && /\.m3u8(\?|$)/i.test(https(v.url) ?? ''));
    if (!live) continue;
    byId.set(site, {
      id: s.idBase + site,
      agency: s.agency,
      tz: s.tz,
      name: text(p.name) || `${s.agency} camera ${site}`,
      road,
      lat,
      lng,
      image: https(live.videoPreviewUrl),
      video: https(live.url),
    });
  }
  if (!byId.size) throw new Error(`${s.agency}: no live cameras`);
  return [...byId.values()];
}

// ---- London ----

type TflRow = { id?: unknown; commonName?: unknown; lat?: unknown; lon?: unknown; additionalProperties?: { key?: unknown; value?: unknown }[] | null };

/** TfL's `available` flag is not used: aegismartin found flagged cameras still sending a picture. */
async function london(): Promise<Camera[]> {
  const res = await get('https://api.tfl.gov.uk/Place/Type/JamCam');
  const data = await res.json();
  const out: Camera[] = [];
  for (const row of (Array.isArray(data) ? data : []) as TflRow[]) {
    const id = text(row?.id).match(/^JamCams_((\d{5})\.(\d{5}))$/);
    const lat = Number(row?.lat);
    const lng = Number(row?.lon);
    if (!id || !inside(lat, lng, [51.2, 51.8, -0.6, 0.4])) continue;
    // Only cameras that list a video clip.
    if (!row.additionalProperties?.some(p => p.key === 'videoUrl' && text(p.value))) continue;
    out.push({
      id: 200_000_000 + Number(id[2]) * 100_000 + Number(id[3]),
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

function deadline(source: Promise<Camera[]>): Promise<Camera[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('source too slow')), SOURCE_DEADLINE_MS);
    source.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function build(): Promise<{ body: Camera[]; ttl: number }> {
  const sources = [...IBI_STATES.map(ibi), california(), washington(), oregon(), montana(), ...CARS_STATES.map(cars511x), london()];
  const results = await Promise.allSettled(sources.map(deadline));
  const body: Camera[] = [];
  for (const r of results) {
    // Not spread into push: a whole state at once can be thousands of rows.
    if (r.status === 'fulfilled') for (const cam of r.value) body.push(cam);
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
  // Streamed: Vercel refuses an unstreamed response over 4.5 MB.
  return new Response(new Blob([JSON.stringify(cached.body)]).stream(), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control':
        cached.expiresAt - Date.now() > PARTIAL_TTL_MS ? 'public, s-maxage=900, stale-while-revalidate=3600' : 'public, s-maxage=60',
    },
  });
}
