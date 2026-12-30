// The traffic cameras of eight more Korean cities, ported from Aegis Martin:
// Busan, Sejong, Ansan, Asan, Chungju, Geoje, Yeosu and Jecheon. None needs a
// key, and every stream is an HLS playlist on the city's (or its provider's)
// own server that a browser may read, so nothing is proxied. The underscore in
// the name keeps this from being a function of its own.
//
// Each city only accepts streams from its own server and points inside its own
// area, so a stray row in a list cannot put something else on the map.

const UA = 'Mozilla/5.0 (compatible; FirstLight/1.0)';
/** A list that has not answered by now is left out until the next try. */
const LIST_MS = 8_000;
/** Sejong and Ansan read a page or a record per camera; this is their whole time allowance. */
const EACH_MS = 12_000;
const AT_ONCE = 8;
/** Above the Seoul and Daegu ids, below Poland's (6 billion). */
const CITY_ID = 5_200_000_000;

export type KoreaCamera = { id: number; agency: string; tz: string; name: string; road: string; lat: number; lng: number; video: string; code: string };
/** `complete` is false when some cameras could not be read in time, so the list is asked for again sooner. */
export type CityList = { cameras: KoreaCamera[]; complete: boolean };

/** [south, north, west, east] */
type Box = [number, number, number, number];
type Row = Record<string, unknown>;

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((r): r is Row => !!r && typeof r === 'object') : []);

/** A number that stays the same for a camera from one refresh to the next. */
function idOf(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return CITY_ID + ((hash >>> 0) % 100_000_000);
}

function camera(city: string, box: Box, key: string, name: string, lat: unknown, lng: unknown, video: string): KoreaCamera | null {
  const y = Number(lat ?? NaN);
  const x = Number(lng ?? NaN);
  if (!(y > box[0] && y < box[1] && x > box[2] && x < box[3])) return null;
  return {
    id: idOf(`${city}-${key.toLowerCase()}`),
    agency: `${city} City`,
    tz: 'Asia/Seoul',
    name: name.replace(/\s+/g, ' ').trim() || `${city} camera ${key}`,
    road: '',
    lat: Math.round(y * 1e6) / 1e6,
    lng: Math.round(x * 1e6) / 1e6,
    video,
    code: `${city} ${key}`.toUpperCase(),
  };
}

/** The cameras of a list, once each; a list with none in it counts as a failure. */
function listOf(city: string, cameras: (KoreaCamera | null)[], complete = true): CityList {
  const byId = new Map<number, KoreaCamera>();
  for (const cam of cameras) if (cam) byId.set(cam.id, cam);
  if (!byId.size) throw new Error(`${city}: no cameras`);
  return { cameras: [...byId.values()], complete };
}

async function request(city: string, url: string, init: RequestInit = {}, signal = AbortSignal.timeout(LIST_MS)): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers as Record<string, string> | undefined) },
    signal,
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`${city} ${res.status}`);
  return res;
}

/** Run `work` over `items`, a few at a time, until they are done or `signal` gives up. */
async function each<T>(items: T[], signal: AbortSignal, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      while (queue.length && !signal.aborted) {
        // One camera that cannot be read is left out, not the whole city.
        await work(queue.shift() as T).catch(() => {});
      }
    }),
  );
}

async function busan(): Promise<CityList> {
  const res = await request('Busan', 'https://its.busan.go.kr/api-n/v1/bsits/user/cctvs');
  const stream = /^https:\/\/its-stream\d+\.busan\.go\.kr:8443\/rtplive\/[A-Za-z0-9_-]+\.stream\/playlist\.m3u8$/;
  return listOf(
    'Busan',
    rowsOf(await res.json()).map(r => {
      const id = str(r.cctvId);
      const video = str(r.hlsAddr);
      if (!/^[A-Z]+\d+$/.test(id) || !stream.test(video)) return null;
      return camera('Busan', [34.95, 35.45, 128.75, 129.35], id, str(r.instlPos), r.lat, r.lot, video);
    }),
  );
}

async function asan(): Promise<CityList> {
  const res = await request('Asan', 'https://its.asan.go.kr/api/cctv/list.do');
  const stream = /^https:\/\/strm\d+its\.asan\.go\.kr\/live\/[A-Za-z0-9_]+\.stream\/playlist\.m3u8$/;
  const data = await res.json();
  return listOf(
    'Asan',
    rowsOf(data?.list).map(r => {
      const id = str(r.cctvId);
      const video = str(r.hlsAddr);
      if (!/^[A-Z]+\d+$/.test(id) || !stream.test(video)) return null;
      // Each place ends with its operator in brackets, which is not part of the name.
      return camera('Asan', [36.55, 37.05, 126.75, 127.25], id, str(r.installLocation).replace(/\([^()]*\)\s*$/, ''), r.latitude, r.longitude, video);
    }),
  );
}

async function chungju(): Promise<CityList> {
  const res = await request('Chungju', 'https://its.chungju.go.kr/common/getCctvCtlr.do', { method: 'POST' });
  const stream = /^https:\/\/its\.chungju\.go\.kr:4443\/live\/([A-Za-z0-9_-]+)\.stream\/playlist\.m3u8$/;
  return listOf(
    'Chungju',
    rowsOf(await res.json()).map(r => {
      const m = stream.exec(str(r.STRM_HTTP_ADDR));
      if (r.DEL_YN !== 'N' || !m) return null;
      // The city's map numbers its places ("01."), which is not part of the name.
      return camera('Chungju', [36.8, 37.2, 127.7, 128.1], m[1], str(r.ISTL_LCTN_NM).replace(/^\d+\.\s*/, ''), r.Y_CRDN, r.X_CRDN, m[0]);
    }),
  );
}

async function geoje(): Promise<CityList> {
  const res = await request('Geoje', 'https://its.geoje.go.kr/trafficinfo/cctvList.do');
  // streamlock.net gives each customer a host of its own, and this is Geoje's.
  const stream = /^https:\/\/637bef0325205\.streamlock\.net\/live\/\w+\.stream\/playlist\.m3u8$/;
  const data = await res.json();
  return listOf(
    'Geoje',
    rowsOf(data?.resultList).map(r => {
      const id = str(r.cctvId);
      const video = str(r.cctvUrl);
      if (!/^CTV-\d+$/.test(id) || !stream.test(video)) return null;
      return camera('Geoje', [34.6, 35.1, 128.35, 128.85], id, str(r.cctvNm), r.yPos, r.xPos, video);
    }),
  );
}

/** Yeosu and Jecheon run the same web software. */
async function itcous(city: string, url: string, stream: RegExp, box: Box): Promise<CityList> {
  const res = await request(city, url, { method: 'POST' });
  const data = await res.json();
  // Yeosu's newer version wraps the list in `data`.
  return listOf(
    city,
    rowsOf(data?.resultList ?? data?.data?.resultList).map(r => {
      const m = stream.exec(str(r.HTTPADDR));
      return m ? camera(city, box, m[1], str(r.CCTV_NM), r.Y_CRDN, r.X_CRDN, m[0]) : null;
    }),
  );
}

const yeosu = () =>
  itcous(
    'Yeosu',
    'https://its.yeosu.go.kr/traffic/getCctvList',
    /^https:\/\/(?:itsstream\.yeosu\.go\.kr:443\/live|its\.yeosu\.go\.kr\/stream)\/(\w+)\.stream\/playlist\.m3u8$/,
    [34.4, 35.05, 127.4, 127.95],
  );

const jecheon = () =>
  itcous(
    'Jecheon',
    'https://its.jecheon.go.kr/traffic/getCctvList.do',
    /^https:\/\/its\.jecheon\.go\.kr:8080\/live\/(\w+)\.stream\/playlist\.m3u8$/,
    [36.9, 37.3, 127.9, 128.5],
  );

/** Sejong's broadcast numbers found so far: kept while the function stays warm. */
const sejongStreams = new Map<string, string>();

async function sejong(): Promise<CityList> {
  const signal = AbortSignal.timeout(EACH_MS);
  const res = await request(
    'Sejong',
    'https://smart.sejong.go.kr/sjn/map/com/cctv',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'sjn-request-verb': 'find' }, body: JSON.stringify({ poiCode: 'CT0001' }) },
    signal,
  );
  // The list names each camera's player page, and the page names its stream.
  const rows = rowsOf(await res.json()).flatMap(row => {
    const id = /^https:\/\/smart\.sejong\.go\.kr\/vod\/a\/([A-Z]{2,5}\d{3,8})$/.exec(str(row.cctvPctrUrl))?.[1];
    return id ? [{ id, row }] : [];
  });
  let complete = true;
  await each(
    rows.filter(r => !sejongStreams.has(r.id)),
    signal,
    async ({ id, row }) => {
      const html = await (await request('Sejong', str(row.cctvPctrUrl), {}, signal)).text();
      const seq = /var lbSeq = "(\d{8,30})"/.exec(html)?.[1];
      // A page whose camera is itself a web stream (the city's drones) is left out.
      const own = /var lcUrl = "([^"]*)"/.exec(html)?.[1] ?? '';
      sejongStreams.set(id, seq && !own.includes('http') ? seq : '');
    },
  );
  const cameras = rows.map(({ id, row }) => {
    const seq = sejongStreams.get(id);
    if (seq === undefined) complete = false;
    if (!seq) return null;
    return camera('Sejong', [36.4, 36.75, 127.15, 127.45], id, str(row.cctvNm), row.cctvLoctLttd, row.cctvLoctLgtd, `https://smart.sejong.go.kr/weblive/live/${seq}/index.m3u8`);
  });
  return listOf('Sejong', cameras, complete);
}

/** Ansan's camera records found so far: kept while the function stays warm. */
const ansanRecords = new Map<string, Row>();

async function ansan(): Promise<CityList> {
  const signal = AbortSignal.timeout(EACH_MS);
  const post = async (path: string, body: string) => {
    const init = { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body };
    const res = await request('Ansan', `https://its.ansan.go.kr/traffic/${path}`, init, signal);
    return rowsOf((await res.json())?.rows);
  };
  // The list has no streams and no usable points; each camera's own record does.
  const ids = [...new Set((await post('selectCCTVListAll.do', '')).map(r => str(r.facId)).filter(id => /^[A-Z]{2}\d{7}$/.test(id)))];
  await each(
    ids.filter(id => !ansanRecords.has(id)),
    signal,
    async id => {
      const record = (await post('selectCCTVDetail.do', `sCctvId=${id}`))[0];
      if (record) ansanRecords.set(id, record);
    },
  );
  const stream = /^https:\/\/its\.ansan\.go\.kr:5000\d\/live\/[A-Za-z0-9_]+\.stream\/playlist\.m3u8$/;
  const cameras = ids.map(id => {
    const r = ansanRecords.get(id);
    const video = str(r?.url);
    if (!r || !stream.test(video)) return null;
    return camera('Ansan', [37.15, 37.4, 126.5, 126.98], id, str(r.facLocation), r.wgs84Y, r.wgs84X, video);
  });
  return listOf('Ansan', cameras, ids.every(id => ansanRecords.has(id)));
}

export const CITIES: (() => Promise<CityList>)[] = [busan, sejong, ansan, asan, chungju, geoje, yeosu, jecheon];
