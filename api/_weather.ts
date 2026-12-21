// Weather: NOAA nowCOAST observed imagery (US rain radar, lightning density, satellite infrared) as web-mercator tiles.
// Ported from Bilawal-gods-eye (server/providers/weather.js). That one drapes whole images on a Cesium globe; here
// the map is MapLibre, so the proxy cuts XYZ tiles (EPSG:3857 GetMap) instead of whole-extent images.
//
// GET ?op=manifest&product=radar|lightning|clouds|clouds-regional  the frames NOAA has, their bounds and text
// GET ?op=tile&product=..&time=..&z=..&x=..&y=..                    one 256 px PNG tile of one frame
// Reached through the rewrite /api/weather -> /api/explore?layer=weather (see vercel.json).

const BASE = 'https://nowcoast.noaa.gov/geoserver/observations/';
const HOUR = 3_600_000;
const MAX_ZOOM = 8;
const TILE = 256;
/* The satellite service lists far more layers, and longer time lists, than radar or lightning do, so its
   capabilities are the largest: the limits are for a runaway answer, not for a normal one. */
const MAX_CAPABILITIES_BYTES = 4 * 1024 * 1024;
const MAX_LAYER_TAGS = 16_384;
const MAX_TIME_ENTRIES = 4096;
const CAPABILITIES_TIMEOUT_MS = 25_000;
const TILE_TIMEOUT_MS = 12_000;

type Product = 'radar' | 'lightning' | 'clouds' | 'clouds-regional';
type Bounds = { west: number; south: number; east: number; north: number };
type Spec = {
  service: string;
  layer: string;
  style: string;
  title: string;
  coverage: string;
  description: string;
  attribution?: string;
  metadataTtlMs?: number;
};

const PRODUCTS: Record<Product, Spec> = {
  lightning: {
    service: 'lightning_detection',
    layer: 'ldn_lightning_strike_density',
    style: 'lightning_density',
    title: 'Lightning density · 15 min',
    coverage: 'Pacific and Americas: 110°E across the dateline to 0°, 25°S–80°N; not global coverage.',
    description:
      'Observed 15-minute lightning strike density on an approximately 8 km grid, scaled as strikes/km²/min ×10³. Ground-network density, not individual GLM flashes.',
    attribution: 'NOAA/NWS nowCOAST; derived from Vaisala NLDN/GLD360',
    metadataTtlMs: 600_000,
  },
  radar: {
    service: 'weather_radar',
    layer: 'conus_base_reflectivity_mosaic',
    style: 'weather_radar_base_reflectivity',
    title: 'CONUS radar reflectivity',
    coverage: 'Contiguous United States; gaps do not establish absence of precipitation.',
    description: 'Observed MRMS radar base reflectivity (dBZ), approximately 1 km and 4-minute updates; not a rainfall forecast.',
  },
  clouds: {
    service: 'satellite',
    layer: 'global_longwave_imagery_mosaic',
    style: 'reflectance',
    title: 'Global satellite infrared',
    coverage: 'Global mosaic with incomplete polar coverage; nominal coverage 60°S–60°N.',
    description:
      'Longwave infrared cloud and land/sea temperature patterns, approximately 3 km; hourly updates with 2–3 hour source latency. Not a cloud-only mask.',
  },
  'clouds-regional': {
    service: 'satellite',
    layer: 'goes_longwave_imagery',
    style: 'goes-lir',
    title: 'GOES regional satellite infrared',
    coverage: 'GOES East/West regional North American coverage; not a global image.',
    description:
      'GOES-19/18 longwave infrared Band 14 cloud and surface temperature patterns, approximately 2 km and 5-minute updates. Not a cloud-only mask.',
  },
};

type Failure = Error & { code: string; status: number; detail?: string };

function failure(code: string, status = 503, detail?: string): Failure {
  return Object.assign(new Error(code), { code, status, detail });
}

/** Canonicalize only explicit UTC observations; never expand time intervals. */
function observationTime(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const canonical = date.toISOString();
  return canonical.replace('.000Z', 'Z') === value.replace('.000Z', 'Z') ? canonical : null;
}

/** Read the named leaf from bounded capabilities without resolving XML entities. */
export function parseWeatherCapabilities(
  xml: string,
  product: Product,
  nowMs = Date.now(),
): { bounds: Bounds; times: string[]; allowedTimes: string[] } {
  const spec = PRODUCTS[product];
  if (!spec || typeof xml !== 'string') throw failure('invalid_weather_metadata', 503, 'no capabilities');
  if (xml.length > MAX_CAPABILITIES_BYTES) throw failure('invalid_weather_metadata', 503, 'capabilities too large');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw failure('invalid_weather_metadata', 503, 'capabilities carry entities');
  const stack: { start: number; nested: boolean }[] = [];
  let leaf: string | null = null;
  let tags = 0;
  for (const match of xml.matchAll(/<\/?(?:[\w.-]+:)?Layer\b[^>]*>/g)) {
    if (++tags > MAX_LAYER_TAGS) throw failure('invalid_weather_metadata', 503, 'too many layers');
    const at = match.index ?? 0;
    if (!match[0].startsWith('</')) {
      const parent = stack.at(-1);
      if (parent) parent.nested = true;
      if (stack.length >= 16 || match[0].endsWith('/>')) throw failure('invalid_weather_metadata', 503, 'layers nested too deep');
      stack.push({ start: at + match[0].length, nested: false });
    } else {
      const opened = stack.pop();
      if (!opened) throw failure('invalid_weather_metadata', 503, 'unbalanced layers');
      if (opened.nested) continue;
      const candidate = xml.slice(opened.start, at);
      const name = candidate.match(/<(?:[\w.-]+:)?Name\s*>([^<]+)<\/(?:[\w.-]+:)?Name>/)?.[1]?.trim();
      if (name === spec.layer) {
        if (leaf !== null) throw failure('invalid_weather_metadata', 503, 'layer listed twice');
        leaf = candidate;
      }
    }
  }
  if (stack.length) throw failure('invalid_weather_metadata', 503, 'unbalanced layers');
  if (!leaf) throw failure('invalid_weather_metadata', 503, `layer ${spec.layer} not listed`);
  const box = leaf.match(/<(?:[\w.-]+:)?EX_GeographicBoundingBox\s*>([\s\S]*?)<\/(?:[\w.-]+:)?EX_GeographicBoundingBox>/)?.[1];
  const read = (tag: string): number => {
    const value = box?.match(new RegExp(`<(?:[\\w.-]+:)?${tag}\\s*>([^<]+)</(?:[\\w.-]+:)?${tag}>`))?.[1]?.trim();
    return value ? Number(value) : NaN;
  };
  const bounds: Bounds = {
    west: read('westBoundLongitude'),
    south: read('southBoundLatitude'),
    east: read('eastBoundLongitude'),
    north: read('northBoundLatitude'),
  };
  if (
    !Object.values(bounds).every(Number.isFinite) ||
    bounds.west < -180 ||
    bounds.east > 180 ||
    bounds.south < -90 ||
    bounds.north > 90 ||
    bounds.west >= bounds.east ||
    bounds.south >= bounds.north
  )
    throw failure('invalid_weather_metadata', 503, `bounds ${JSON.stringify(bounds)}`);
  const dimensions = [...leaf.matchAll(/<(?:[\w.-]+:)?Dimension\b([^>]*)>([^<]*)<\/(?:[\w.-]+:)?Dimension>/g)].filter(entry => /\bname\s*=\s*["']time["']/.test(entry[1] ?? ''));
  const dimension = dimensions[0];
  if (dimensions.length !== 1 || !dimension || !/\bunits\s*=\s*["']ISO8601["']/.test(dimension[1] ?? '')) throw failure('invalid_weather_metadata', 503, 'no single ISO8601 time dimension');
  const raw = (dimension[2] ?? '').trim().split(',');
  if (!raw.length || raw.length > MAX_TIME_ENTRIES) throw failure('invalid_weather_metadata', 503, `${raw.length} time entries`);
  const parsed = raw.map(value => observationTime(value.trim()));
  const times = parsed.filter((value): value is string => value !== null);
  if (times.length !== parsed.length) throw failure('invalid_weather_metadata', 503, 'times are not a list of exact UTC instants');
  if (times.some(value => Date.parse(value) > nowMs + 5 * 60_000)) throw failure('invalid_weather_metadata', 503, 'a time is in the future');
  const defaultTime = observationTime((dimension[1] ?? '').match(/\bdefault\s*=\s*["']([^"']+)["']/)?.[1]);
  if (!defaultTime || !times.includes(defaultTime)) throw failure('invalid_weather_metadata', 503, 'the default time is not one of the times');
  const recent = [...new Set(times)]
    .filter(value => nowMs - Date.parse(value) <= 24 * HOUR)
    .sort()
    .slice(-26);
  if (!recent.length) throw failure('weather_observations_expired', 503, 'every frame is over a day old');
  return { bounds, times: recent.slice(-13), allowedTimes: recent };
}

/** The web-mercator metres a tile covers: [minX, minY, maxX, maxY]. */
export function tileMercatorBounds(z: number, x: number, y: number): [number, number, number, number] {
  if (![z, x, y].every(Number.isInteger) || z < 0 || z > MAX_ZOOM || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw failure('invalid_weather_tile', 400);
  const half = 20037508.342789244;
  const size = (2 * half) / 2 ** z;
  const minX = -half + x * size;
  const maxY = half - y * size;
  return [minX, maxY - size, minX + size, maxY];
}

/** The degrees a tile covers. */
export function tileLngLatBounds(z: number, x: number, y: number): Bounds {
  const n = 2 ** z;
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, north: lat(y), south: lat(y + 1) };
}

function validatePng(bytes: Uint8Array, width: number, height: number): Uint8Array {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || signature.some((value, i) => bytes[i] !== value)) throw failure('invalid_weather_image');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (view.getUint32(8) !== 13 || header !== 'IHDR' || view.getUint32(16) !== width || view.getUint32(20) !== height) throw failure('invalid_weather_image');
  return bytes;
}

/** A 1 x 1 transparent PNG, for tiles outside a product's coverage. */
const CLEAR = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  c => c.charCodeAt(0),
);

type Meta = { bounds: Bounds; times: string[]; allowedTimes: string[]; fetchedAt: number };
const metadata = new Map<Product, Meta>();
const attempts = new Map<Product, number>();
const inflight = new Map<string, Promise<unknown>>();
const tiles = new Map<string, Uint8Array>();
const tileFailures = new Map<string, number>();
let tileBytes = 0;
let active = 0;
const queue: Array<() => void> = [];

/** At most eight requests to NOAA at once. */
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (active >= 8) await new Promise<void>(resolve => queue.push(resolve));
  active++;
  try {
    return await work();
  } finally {
    active--;
    queue.shift()?.();
  }
}

/** One request in flight per key; the others wait for its answer. */
function shared<T>(key: string, work: () => Promise<T>): Promise<T> {
  const known = inflight.get(key) as Promise<T> | undefined;
  if (known) return known;
  const promise = limited(work).finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}

const fetchOptions = (accept: string, timeoutMs: number) => ({ signal: AbortSignal.timeout(timeoutMs), redirect: 'error' as const, headers: { Accept: accept } });

/** Why a failure happened, in a few words the panel can show. */
function reasonOf(error: unknown): string {
  const known = error as { code?: string; detail?: string; name?: string; message?: string };
  if (known?.detail) return `${known.code ?? 'error'}: ${known.detail}`;
  if (known?.name === 'TimeoutError' || known?.name === 'AbortError') return 'NOAA did not answer in time';
  return known?.code ?? known?.message ?? 'unknown';
}

async function getMetadata(product: Product): Promise<Meta & { stale: boolean }> {
  const spec = PRODUCTS[product];
  const old = metadata.get(product);
  const now = Date.now();
  if (old && now - old.fetchedAt < (spec.metadataTtlMs ?? 120_000)) return { ...old, stale: false };
  try {
    if (now - (attempts.get(product) ?? -Infinity) < 30_000 && !inflight.has(`metadata:${spec.service}`)) throw failure('weather_upstream_unavailable', 503, 'asked NOAA a moment ago and it failed; waiting before asking again');
    attempts.set(product, now);
    const url = `${BASE}${spec.service}/ows?service=WMS&version=1.3.0&request=GetCapabilities`;
    const xml = await shared(`metadata:${spec.service}`, async () => {
      const res = await fetch(url, fetchOptions('application/xml,text/xml', CAPABILITIES_TIMEOUT_MS));
      if (!res.ok) throw failure('weather_upstream_unavailable', 503, `NOAA answered ${res.status}`);
      return res.text();
    });
    const value: Meta = { ...parseWeatherCapabilities(xml, product, Date.now()), fetchedAt: Date.now() };
    metadata.set(product, value);
    return { ...value, stale: false };
  } catch (error) {
    if ((error as { status?: number }).status === 429) throw error;
    console.warn('[weather] metadata', product, reasonOf(error));
    if (old && Date.now() - old.fetchedAt <= HOUR) return { ...old, stale: true };
    throw failure('weather_metadata_unavailable', 503, reasonOf(error));
  }
}

function describe(product: Product, value: (Meta & { stale: boolean }) | null, detail?: string) {
  const spec = PRODUCTS[product];
  const time = value?.times.at(-1) ?? null;
  return {
    schemaVersion: 1,
    product,
    title: spec.title,
    coverage: spec.coverage,
    description: spec.description,
    source: 'NOAA nowCOAST',
    attribution: spec.attribution ?? 'NOAA/NWS/NESDIS nowCOAST',
    bounds: value?.bounds ?? null,
    times: value?.times ?? [],
    latest: time,
    time,
    observedAt: time,
    fetchedAt: value?.fetchedAt ?? null,
    stale: value?.stale ?? true,
    unavailable: !value,
    reason: !value ? 'Weather imagery unavailable' : value.stale ? 'Cached weather metadata; upstream unavailable' : null,
    // Why it is unavailable, when it is: the panel shows it.
    ...(!value && detail ? { detail } : {}),
    tileSize: TILE,
    maxLevel: MAX_ZOOM,
    tilingScheme: 'webmercator',
  };
}

function json(status: number, body: unknown, cache = 'no-store'): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': cache, ...(status === 429 ? { 'Retry-After': '2' } : {}) } });
}

function png(bytes: Uint8Array): Response {
  return new Response(bytes as unknown as BodyInit, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
}

function remember(key: string, bytes: Uint8Array): void {
  const old = tiles.get(key);
  if (old) tileBytes -= old.length;
  tiles.delete(key);
  while (tiles.size >= 128 || tileBytes + bytes.length > 16 * 1024 * 1024) {
    const oldest = tiles.keys().next().value;
    if (oldest === undefined) break;
    tileBytes -= tiles.get(oldest)?.length ?? 0;
    tiles.delete(oldest);
  }
  tiles.set(key, bytes);
  tileBytes += bytes.length;
}

async function route(request: Request): Promise<Response> {
  const url = new URL(request.url, 'http://localhost');
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });
  const allowed = ['layer', 'op', 'product', 'time', 'z', 'x', 'y'];
  if (request.url.length > 512 || [...url.searchParams.keys()].some(key => !allowed.includes(key) || url.searchParams.getAll(key).length !== 1))
    return json(400, { error: 'invalid_weather_query' });
  const product = url.searchParams.get('product');
  if (!product || !Object.hasOwn(PRODUCTS, product)) return json(400, { error: 'unknown_weather_product' });
  const kind = product as Product;
  const op = url.searchParams.get('op');

  if (op === 'manifest') {
    try {
      return json(200, describe(kind, await getMetadata(kind)), 'public, s-maxage=60, stale-while-revalidate=120');
    } catch (error) {
      if ((error as { status?: number }).status === 429) throw error;
      // Not cached: a failure that clears should not be kept.
      return json(200, describe(kind, null, reasonOf(error)));
    }
  }
  if (op !== 'tile') return json(404, { error: 'not_found' });

  const coords = (['z', 'x', 'y'] as const).map(key => url.searchParams.get(key));
  if (coords.some(value => !/^(?:0|[1-9]\d{0,2})$/.test(value ?? ''))) throw failure('invalid_weather_tile', 400);
  const [z, x, y] = coords.map(Number) as [number, number, number];
  const box = tileMercatorBounds(z, x, y);
  const time = url.searchParams.get('time');
  if (!time || observationTime(time) !== time) throw failure('invalid_weather_time', 400);

  const meta = await getMetadata(kind);
  if (!meta.allowedTimes.includes(time) || Date.now() - Date.parse(time) > 24 * HOUR) throw failure('unknown_weather_time', 400);
  // A tile wholly outside the product's coverage is clear; NOAA is not asked.
  const cover = tileLngLatBounds(z, x, y);
  if (cover.east <= meta.bounds.west || cover.west >= meta.bounds.east || cover.north <= meta.bounds.south || cover.south >= meta.bounds.north) return png(CLEAR);

  const key = `${kind}:${time}:${z}/${x}/${y}`;
  const cached = tiles.get(key);
  if (cached) {
    tiles.delete(key);
    tiles.set(key, cached);
    return png(cached);
  }
  // Never ask nearestValue=1 WMS to silently replace an expired frame.
  if (meta.stale) throw failure('weather_metadata_stale');
  if (Date.now() - (tileFailures.get(key) ?? -Infinity) < 30_000) throw failure('weather_upstream_unavailable');
  const spec = PRODUCTS[kind];
  const upstream = new URL(`${BASE}${spec.service}/ows`);
  upstream.search = new URLSearchParams({
    service: 'WMS',
    version: '1.1.1',
    request: 'GetMap',
    layers: spec.layer,
    styles: spec.style,
    srs: 'EPSG:3857',
    bbox: box.join(','),
    width: String(TILE),
    height: String(TILE),
    format: 'image/png',
    transparent: 'true',
    time,
  }).toString();
  try {
    const bytes = await shared(`tile:${key}`, async () => {
      const res = await fetch(upstream.href, fetchOptions('image/png', TILE_TIMEOUT_MS));
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !/^image\/png(?:;|$)/i.test(type)) {
        // GeoServer answers a bad layer, style or time with an XML exception: the first words say which.
        const said = res.ok ? (await res.text()).replace(/\s+/g, ' ').slice(0, 200) : `NOAA answered ${res.status}`;
        throw failure('weather_upstream_unavailable', 503, said);
      }
      const body = new Uint8Array(await res.arrayBuffer());
      if (body.length > 1024 * 1024) throw failure('invalid_weather_image');
      return validatePng(body, TILE, TILE);
    });
    remember(key, bytes);
    return png(bytes);
  } catch (error) {
    console.warn('[weather] tile', kind, z, x, y, reasonOf(error));
    tileFailures.delete(key);
    tileFailures.set(key, Date.now());
    while (tileFailures.size > 128) {
      const oldest = tileFailures.keys().next().value;
      if (oldest === undefined) break;
      tileFailures.delete(oldest);
    }
    throw error;
  }
}

export async function GET(request: Request): Promise<Response> {
  try {
    return await route(request);
  } catch (error) {
    const status = (error as { status?: number }).status;
    const code = (error as { code?: string }).code;
    if (status === 400 || status === 429) return json(status, { error: code });
    return json(503, { error: 'weather_upstream_unavailable' });
  }
}
