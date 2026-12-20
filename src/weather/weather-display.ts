// A weather source can describe its own products (credit, units, coverage, legend) in the optional `display`
// object of a product manifest. Each field is checked on its own: an absent or invalid field is dropped, and
// the layer keeps its built-in text for it. Units and legend describe the same scale, so they are kept only
// together. Accepted text is source data, shown as is. Ported from Bilawal-gods-eye
// (src/layers/weather/display.js).

const TEXT_LIMITS = { source: 60, credit: 200, units: 40, coverage: 48, info: 600 } as const;
const LEGEND_MIN = 2;
const LEGEND_MAX = 16;
const LEGEND_LABEL_MAX = 16;
// Control and line-break characters, plus invisible or format characters: soft hyphen, combining grapheme
// joiner, Arabic letter mark, Mongolian vowel separator, zero-width, direction-mark, bidi embedding, override
// and isolate, variation selector, byte-order and tag characters.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufe00-\ufe0f\ufeff\u{e0000}-\u{e007f}]/u;
const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const SCALE_NUMBER = /^-?(\d+(?:\.(\d+))?)\+?$/;
const COLOR = /^#[0-9a-f]{6}$/i;

export type Extent = { west: number; south: number; east: number; north: number };
export type LegendStops = ReadonlyArray<readonly [string, string]>;
export type WeatherDisplay = {
  source?: string;
  credit?: string;
  units?: string;
  coverage?: string;
  info?: string;
  legend?: LegendStops;
  extent?: Extent;
};

const EMPTY: WeatherDisplay = Object.freeze({});
const cache = new WeakMap<object, WeatherDisplay>();

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max && !CONTROL.test(trimmed) ? trimmed : undefined;
}

/** A source name a weather feed supplies itself, held to the same rule as a manifest's `display.source`. */
export function weatherSourceName(value: unknown): string | undefined {
  return text(value, TEXT_LIMITS.source);
}

/** Whether a label the legend formats as a number reads back exactly as given. */
function exactScaleLabel(label: string): boolean {
  const match = SCALE_NUMBER.exec(label);
  if (!match) return true;
  const magnitude = Number(match[1]);
  return magnitude <= Number.MAX_SAFE_INTEGER && magnitude.toFixed(match[2]?.length ?? 0) === match[1];
}

function number(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const label = String(value);
  return DECIMAL.test(label) && label.length <= LEGEND_LABEL_MAX ? label : undefined;
}

function legend(value: unknown): LegendStops | undefined {
  if (!Array.isArray(value) || value.length < LEGEND_MIN || value.length > LEGEND_MAX) return undefined;
  const stops: Array<readonly [string, string]> = [];
  for (const stop of value) {
    if (!stop || typeof stop !== 'object') return undefined;
    const entry = stop as { label?: unknown; color?: unknown };
    const label = typeof entry.label === 'number' ? number(entry.label) : text(entry.label, LEGEND_LABEL_MAX);
    if (label === undefined || !exactScaleLabel(label)) return undefined;
    if (typeof entry.color !== 'string' || !COLOR.test(entry.color)) return undefined;
    stops.push(Object.freeze([label, entry.color] as const));
  }
  return Object.freeze(stops);
}

function extent(value: unknown): Extent | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { west, south, east, north } = value as Record<string, unknown>;
  if (typeof west !== 'number' || typeof south !== 'number' || typeof east !== 'number' || typeof north !== 'number') return undefined;
  if (![west, south, east, north].every(Number.isFinite) || west < -180 || west > 180 || east < -180 || east > 180 || south < -90 || north > 90 || south >= north) return undefined;
  // No width: one meridian, including 180 to -180 across the antimeridian.
  if (west === east || west - east >= 360) return undefined;
  // West greater than east crosses the antimeridian.
  return Object.freeze({ west, south, east, north });
}

/** The valid display fields of a weather manifest; `{}` when it has none. */
export function weatherDisplay(manifest: { display?: unknown } | null | undefined): WeatherDisplay {
  const display = manifest?.display;
  if (!manifest || !display || typeof display !== 'object' || Array.isArray(display)) return EMPTY;
  const known = cache.get(manifest);
  if (known) return known;
  const raw = display as Record<string, unknown>;
  const result: WeatherDisplay = {};
  for (const [key, max] of Object.entries(TEXT_LIMITS) as Array<[keyof typeof TEXT_LIMITS, number]>) {
    const value = text(raw[key], max);
    if (value !== undefined) result[key] = value;
  }
  const stops = legend(raw.legend);
  if (stops && result.units !== undefined) result.legend = stops;
  else delete result.units;
  const box = extent(raw.extent);
  if (box) result.extent = box;
  Object.freeze(result);
  cache.set(manifest, result);
  return result;
}

/** Whether a longitude/latitude falls inside an extent, across the antimeridian too. */
export function insideExtent({ west, south, east, north }: Extent, lon: number, lat: number): boolean {
  if (lat < south || lat > north) return false;
  return west < east ? lon >= west && lon <= east : lon >= west || lon <= east;
}
