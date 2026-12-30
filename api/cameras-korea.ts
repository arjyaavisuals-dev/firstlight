// South Korea's traffic cameras for the Traffic cameras layer, from ten city
// sources, none of which needs a key, ported from Aegis Martin:
//   - Seoul TOPIS (topis.seoul.go.kr), about 500 cameras on the expressways and
//     main roads. The list does not say where a camera's stream is:
//     /api/camera-stream looks it up when a camera is opened
//   - Daegu (car.daegu.go.kr), about 180 cameras at the main crossings, each a
//     live stream on the city's own server
//   - Busan, Sejong, Ansan, Asan, Chungju, Geoje, Yeosu and Jecheon, about 850
//     cameras between them: see _korea-cities.ts
//
// This is its own function, and the page asks for it separately from the US
// list: a Korean city's server can be slow from here, and that must not hold the
// other cameras up. One city being down does not take the others with it, and a
// city that stops answering keeps its last list while the function stays warm.

import { CITIES, type CityList, type KoreaCamera as Camera } from './_korea-cities.js';

const SEOUL_LIST = 'https://topis.seoul.go.kr/map/cctv/selectCctvList.do';
const DAEGU_LIST = 'https://car.daegu.go.kr/map/ajax/getCCTVList/';
/** Ids start above the US ones (NYC's hashed ids run up to about 4.4 billion). */
const SEOUL_ID = 5_000_000_000;
const DAEGU_ID = 5_100_000_000;
const KOREA = 'Asia/Seoul';
const UA = 'Mozilla/5.0 (compatible; FirstLight/1.0)';
/** A city that has not answered by now is left out of this list; the page asks again in a minute. */
const WAIT_MS = 8_000;
const TTL_MS = 15 * 60 * 1000;
const PARTIAL_TTL_MS = 60 * 1000;

let cached: { body: Camera[]; expiresAt: number } | null = null;
let pending: Promise<{ body: Camera[]; ttl: number }> | null = null;

const text = (value: unknown): string => (typeof value === 'string' && value.trim() !== 'N/A' ? value.trim() : '');

type TopisRow = { camId?: unknown; camName?: unknown; lat?: unknown; lng?: unknown };

async function seoul(): Promise<Camera[]> {
  const res = await fetch(SEOUL_LIST, {
    method: 'POST',
    headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(WAIT_MS),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Seoul TOPIS ${res.status}`);
  const data = await res.json();
  const byId = new Map<number, Camera>();
  for (const row of (Array.isArray(data?.rows) ? data.rows : []) as TopisRow[]) {
    const id = String(row?.camId ?? '').trim();
    if (!/^\d{1,6}$/.test(id)) continue;
    const lat = row.lat;
    const lng = row.lng;
    // Seoul, padded: a row outside it is mis-geocoded.
    if (typeof lat !== 'number' || typeof lng !== 'number' || !(lat > 37.4 && lat < 37.75 && lng > 126.7 && lng < 127.25)) continue;
    byId.set(SEOUL_ID + Number(id), {
      id: SEOUL_ID + Number(id),
      agency: 'Seoul TOPIS',
      tz: KOREA,
      name: text(row.camName).replace(/\s+/g, ' ') || `Seoul camera ${id}`,
      road: '',
      lat,
      lng,
      video: `/api/camera?kind=stream&src=seoul&cam=${id}`,
      code: `SEOUL ${id.padStart(4, '0')}`,
    });
  }
  if (!byId.size) throw new Error('Seoul TOPIS: no cameras');
  return [...byId.values()];
}

type DaeguRow = { facTypCd?: unknown; facNm?: unknown; useYn?: unknown; coordX?: unknown; coordY?: unknown; cctv?: unknown };

/** A channel's stream: the city's server splits its channels over four applications. */
function daeguStream(channel: number): string | undefined {
  if (!Number.isInteger(channel) || channel < 1 || channel > 300) return undefined;
  const app = channel <= 75 ? 1 : channel <= 150 ? 2 : channel <= 255 ? 3 : 4;
  return `https://carcctv.daegu.go.kr/live${app}/_definst_/ch${channel}.stream/playlist.m3u8`;
}

async function daegu(): Promise<Camera[]> {
  const res = await fetch(DAEGU_LIST, {
    method: 'POST',
    headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    // Type 04 is a traffic camera; the list's type 05 are mostly forest-fire lookouts with no stream.
    body: 'fac_typ_cd=04',
    signal: AbortSignal.timeout(WAIT_MS),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Daegu ${res.status}`);
  const data = await res.json();
  const byId = new Map<number, Camera>();
  for (const row of (Array.isArray(data?.result) ? data.result : []) as DaeguRow[]) {
    if (row?.facTypCd !== '04' || row.useYn !== 'Y') continue;
    const channel = Number(row.cctv);
    const video = daeguStream(channel);
    const lat = row.coordY;
    const lng = row.coordX;
    if (!video || typeof lat !== 'number' || typeof lng !== 'number' || !(lat > 35.55 && lat < 36.35 && lng > 128.3 && lng < 128.85)) continue;
    byId.set(DAEGU_ID + channel, {
      id: DAEGU_ID + channel,
      agency: 'Daegu Metropolitan City',
      tz: KOREA,
      name: text(row.facNm).replace(/\s+/g, ' ') || `Daegu camera ${channel}`,
      road: '',
      lat,
      lng,
      video,
      code: `DAEGU ${String(channel).padStart(4, '0')}`,
    });
  }
  if (!byId.size) throw new Error('Daegu: no cameras');
  return [...byId.values()];
}

const SOURCES: (() => Promise<CityList>)[] = [
  async () => ({ cameras: await seoul(), complete: true }),
  async () => ({ cameras: await daegu(), complete: true }),
  ...CITIES,
];

/** Each source's last good list. */
const lastGood: (Camera[] | undefined)[] = [];

async function build(): Promise<{ body: Camera[]; ttl: number }> {
  const results = await Promise.allSettled(SOURCES.map(source => source()));
  let complete = true;
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.warn('[cameras-korea]', r.reason);
      complete = false;
      return;
    }
    if (!r.value.complete) complete = false;
    // A list cut short by time must not replace a fuller one.
    if (r.value.complete || r.value.cameras.length >= (lastGood[i]?.length ?? 0)) lastGood[i] = r.value.cameras;
  });
  const body = lastGood.flatMap(cameras => cameras ?? []);
  if (!body.length) throw new Error('no Korean camera source answered');
  return { body, ttl: complete ? TTL_MS : PARTIAL_TTL_MS };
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
      console.warn('[cameras-korea]', e);
      if (!cached) return Response.json({ error: 'Korean cameras unavailable' }, { status: 502 });
    }
  }
  return Response.json(cached.body, {
    headers: {
      'Cache-Control':
        cached.expiresAt - Date.now() > PARTIAL_TTL_MS ? 'public, s-maxage=900, stale-while-revalidate=3600' : 'public, s-maxage=60',
    },
  });
}
