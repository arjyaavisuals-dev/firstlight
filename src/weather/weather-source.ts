// The weather feed: what the proxy (api/_weather.ts) says each product has, checked before any frame is
// asked for. Ported from Bilawal-gods-eye (src/layers/weather/source.js). Frames are tiles of the
// `weather://` protocol (src/weather/weather-infrared.ts), which fetches /api/weather.
import { msg } from './weather-text';

export type WeatherProduct = 'radar' | 'lightning' | 'clouds' | 'clouds-regional';
export const WEATHER_PRODUCTS: readonly WeatherProduct[] = ['radar', 'lightning', 'clouds', 'clouds-regional'];
export type Bounds = { west: number; south: number; east: number; north: number };

export type WeatherSnapshot = {
  schemaVersion: 1;
  product: WeatherProduct;
  title: string;
  coverage: string;
  description: string;
  source: string;
  attribution: string;
  bounds: Bounds | null;
  times: string[];
  latest: string | null;
  time: string | null;
  observedAt: string | null;
  fetchedAt: number | null;
  stale: boolean;
  unavailable: boolean;
  reason: string | null;
  /** Why the product is unavailable, when the proxy says. */
  detail?: string;
  tileSize: number;
  maxLevel: number;
  tilingScheme: string;
  display?: unknown;
};

/** What a weather layer reads: a snapshot of one product, and optionally the name of the source behind it. */
export type WeatherFeed = {
  getSnapshot(request: { product: WeatherProduct; signal?: AbortSignal }): Promise<WeatherSnapshot>;
  sourceName?(kind: 'radar' | 'lightning' | 'satellite'): string | undefined;
};

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** Only bounded, explicit observations may become imagery requests. */
export function validateWeatherSnapshot(value: unknown, product: WeatherProduct): WeatherSnapshot {
  const v = value as Partial<WeatherSnapshot> | null;
  if (!v || v.schemaVersion !== 1 || v.product !== product) throw new Error(msg('Malformed weather manifest'));
  if (v.unavailable) return v as WeatherSnapshot;
  const { bounds, times } = v;
  if (
    !bounds ||
    !(['west', 'south', 'east', 'north'] as const).every(key => Number.isFinite(bounds[key])) ||
    bounds.west < -180 ||
    bounds.east > 180 ||
    bounds.south < -90 ||
    bounds.north > 90 ||
    bounds.west >= bounds.east ||
    bounds.south >= bounds.north ||
    !Array.isArray(times) ||
    times.length < 1 ||
    times.length > 13 ||
    times.some(
      (time, i) =>
        typeof time !== 'string' ||
        !TIME.test(time) ||
        !Number.isFinite(Date.parse(time)) ||
        new Date(time).toISOString() !== time ||
        (i > 0 && time <= (times[i - 1] ?? '')),
    ) ||
    v.latest !== times[times.length - 1] ||
    v.tileSize !== 256 ||
    v.maxLevel !== 8 ||
    v.tilingScheme !== 'webmercator'
  )
    throw new Error(msg('Malformed weather manifest'));
  return v as WeatherSnapshot;
}

/**
 * The tile template of one frame, for a MapLibre raster source. `infrared` (0-100) is the strength of the
 * cloud key, for the satellite products only; the protocol applies it to each tile.
 */
export function weatherTileUrl(product: WeatherProduct, time: string, infrared?: number): string {
  if (!WEATHER_PRODUCTS.includes(product) || !Number.isFinite(Date.parse(time))) throw new Error('Invalid weather frame');
  const ir = infrared === undefined ? '' : `&ir=${Math.round(Math.max(0, Math.min(100, infrared)))}`;
  return `weather://tile?product=${product}&time=${encodeURIComponent(time)}&z={z}&x={x}&y={y}${ir}`;
}

/** Runs `work` with a signal that ends when `signal` does or after `timeoutMs`. */
export async function requestWithDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  { signal, timeoutMs }: { signal?: AbortSignal; timeoutMs: number },
): Promise<T> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), timeoutMs);
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Acquisition is lazy: nothing is fetched until a layer is switched on. */
export function createWeatherSource({
  fetchImpl = (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
  // The proxy may wait on NOAA's capabilities, which are slow for the satellite service.
  timeoutMs = 30_000,
}: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): WeatherFeed {
  return {
    async getSnapshot({ product, signal }) {
      if (!WEATHER_PRODUCTS.includes(product)) throw new Error('Unknown weather product');
      try {
        return await requestWithDeadline(
          async active => {
            const response = await fetchImpl(`/api/weather?op=manifest&product=${product}`, { signal: active, cache: 'no-store', redirect: 'error' });
            if (!response.ok) throw new Error(`Weather HTTP ${response.status}${response.status === 404 ? ' (the weather function is not served here; use the Vercel deployment or vercel dev)' : ''}`);
            const body = await response.text();
            if (body.length > 16_384) throw new Error(msg('Malformed weather manifest'));
            const snapshot = validateWeatherSnapshot(JSON.parse(body), product);
            // Say why, when the proxy knows: "unavailable" alone leaves nothing to act on.
            if (snapshot.unavailable) throw new Error(snapshot.detail ? `Weather source unavailable (${snapshot.detail})` : msg('Weather source unavailable; previous observation retained'));
            return snapshot;
          },
          { signal, timeoutMs },
        );
      } catch (error) {
        // Swap the deadline's TimeoutError for the message the layer shows.
        if ((error as Error)?.name === 'TimeoutError' && !signal?.aborted) throw new Error(msg('Weather request timed out'));
        throw error;
      }
    },
  };
}
