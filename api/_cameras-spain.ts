// Spain's cameras for the Traffic cameras layer, ported from Aegis Martin (src/app/api/cctv:
// spain.ts, madrid.ts and basque.ts, MIT License), none of which needs a key:
//   - DGT, the national traffic authority: stills from the main roads
//   - Ayuntamiento de Madrid (Informo): the city's own stills
//   - Bizkaimove, through Open Data Euskadi (CC BY 4.0): stills in Bizkaia
//   - the hand-picked webcams in _spain-picks.ts
// Pictures load in the browser straight from each publisher. Served as /api/cameras-spain
// through api/camera.ts, to stay within the function limit.
import { SPAIN_PICKS } from './_spain-picks.js';

type Camera = { id: number; agency: string; tz: string; name: string; road: string; lat: number; lng: number; image?: string; embed?: string };

/** Ids start above the Polish ones. */
const ID_BASE = 7_000_000_000;
const TTL_MS = 15 * 60 * 1000;
const PARTIAL_TTL_MS = 60 * 1000;
const DEADLINE_MS = 22_000;
/** Time spent asking whether pictures are still updating; cameras not reached are kept. */
const CHECK_MS = 8_000;
const UA = 'Mozilla/5.0 (compatible; FirstLight/1.0)';

function hash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const camera = (key: string, agency: string, name: string, lat: number, lng: number, road = ''): Camera => ({
  id: ID_BASE + hash(key),
  agency,
  tz: lng < -13 ? 'Atlantic/Canary' : 'Europe/Madrid',
  name,
  road,
  lat,
  lng,
});

/** Mainland Spain with the Balearics, Ceuta and Melilla, and the Canaries. */
const inSpain = (lat: number, lng: number) =>
  (lat > 35 && lat < 44 && lng > -9.5 && lng < 4.5) || (lat > 27.5 && lat < 29.5 && lng > -18.3 && lng < -13.3);

async function get(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000), cache: 'no-store', ...init, headers: { 'User-Agent': UA, ...init.headers } });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res;
}

/** Leaves out cameras whose picture is gone or has not changed for six hours. */
async function updating(cameras: Camera[]): Promise<Camera[]> {
  const keep = cameras.map(() => true);
  const until = Date.now() + CHECK_MS;
  let next = 0;
  const worker = async () => {
    while (next < cameras.length && Date.now() < until) {
      const i = next++;
      try {
        const res = await fetch(cameras[i].image!, { method: 'HEAD', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(4_000) });
        const changed = Date.parse(res.headers.get('last-modified') ?? '');
        keep[i] = res.status !== 404 && !(Date.now() - changed > 6 * 60 * 60 * 1000);
      } catch {
        // No answer says nothing about the picture: keep the camera.
      }
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  return cameras.filter((_, i) => keep[i]);
}

type DgtRow = { id?: unknown; latitud?: unknown; longitud?: unknown; carretera?: unknown; pk?: unknown; imagen?: unknown };

async function dgt(): Promise<Camera[]> {
  const data = await (await get('https://www.dgt.es/.content/.assets/json/camaras.json')).json();
  const out: Camera[] = [];
  for (const row of (Array.isArray(data?.camaras) ? data.camaras : []) as DgtRow[]) {
    let lat = parseFloat(String(row.latitud));
    const lng = parseFloat(String(row.longitud));
    // A few rows have a stray minus on the latitude.
    if (!inSpain(lat, lng) && inSpain(-lat, lng)) lat = -lat;
    const image = String(row.imagen ?? '').replace(/^http:/i, 'https:');
    if (!inSpain(lat, lng) || !image.startsWith('https://')) continue;
    const road = String(row.carretera ?? '');
    out.push({ ...camera(`dgt-${row.id}`, 'DGT', `${road} km ${row.pk}`, lat, lng, road), image });
  }
  if (!out.length) throw new Error('DGT: no cameras');
  return out;
}

const decodeXml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]!);

export function parseMadrid(kml: string): Camera[] {
  const out: Camera[] = [];
  const seen = new Set<string>();
  for (const [, mark] of kml.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)) {
    const value = (name: string) => decodeXml(mark.match(new RegExp(`<Data name="${name}">\\s*<Value>([^<]*)</Value>`))?.[1] ?? '').trim();
    const number = value('Numero');
    const point = mark.match(/<coordinates>\s*(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    // Digits only: it becomes part of an address.
    if (!/^\d{1,6}$/.test(number) || seen.has(number) || !point) continue;
    const lng = Number(point[1]);
    const lat = Number(point[2]);
    if (lat < 40.25 || lat > 40.65 || lng < -3.95 || lng > -3.5) continue;
    seen.add(number);
    out.push({
      ...camera(`madrid-${number}`, 'Ayuntamiento de Madrid', value('Nombre').replace(/\s+/g, ' ') || `Madrid camera ${number}`, lat, lng),
      image: `https://informo.madrid.es/cameras/Camara${number}.jpg`,
    });
  }
  return out;
}

async function madrid(): Promise<Camera[]> {
  const listed = parseMadrid(await (await get('https://informo.madrid.es/informo/tmadrid/CCTV.kml')).text());
  if (!listed.length) throw new Error('Madrid: no cameras');
  return updating(listed);
}

/** UTM zone 30N (ETRS89) to latitude and longitude. */
export function utm30n(easting: number, northing: number): [number, number] {
  const a = 6378137, f = 1 / 298.257222101, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const mu = northing / k0 / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const phi = mu + ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) + ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu)
    + ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) + ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sin = Math.sin(phi), cos = Math.cos(phi), t = Math.tan(phi) ** 2, c = ep2 * cos ** 2;
  const n = a / Math.sqrt(1 - e2 * sin ** 2), r = (a * (1 - e2)) / (1 - e2 * sin ** 2) ** 1.5;
  const d = (easting - 500000) / (n * k0);
  const lat = phi - ((n * Math.tan(phi)) / r) * (d ** 2 / 2 - ((5 + 3 * t + 10 * c - 4 * c ** 2 - 9 * ep2) * d ** 4) / 24
    + ((61 + 90 * t + 298 * c + 45 * t ** 2 - 252 * ep2 - 3 * c ** 2) * d ** 6) / 720);
  const lng = (d - ((1 + 2 * t + c) * d ** 3) / 6 + ((5 - 2 * c + 28 * t - 3 * c ** 2 + 8 * ep2 + 24 * t ** 2) * d ** 5) / 120) / cos;
  return [(lat * 180) / Math.PI, -3 + (lng * 180) / Math.PI];
}

type BizkaiaRow = { cameraId?: string; sourceId?: string; cameraName?: string; urlImage?: string; latitude?: string; longitude?: string; road?: string };

/** Only the Diputación Foral de Bizkaia's (source 2): the others' pictures do not load outside Spain. */
export function parseBizkaia(rows: unknown): Camera[] {
  const out: Camera[] = [];
  for (const row of (Array.isArray(rows) ? rows : []) as BizkaiaRow[]) {
    if (row?.sourceId !== '2' || !/^\d+$/.test(row.cameraId ?? '')) continue;
    const file = row.urlImage?.match(/^https?:\/\/(?:www\.)?bizkaimove\.(?:com|eus)(\/camaras\/cam\d+\.jpg)$/i)?.[1];
    let lat = Number(row.latitude);
    let lng = Number(row.longitude);
    // Some rows are in grid metres rather than degrees.
    if (Math.abs(lat) > 90) [lat, lng] = utm30n(lng, lat);
    if (!file || !(lat > 42.4 && lat < 43.6 && lng > -3.6 && lng < -1.6)) continue;
    const name = (row.cameraName ?? '').replace(/^CCTV\s*\d+\s*-\s*/i, '').trim() || `Bizkaia camera ${row.cameraId}`;
    out.push({ ...camera(`bizkaia-${row.cameraId}`, 'Bizkaimove', name, lat, lng, (row.road ?? '').trim()), image: `https://www.bizkaimove.eus${file}` });
  }
  return out;
}

async function bizkaia(): Promise<Camera[]> {
  const page = async (n: number) => (await get(`https://api.euskadi.eus/traffic/v1.0/cameras?_page=${n}`, { headers: { Accept: 'application/json' } })).json();
  const first = await page(1);
  const pages = Math.min(Number(first.totalPages) || 1, 60);
  const listed = parseBizkaia(first.cameras);
  for (let n = 2; n <= pages; n += 6) {
    const batch = await Promise.allSettled(Array.from({ length: Math.min(6, pages - n + 1) }, (_, i) => page(n + i)));
    for (const r of batch) if (r.status === 'fulfilled') listed.push(...parseBizkaia(r.value.cameras));
  }
  if (!listed.length) throw new Error('Bizkaia: no cameras');
  return updating(listed);
}

const picks = (): Camera[] =>
  SPAIN_PICKS.map(([name, lat, lng, agency, kind, url]) => ({ ...camera(`pick-${url}`, agency, name, lat, lng), [kind]: url }));

const SOURCES = [dgt, madrid, bizkaia];
/** Each source's last good list, kept while the function stays warm. */
const lastGood: (Camera[] | undefined)[] = [];
let cached: { body: Camera[]; expiresAt: number } | null = null;
let pending: Promise<{ body: Camera[]; ttl: number }> | null = null;

function deadline(source: Promise<Camera[]>): Promise<Camera[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('source too slow')), DEADLINE_MS);
    source.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function build(): Promise<{ body: Camera[]; ttl: number }> {
  const results = await Promise.allSettled(SOURCES.map(source => deadline(source())));
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') lastGood[i] = r.value;
    else console.warn('[cameras-spain]', r.reason);
  });
  const body = [...picks(), ...lastGood.flatMap(cameras => cameras ?? [])];
  return { body, ttl: results.every(r => r.status === 'fulfilled') ? TTL_MS : PARTIAL_TTL_MS };
}

export async function GET() {
  if (!cached || Date.now() > cached.expiresAt) {
    pending ??= build().finally(() => {
      pending = null;
    });
    const { body, ttl } = await pending;
    cached = { body, expiresAt: Date.now() + ttl };
  }
  return new Response(new Blob([JSON.stringify(cached.body)]).stream(), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control':
        cached.expiresAt - Date.now() > PARTIAL_TTL_MS ? 'public, s-maxage=900, stale-while-revalidate=3600' : 'public, s-maxage=60',
    },
  });
}
