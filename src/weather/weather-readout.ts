// The Weather readout: the weather at the middle of the map, read when the map holds still. Ported from
// Bilawal-gods-eye (src/ui/viewWeather.js, src/ui/spotConditions.js). The original asks the application's
// own brief service for the reading; firstlight has none, so the reading comes from Open-Meteo (free, keyless).
import { requestWithDeadline } from './weather-source';

const pageVisible = () => globalThis.document?.visibilityState !== 'hidden';
const SETTLE_MS = 400;
const READ_TIMEOUT_MS = 15_000;
const CARD_WEATHER_FRESH_MS = 5 * 60_000;
const WEATHER_RETRY_MS = 60_000;
const REFRESH_MS = 11 * 60_000;

export type Reading = {
  temperatureC: number;
  apparentC: number | null;
  humidity: number | null;
  windMs: number | null;
  windDeg: number | null;
  cloud: number | null;
  precipMm: number | null;
  pressureHpa: number | null;
  code: number | null;
  observedAt: string | null;
  timeZone: string | null;
  utcOffsetSeconds: number | null;
};

export type Brief = { coordinates?: { latitude: number; longitude: number }; weather?: Reading | null; retrievedAt?: string };
export type Zone = { point: string; timeZone: string | null; utcOffsetSeconds: number | null };
export type ReadoutState = { reading: Reading | null; failed: boolean; zone: Zone | null; freshnessAt: number | null; pending: boolean };
export type ReadoutInput = { shown: boolean; moving: boolean; mountId: number | null; center: { lat: number; lon: number } };
export type ReadFn = (lat: number, lon: number, options: { signal: AbortSignal; exactPoint: boolean }) => Promise<Brief | null | undefined>;

// The point-weather request sends coordinates to five decimal places.
export function weatherPoint(center: { lat?: number; lon?: number } | null | undefined): string {
  return center && Number.isFinite(center.lat) && Number.isFinite(center.lon) ? `${Number(center.lat!.toFixed(5))},${Number(center.lon!.toFixed(5))}` : '';
}

function weatherAtRequestedPoint(brief: Brief | null | undefined, point: string): boolean {
  const coords = brief?.coordinates;
  return !coords || weatherPoint({ lat: coords.latitude, lon: coords.longitude }) === point;
}

type Result = { reading: Reading | null; zone: Zone | null; freshnessAt: number | null };
const MISS: Result = Object.freeze({ reading: null, zone: null, freshnessAt: null });

function freshnessOf(reading: Reading, brief: Brief): number {
  const observed = Date.parse(reading.observedAt ?? '');
  if (Number.isFinite(observed)) return observed;
  const retrieved = Date.parse(brief.retrievedAt ?? '');
  return Number.isFinite(retrieved) ? retrieved : Date.now();
}

// Hosts may share weather across a cell, but its zone belongs to the observed point.
async function readPointWeather(read: (signal: AbortSignal) => Promise<Brief | null | undefined>, point: string, signal: AbortSignal): Promise<Result> {
  const brief = await requestWithDeadline(read, { signal, timeoutMs: READ_TIMEOUT_MS }).catch(() => null);
  const reading = Number.isFinite(brief?.weather?.temperatureC) ? (brief?.weather ?? null) : null;
  const zone = reading && weatherAtRequestedPoint(brief, point) ? { point, timeZone: reading.timeZone, utcOffsetSeconds: reading.utcOffsetSeconds } : null;
  return { reading, zone, freshnessAt: reading && brief ? freshnessOf(reading, brief) : null };
}

type Entry = { users: number; settled: boolean; leave: () => void; inFlight?: Promise<Result>; result?: Result; readAt?: number; retryAt?: number };
const pointMemos = new WeakMap<object, Map<string, Entry>>();

function join(entry: Entry, signal?: AbortSignal): Promise<Result> {
  entry.users++;
  signal?.addEventListener('abort', entry.leave, { once: true });
  return entry.inFlight!;
}

/**
 * Point weather shared by whoever asks: one read per point in flight, its reading kept CARD_WEATHER_FRESH_MS,
 * no new read for WEATHER_RETRY_MS after a miss. Each reader passes its own signal; the read is cancelled
 * only once every reader has left, and readPointWeather's deadline bounds it.
 */
export function sharedPointWeather(owner: object, point: string, read: ReadFn & ((lat: number, lon: number, options: { signal: AbortSignal; exactPoint: boolean }) => Promise<Brief | null | undefined>), signal?: AbortSignal, center?: { lat: number; lon: number }): Promise<Result> {
  if (signal?.aborted) return Promise.resolve(MISS);
  let memo = pointMemos.get(owner);
  if (!memo) pointMemos.set(owner, (memo = new Map()));
  const now = Date.now();
  const known = memo.get(point);
  if (known?.inFlight) return join(known, signal);
  if (known?.result && now - (known.readAt ?? 0) < CARD_WEATHER_FRESH_MS) return Promise.resolve(known.result);
  if ((known?.retryAt ?? 0) > now) return Promise.resolve(MISS);
  const controller = new AbortController();
  const entry: Entry = { users: 0, settled: false, leave: () => {} };
  entry.leave = () => {
    if (--entry.users > 0 || entry.settled) return;
    controller.abort();
    if (memo.get(point) === entry) memo.delete(point);
  };
  const [lat, lon] = point.split(',').map(Number) as [number, number];
  const at = center ?? { lat, lon };
  entry.inFlight = readPointWeather(bounded => read(at.lat, at.lon, { signal: bounded, exactPoint: true }), point, controller.signal).then(result => {
    entry.settled = true;
    if (!controller.signal.aborted) {
      const stamp = Date.now();
      memo.set(point, result.reading ? { users: 0, settled: true, leave: () => {}, result, readAt: stamp } : { users: 0, settled: true, leave: () => {}, retryAt: stamp + WEATHER_RETRY_MS });
    }
    return result;
  });
  memo.delete(point);
  memo.set(point, entry);
  while (memo.size > 8) memo.delete(memo.keys().next().value as string);
  return join(entry, signal);
}

type Timer = ReturnType<typeof setTimeout>;
type Request = { point: string; mountId: number | null; controller: AbortController; timer: Timer | null };

/** Owns the observation of the map's centre and its scheduler. */
export function createViewWeather({
  read,
  publish,
  readCurrentInput,
  setTimeout: scheduleTimeout = (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms),
  clearTimeout: cancelTimeout = (timer: Timer) => globalThis.clearTimeout(timer),
}: {
  read: ReadFn;
  publish: (state: ReadoutState) => void;
  readCurrentInput: () => ReadoutInput;
  setTimeout?: (fn: () => void, ms: number) => Timer;
  clearTimeout?: (timer: Timer) => void;
}) {
  let point = '';
  let mountId: number | null = null;
  let deadline: number | null = null;
  let shown = false;
  let active: Request | null = null;
  let stopped = false;
  let state: ReadoutState = { reading: null, failed: false, zone: null, freshnessAt: null, pending: false };

  function setState(changes: Partial<ReadoutState>): void {
    if (stopped || (Object.keys(changes) as Array<keyof ReadoutState>).every(key => changes[key] === state[key])) return;
    state = { ...state, ...changes };
    publish(state);
  }

  function retire(): void {
    if (!active) return;
    const request = active;
    active = null;
    if (request.timer !== null) cancelTimeout(request.timer);
    request.controller.abort();
  }

  function matches(input: ReadoutInput, target: { mountId: number | null; point: string }): boolean {
    return input.shown && pageVisible() && !input.moving && input.mountId === target.mountId && weatherPoint(input.center) === target.point;
  }

  function currentInputFor(request: Request): ReadoutInput | null {
    if (stopped || active !== request) return null;
    // Live inputs can change before the bridge's batched update.
    const input = readCurrentInput();
    if (matches(input, request)) return input;
    retire();
    setState({ pending: false });
    return null;
  }

  async function settle(request: Request): Promise<void> {
    request.timer = null;
    const input = currentInputFor(request);
    if (!input) return;
    const { center } = input;
    const { signal } = request.controller;
    setState({ pending: true });
    if (active !== request) return;
    const { reading, zone, freshnessAt } = await readPointWeather(
      async bounded => {
        try {
          return await read(center.lat, center.lon, { signal: bounded, exactPoint: true });
        } finally {
          // Sample the live camera before a queued update can move it back.
          currentInputFor(request);
        }
      },
      request.point,
      signal,
    );
    if (!currentInputFor(request)) return;
    active = null;
    deadline = Date.now() + (reading ? REFRESH_MS : WEATHER_RETRY_MS);
    setState({ reading, failed: reading === null, zone, freshnessAt, pending: false });
  }

  function schedule(input: ReadoutInput): void {
    if (stopped || active || !point || mountId === null || !shown || !matches(input, { point, mountId }) || deadline !== null) return;
    const request: Request = { point, mountId, controller: new AbortController(), timer: null };
    active = request;
    request.timer = scheduleTimeout(() => void settle(request), SETTLE_MS);
  }

  function update(input: ReadoutInput): void {
    if (stopped) return;
    shown = input.shown;
    mountId = input.mountId;
    const nextPoint = weatherPoint(input.center);
    if (active && !matches(input, active)) retire();
    if (point !== nextPoint) {
      point = nextPoint;
      deadline = null;
      setState({ reading: null, failed: false, zone: null, freshnessAt: null, pending: false });
    } else {
      setState({ pending: !!active && state.pending });
    }
    schedule(input);
  }

  function pulse(): void {
    if (stopped) return;
    const input = readCurrentInput();
    if (!input.shown || !pageVisible()) return;
    // Only a visible pulse makes a completed reading eligible for renewal. Once due, work stays eligible if a move or hide cancels the request.
    if (deadline !== null && Date.now() >= deadline) deadline = null;
    schedule(input);
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    retire();
  }

  return { update, pulse, stop };
}

/* ── Open-Meteo ────────────────────────────────────────────────────────────────────────────────── */

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The weather at a point, from Open-Meteo (free, keyless). */
export async function readOpenMeteo(lat: number, lon: number, { signal }: { signal?: AbortSignal } = {}): Promise<Brief | null> {
  const fields = 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,weather_code';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=${fields}&wind_speed_unit=ms&timezone=auto`;
  const response = await fetch(url, { signal });
  if (!response.ok) return null;
  const body = (await response.json()) as { current?: Record<string, unknown>; timezone?: string; utc_offset_seconds?: number };
  const current = body.current;
  const temperatureC = num(current?.temperature_2m);
  if (!current || temperatureC === null) return null;
  const offset = num(body.utc_offset_seconds);
  // `time` is local to the point, without a zone: the offset gives the instant.
  const local = typeof current.time === 'string' ? Date.parse(current.time.length === 16 ? `${current.time}:00Z` : `${current.time}Z`) : NaN;
  const observedAt = Number.isFinite(local) ? new Date(local - (offset ?? 0) * 1000).toISOString() : null;
  return {
    coordinates: { latitude: lat, longitude: lon },
    retrievedAt: new Date().toISOString(),
    weather: {
      temperatureC,
      apparentC: num(current.apparent_temperature),
      humidity: num(current.relative_humidity_2m),
      windMs: num(current.wind_speed_10m),
      windDeg: num(current.wind_direction_10m),
      cloud: num(current.cloud_cover),
      precipMm: num(current.precipitation),
      pressureHpa: num(current.pressure_msl),
      code: num(current.weather_code),
      observedAt,
      timeZone: typeof body.timezone === 'string' ? body.timezone : null,
      utcOffsetSeconds: offset,
    },
  };
}

const CONDITIONS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Dense drizzle',
  56: 'Freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Heavy freezing rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light showers',
  81: 'Showers',
  82: 'Violent showers',
  85: 'Snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Thunderstorm with heavy hail',
};

/** The WMO weather code in words. */
export function weatherConditionText(code: number | null | undefined): string {
  return (code !== null && code !== undefined && CONDITIONS[code]) || 'Current conditions';
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The compass point a wind blows from. */
export function compass(degrees: number | null | undefined): string {
  if (degrees === null || degrees === undefined || !Number.isFinite(degrees)) return '';
  return POINTS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16]!;
}
