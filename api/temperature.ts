// Global 2 m air temperature from NOAA GFS, painted as map tiles. Ported from
// Aegis Martin (MIT License): src/lib/temperature-field.ts and
// src/app/api/temperature/tile/route.ts, with the GRIB2 reader from
// src/lib/wind-field.ts, in one file so this Vercel function at
// /api/temperature has no local imports. The PNG encoder is new: it uses the
// CompressionStream the runtime already has, so there is nothing to install.
//
// The colour ramp below is also in src/temperature-scale.ts, which draws the
// scale beside the map. Change the two together.
//
//   GET /api/temperature?z=&x=&y=   one 256 px PNG tile
//   GET /api/temperature?format=data  the whole grid as raw 32-bit floats (degrees C),
//                                     for the isotherms drawn in the browser
//   GET /api/temperature?format=data&field=pressure
//                                     sea-level pressure (hPa) in the same shape, for the
//                                     isobars. It lives here to stay within the function limit.
//   GET /api/temperature?format=data&field=radar
//                                     0.25 degree simulated radar reflectivity, one byte a
//                                     point (dBZ x 4), gzipped; &at= picks the hour, in hours
//                                     since 1970, from now to a day ahead
//   GET /api/temperature?format=data&field=humidity
//                                     relative humidity at 2 m, served the same way (% x 2)
//   GET /api/temperature?format=data&field=solar
//                                     sunlight reaching the ground over the hour, the same way
//                                     (W/m2 / 4)
//   GET /api/temperature?format=data&field=cape
//                                     convective available potential energy at the surface,
//                                     the same way (J/kg / 30)
//   GET /api/temperature            which GFS run the field comes from

export interface GribField {
  /** WMO parameter category and number: 0/0 is temperature. */
  category: number;
  parameter: number;
  ni: number;
  nj: number;
  la1: number;
  lo1: number;
  di: number;
  dj: number;
  values: Float32Array;
}

/** GRIB2 stores signed integers as sign and magnitude, not two's complement. */
function signMag(value: number, bits: number): number {
  const top = 2 ** (bits - 1);
  return value >= top ? -(value - top) : value;
}

class Bits {
  private bit = 0;
  private buf: Uint8Array;
  private byte: number;
  constructor(buf: Uint8Array, byte: number) {
    this.buf = buf;
    this.byte = byte;
  }
  read(n: number): number {
    let out = 0;
    for (let i = 0; i < n; i++) {
      const b = (this.buf[this.byte] >> (7 - this.bit)) & 1;
      out = out * 2 + b;
      if (++this.bit === 8) { this.bit = 0; this.byte++; }
    }
    return out;
  }
  align(): void {
    if (this.bit) { this.bit = 0; this.byte++; }
  }
}

function readUint(buf: Uint8Array, at: number, n: number): number {
  let out = 0;
  for (let i = 0; i < n; i++) out = out * 256 + buf[at + i];
  return out;
}

/** Template 5.3 / 7.3: grouped values, then the spatial differencing undone. */
function unpackComplex(buf: Uint8Array, s5: number, s7: number, s7len: number): Float32Array {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = readUint(buf, s5 + 5, 4);
  const R = view.getFloat32(s5 + 11);
  const E = signMag(readUint(buf, s5 + 15, 2), 16);
  const D = signMag(readUint(buf, s5 + 17, 2), 16);
  const refBits = buf[s5 + 19];
  const missingMgmt = buf[s5 + 22];
  const NG = readUint(buf, s5 + 31, 4);
  const widthRef = buf[s5 + 35];
  const widthBits = buf[s5 + 36];
  const lenRef = readUint(buf, s5 + 37, 4);
  const lenInc = buf[s5 + 41];
  const lastLen = readUint(buf, s5 + 42, 4);
  const lenBits = buf[s5 + 46];
  const order = buf[s5 + 47];
  const extraOctets = buf[s5 + 48];
  if (missingMgmt !== 0) throw new Error('GRIB2: missing-value groups are not supported');
  if (order !== 1 && order !== 2) throw new Error(`GRIB2: spatial differencing order ${order}`);

  let at = s7 + 5;
  const extra = (): number => {
    const v = signMag(readUint(buf, at, extraOctets), extraOctets * 8);
    at += extraOctets;
    return v;
  };
  const ival1 = extra();
  const ival2 = order === 2 ? extra() : 0;
  const minsd = extra();

  const bits = new Bits(buf, at);
  const refs = new Array<number>(NG);
  for (let g = 0; g < NG; g++) refs[g] = bits.read(refBits);
  bits.align();
  const widths = new Array<number>(NG);
  for (let g = 0; g < NG; g++) widths[g] = widthRef + bits.read(widthBits);
  bits.align();
  const lens = new Array<number>(NG);
  for (let g = 0; g < NG; g++) lens[g] = lenRef + lenInc * bits.read(lenBits);
  lens[NG - 1] = lastLen;
  bits.align();

  const ifld = new Float64Array(count);
  let n = 0;
  for (let g = 0; g < NG; g++) {
    const w = widths[g];
    for (let k = 0; k < lens[g] && n < count; k++) ifld[n++] = refs[g] + (w ? bits.read(w) : 0);
  }
  if (n !== count) throw new Error(`GRIB2: unpacked ${n} of ${count} values`);
  if (at > s7 + s7len) throw new Error('GRIB2: data section overrun');

  if (order === 1) {
    ifld[0] = ival1;
    for (let i = 1; i < count; i++) ifld[i] = ifld[i] + minsd + ifld[i - 1];
  } else {
    ifld[0] = ival1;
    ifld[1] = ival2;
    for (let i = 2; i < count; i++) ifld[i] = ifld[i] + minsd + 2 * ifld[i - 1] - ifld[i - 2];
  }

  const out = new Float32Array(count);
  const bin = 2 ** E;
  const dec = 10 ** -D;
  for (let i = 0; i < count; i++) out[i] = (R + ifld[i] * bin) * dec;
  return out;
}

/** Every field in a GRIB2 file, one per message. */
export function decodeGrib2(input: Uint8Array): GribField[] {
  const buf = input;
  const fields: GribField[] = [];
  let offset = 0;
  while (offset + 16 <= buf.length) {
    if (String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]) !== 'GRIB') {
      throw new Error(`GRIB2: no message at byte ${offset}`);
    }
    if (buf[offset + 7] !== 2) throw new Error('GRIB2: not edition 2');
    const total = readUint(buf, offset + 8, 8);
    const end = offset + total;
    let p = offset + 16;
    let grid: Omit<GribField, 'category' | 'parameter' | 'values'> | null = null;
    let category = -1;
    let parameter = -1;
    let s5 = -1;
    while (p + 5 <= end - 4) {
      const len = readUint(buf, p, 4);
      const num = buf[p + 4];
      if (num === 3) {
        const template = readUint(buf, p + 12, 2);
        if (template !== 0) throw new Error(`GRIB2: grid template ${template}`);
        if (buf[p + 71] !== 0) throw new Error('GRIB2: unexpected scanning mode');
        grid = {
          ni: readUint(buf, p + 30, 4),
          nj: readUint(buf, p + 34, 4),
          la1: signMag(readUint(buf, p + 46, 4), 32) / 1e6,
          lo1: signMag(readUint(buf, p + 50, 4), 32) / 1e6,
          di: readUint(buf, p + 63, 4) / 1e6,
          dj: readUint(buf, p + 67, 4) / 1e6,
        };
      } else if (num === 4) {
        category = buf[p + 9];
        parameter = buf[p + 10];
      } else if (num === 5) {
        const template = readUint(buf, p + 9, 2);
        if (template !== 3) throw new Error(`GRIB2: data template ${template}`);
        s5 = p;
      } else if (num === 6) {
        if (buf[p + 5] !== 255) throw new Error('GRIB2: bitmaps are not supported');
      } else if (num === 7) {
        if (!grid || s5 < 0) throw new Error('GRIB2: data before its grid');
        fields.push({ ...grid, category, parameter, values: unpackComplex(buf, s5, p, len) });
      }
      p += len;
    }
    offset = end;
  }
  return fields;
}

/* ── The field ────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The data is a coarse, regular lat/lng grid of 2 m air temperatures. A tile is
 * painted by reading the grid straight at each pixel (bilinear, wrapping at the
 * antimeridian) and colouring it, so the field is smooth at any zoom and needs
 * no intermediate image, land mask or reprojection step.
 */

/** Degrees between grid points: the grid of the GFS file downloaded below. */
export const GRID_STEP = 1;
/** The grid, and the field, stop at this latitude either side of the equator. */
export const LAT_MAX = 80;
export const TILE = 256;

export type Rgb = [number, number, number];

/** C to colour. Cold blues and violets, a pale middle, then oranges to dark red. */
export const RAMP: ReadonlyArray<readonly [number, Rgb]> = [
  [-40, [58, 12, 120]],
  [-25, [48, 60, 170]],
  [-10, [40, 130, 220]],
  [0, [120, 200, 240]],
  [10, [150, 225, 170]],
  [18, [250, 245, 200]],
  [25, [250, 200, 90]],
  [32, [240, 120, 40]],
  [40, [200, 30, 30]],
  [48, [120, 0, 30]],
];

/** The ramp's colour at a temperature; beyond either end, the end colour. */
export function colorAt(t: number): Rgb {
  if (t <= RAMP[0][0]) return [...RAMP[0][1]];
  const last = RAMP[RAMP.length - 1];
  if (t >= last[0]) return [...last[1]];
  for (let i = 1; i < RAMP.length; i++) {
    const [t1, c1] = RAMP[i];
    if (t > t1) continue;
    const [t0, c0] = RAMP[i - 1];
    const f = (t - t0) / (t1 - t0);
    return [0, 1, 2].map(k => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as Rgb;
  }
  return [...last[1]];
}

export function gridDims(step = GRID_STEP): { rows: number; cols: number } {
  return { rows: Math.floor((2 * LAT_MAX) / step) + 1, cols: Math.round(360 / step) };
}

/** The fields this function serves: how to ask NOMADS for each, how to find it, and its unit here. */
export const FIELDS = {
  temperature: { query: '&var_TMP=on&lev_2_m_above_ground=on', category: 0, parameter: 0, convert: (k: number) => k - 273.15 },
  pressure: { query: '&var_PRMSL=on&lev_mean_sea_level=on', category: 3, parameter: 1, convert: (pa: number) => pa / 100 },
};
export type FieldKind = keyof typeof FIELDS;

/**
 * A global GFS 2 m temperature field (kelvin, rows north to south from 90 degrees,
 * columns eastward from 0 degrees) as the grid sample() reads: degrees C, south
 * to north from -LAT_MAX, west to east from -180 degrees. `convert` changes the unit, so
 * another field on the same grid (pressure) can be read the same way.
 */
export function gridFromGfs(field: { ni: number; nj: number; la1: number; lo1: number; values: ArrayLike<number> }, convert = FIELDS.temperature.convert): Float32Array {
  const { rows, cols } = gridDims();
  const { ni, nj, la1, lo1, values } = field;
  if (ni !== cols || nj !== 180 / GRID_STEP + 1 || la1 !== 90 || lo1 !== 0 || values.length !== ni * nj) {
    throw new Error('Unexpected GFS grid');
  }
  const out = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const north = Math.round((90 - (-LAT_MAX + r * GRID_STEP)) / GRID_STEP);
    for (let c = 0; c < cols; c++) out[r * cols + c] = convert(values[north * ni + ((c + cols / 2) % cols)]);
  }
  return out;
}

/**
 * The field at a point: bilinear between the four surrounding grid values,
 * wrapping in longitude. Missing (NaN) corners are left out and the rest
 * re-weighted; NaN if none of the four is known or the point is past LAT_MAX.
 */
export function sample(values: ArrayLike<number>, lat: number, lng: number, step = GRID_STEP): number {
  const { rows, cols } = gridDims(step);
  if (!(lat >= -LAT_MAX && lat <= LAT_MAX)) return NaN;
  const fy = (lat + LAT_MAX) / step;
  const y0 = Math.min(rows - 2, Math.floor(fy));
  const ty = fy - y0;
  const fx = ((((lng + 180) / step) % cols) + cols) % cols;
  const x0 = Math.floor(fx) % cols;
  const x1 = (x0 + 1) % cols;
  const tx = fx - Math.floor(fx);

  const corners: [number, number][] = [
    [values[y0 * cols + x0], (1 - tx) * (1 - ty)],
    [values[y0 * cols + x1], tx * (1 - ty)],
    [values[(y0 + 1) * cols + x0], (1 - tx) * ty],
    [values[(y0 + 1) * cols + x1], tx * ty],
  ];
  let sum = 0;
  let weight = 0;
  for (const [v, w] of corners) {
    if (Number.isFinite(v) && w > 0) { sum += v * w; weight += w; }
  }
  return weight > 0 ? sum / weight : NaN;
}

/** Latitude (degrees) of a Web-Mercator tile row, `fy` being the row in tile units. */
export function mercatorLat(fy: number, z: number): number {
  const n = 2 ** z;
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * fy) / n))) * 180) / Math.PI;
}

/** One 256 px Web-Mercator tile as RGBA bytes. Pixels with no data are transparent. */
export function renderTileRGBA(values: ArrayLike<number>, z: number, x: number, y: number, step = GRID_STEP): Uint8Array {
  const n = 2 ** z;
  const out = new Uint8Array(TILE * TILE * 4);
  for (let py = 0; py < TILE; py++) {
    const lat = mercatorLat(y + (py + 0.5) / TILE, z);
    // Fade out over the last few degrees so the field doesn't end in a hard line.
    const edge = Math.min(1, Math.max(0, (LAT_MAX - Math.abs(lat)) / 4));
    if (edge <= 0) continue;
    for (let px = 0; px < TILE; px++) {
      const lng = ((x + (px + 0.5) / TILE) / n) * 360 - 180;
      const t = sample(values, lat, lng, step);
      if (!Number.isFinite(t)) continue;
      const [r, g, b] = colorAt(t);
      const i = (py * TILE + px) * 4;
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = Math.round(255 * edge);
    }
  }
  return out;
}

/* ── The field as data ──────────────────────────────────────────────────────────────────────────── */

/**
 * Where the data image sits on the globe, as west, south, east, north. Each grid point is
 * the middle of a pixel, so the edges lie half a step beyond the outermost points.
 */
export const DATA_BOUNDS: [number, number, number, number] = [
  -180 - GRID_STEP / 2,
  -LAT_MAX - GRID_STEP / 2,
  180 - GRID_STEP / 2,
  LAT_MAX + GRID_STEP / 2,
];

/**
 * The grid as an image for the browser's weather layers: the same degrees C, but the northern
 * row first, as image rows run, where the grid above runs south to north. Columns go west to
 * east from -180 degrees, as before.
 */
export function gridToImage(values: ArrayLike<number>): Float32Array {
  const { rows, cols } = gridDims();
  const out = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const from = (rows - 1 - r) * cols;
    for (let c = 0; c < cols; c++) out[r * cols + c] = values[from + c];
  }
  return out;
}

/* ── Radar, humidity, solar and CAPE ────────────────────────────────────────────────────────────────────────────────────── */

/** These grids are finer than the others: their detail is the point of them. */
const RADAR_STEP = 0.25;
export const RADAR_BOUNDS: [number, number, number, number] = [
  -180 - RADAR_STEP / 2,
  -LAT_MAX - RADAR_STEP / 2,
  180 - RADAR_STEP / 2,
  LAT_MAX + RADAR_STEP / 2,
];

/** The 0.25 degree fields: how to ask NOMADS for each, and what its value is multiplied by to fit a byte. */
export const FINE_FIELDS = {
  radar: { query: '&var_REFD=on&lev_1000_m_above_ground=on', scale: 4 },
  humidity: { query: '&var_RH=on&lev_2_m_above_ground=on', scale: 2 },
  solar: { query: '&var_DSWRF=on&lev_surface=on', scale: 0.25 },
  cape: { query: '&var_CAPE=on&lev_surface=on', scale: 1 / 30 },
};
type FineKind = keyof typeof FINE_FIELDS;

/**
 * A global 0.25 degree reflectivity field (dBZ, rows north to south from 90 degrees, columns
 * eastward from 0) as bytes of dBZ x 4: north row first, west to east from -180 degrees. No echo
 * (GFS says -20 dBZ) and anything below 0 become 0.
 */
export function radarBytes(field: { ni: number; nj: number; la1: number; lo1: number; values: ArrayLike<number> }, scale = FINE_FIELDS.radar.scale): { data: Uint8Array; width: number; height: number } {
  const { ni, nj, la1, lo1, values } = field;
  if (ni !== 360 / RADAR_STEP || nj !== 180 / RADAR_STEP + 1 || la1 !== 90 || lo1 !== 0 || values.length !== ni * nj) {
    throw new Error('Unexpected GFS grid');
  }
  const height = (2 * LAT_MAX) / RADAR_STEP + 1;
  const top = (90 - LAT_MAX) / RADAR_STEP;
  const data = new Uint8Array(ni * height);
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < ni; c++) {
      data[r * ni + c] = Math.min(255, Math.max(0, Math.round(values[(top + r) * ni + ((c + ni / 2) % ni)] * scale)));
    }
  }
  return { data, width: ni, height };
}

type Radar = { packed: Uint8Array; width: number; height: number; at: number; valid: number };
/** By field and forecast hour, gzipped: a day of frames is a few megabytes at most. */
const radarFrames = new Map<string, Radar>();
const radarInflight = new Map<string, Promise<Radar>>();
const RADAR_FRAMES_KEPT = 18;

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * GFS gives sunlight as the average since the last 6-hour mark, so hour 9 covers 6 to 9. This takes
 * the last hour out of that average, given the one an hour shorter, so each frame shows one hour.
 */
export function hourlyMean(fh: number, average: ArrayLike<number>, previous: ArrayLike<number> | null): ArrayLike<number> {
  const hours = ((fh - 1) % 6) + 1;
  if (hours === 1 || !previous) return average;
  const out = new Float32Array(average.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, average[i]! * hours - previous[i]! * (hours - 1));
  return out;
}

/** One 0.25 degree field from one run, or null if NOMADS has not posted it yet. */
async function fineField(kind: FineKind, cycle: number, fh: number): Promise<GribField | null> {
  const t = new Date(cycle);
  const ymd = t.toISOString().slice(0, 10).replace(/-/g, '');
  const hh = String(t.getUTCHours()).padStart(2, '0');
  const url = 'https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl'
    + `?dir=%2Fgfs.${ymd}%2F${hh}%2Fatmos&file=gfs.t${hh}z.pgrb2.0p25.f${String(fh).padStart(3, '0')}`
    + FINE_FIELDS[kind].query;
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT), cache: 'no-store' });
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`NOMADS ${res.status}`);
  // The filter leaves one field in the file.
  const [field] = decodeGrib2(new Uint8Array(await res.arrayBuffer()));
  if (!field) throw new Error(`No ${kind} in the GFS file`);
  return field;
}

/** One field for one hour (in hours since 1970), from the newest run that has it. */
async function buildRadar(kind: FineKind, hour: number): Promise<Radar> {
  const now = Date.now();
  for (const cycle of gfsRuns(now)) {
    const fh = hour - cycle / HOUR;
    const field = await fineField(kind, cycle, fh);
    if (!field) continue;
    if (kind === 'solar' && (fh - 1) % 6 !== 0) {
      const previous = await fineField(kind, cycle, fh - 1);
      if (!previous) continue;
      field.values = Float32Array.from(hourlyMean(fh, field.values, previous.values));
    }
    const { data, width, height } = radarBytes(field, FINE_FIELDS[kind].scale);
    return { packed: await gzip(data), width, height, at: now, valid: hour * HOUR };
  }
  throw new Error('No GFS run available');
}

async function getRadar(kind: FineKind, hour: number): Promise<Radar> {
  const key = `${kind}:${hour}`;
  const held = radarFrames.get(key);
  if (held && Date.now() - held.at < TTL_MS) return held;
  let pending = radarInflight.get(key);
  if (!pending) {
    pending = buildRadar(kind, hour)
      .then(frame => {
        radarFrames.delete(key);
        radarFrames.set(key, frame);
        for (const old of radarFrames.keys()) {
          if (radarFrames.size <= RADAR_FRAMES_KEPT) break;
          radarFrames.delete(old);
        }
        return frame;
      })
      .finally(() => { radarInflight.delete(key); });
    radarInflight.set(key, pending);
  }
  try {
    return await pending;
  } catch (e) {
    if (held) return held;
    throw e;
  }
}

/* ── PNG ────────────────────────────────────────────────────────────────────────────────────── */

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A PNG chunk: length, type, data, and the checksum of type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** zlib, which is what a PNG's image data is. */
async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A square RGBA image as a PNG. Each row is stored as its difference from the pixel to its left, which packs smooth colour well. */
export async function encodePng(rgba: Uint8Array, size: number): Promise<Uint8Array> {
  const stride = size * 4;
  const raw = new Uint8Array((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (stride + 1);
    raw[row] = 1; // filter type 1: Sub
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? rgba[y * stride + i - 4] : 0;
      raw[row + 1 + i] = (rgba[y * stride + i] - left) & 0xff;
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  header[8] = 8; // bits per channel
  header[9] = 6; // colour type: RGBA
  const parts = [PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/* ── The data ───────────────────────────────────────────────────────────────────────────────────── */

const HOUR = 3600_000;
/** One download serves every tile for this long. */
const TTL_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT = 30_000;
const MAX_Z = 8;

/** NOMADS' filter for one GFS file, cut down to the one field asked for. */
function gfsUrl(kind: FieldKind, cycle: number, fh: number): string {
  const t = new Date(cycle);
  const ymd = t.toISOString().slice(0, 10).replace(/-/g, '');
  const hh = String(t.getUTCHours()).padStart(2, '0');
  const fff = String(fh).padStart(3, '0');
  return 'https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl'
    + `?dir=%2Fgfs.${ymd}%2F${hh}%2Fatmos&file=gfs.t${hh}z.pgrb2.1p00.f${fff}`
    + FIELDS[kind].query;
}

/**
 * The newest GFS runs worth asking for, newest first. A run lands on NOMADS
 * about four hours after its nominal time, so start five hours back.
 */
function gfsRuns(now: number, count = 3): number[] {
  const start = Math.floor((now - 5 * HOUR) / (6 * HOUR)) * 6 * HOUR;
  return Array.from({ length: count }, (_, i) => start - i * 6 * HOUR);
}

type Grid = { values: Float32Array; at: number; run: number; valid: number };
const cached: Partial<Record<FieldKind, Grid>> = {};
const inflight: Partial<Record<FieldKind, Promise<Grid>>> = {};

/** The forecast for now from the newest GFS run that NOMADS has. */
async function build(kind: FieldKind): Promise<Grid> {
  const now = Date.now();
  const { category, parameter, convert } = FIELDS[kind];
  for (const cycle of gfsRuns(now)) {
    // The 1 degree files come every three forecast hours.
    const fh = Math.round((now - cycle) / (3 * HOUR)) * 3;
    const res = await fetch(gfsUrl(kind, cycle, fh), { signal: AbortSignal.timeout(FETCH_TIMEOUT), cache: 'no-store' });
    // 403 and 404: not posted yet, so try the run before.
    if (res.status === 403 || res.status === 404) continue;
    if (!res.ok) throw new Error(`NOMADS ${res.status}`);
    const field = decodeGrib2(new Uint8Array(await res.arrayBuffer())).find(f => f.category === category && f.parameter === parameter);
    if (!field) throw new Error(`No ${kind} in the GFS file`);
    return { values: gridFromGfs(field, convert), at: now, run: cycle, valid: cycle + fh * HOUR };
  }
  throw new Error('No GFS run available');
}

/** A fresh grid if we have one; else fetch it (once, however many ask); else the stale one. */
async function getGrid(kind: FieldKind = 'temperature'): Promise<Grid> {
  const held = cached[kind];
  if (held && Date.now() - held.at < TTL_MS) return held;
  const pending = (inflight[kind] ??= build(kind)
    .then(grid => (cached[kind] = grid))
    .finally(() => { delete inflight[kind]; }));
  try {
    return await pending;
  } catch (e) {
    if (held) return held;
    throw e;
  }
}

function int(raw: string | null): number | null {
  return raw !== null && /^\d{1,3}$/.test(raw) ? Number(raw) : null;
}

const iso = (t: number) => new Date(t).toISOString();

export async function GET(request: Request) {
  const q = new URL(request.url, 'http://localhost').searchParams;

  // A whole grid, for the browser to draw isotherms or isobars from.
  if (q.get('format') === 'data') {
    const kind = q.get('field') ?? 'temperature';
    if (kind === 'radar' || kind === 'humidity' || kind === 'solar' || kind === 'cape') {
      const nowHour = Math.floor(Date.now() / HOUR);
      const hour = Number(q.get('at') ?? nowHour);
      if (!Number.isInteger(hour) || hour < nowHour - 2 || hour > nowHour + 27) return Response.json({ error: 'Bad hour' }, { status: 400 });
      try {
        const { packed, width, height, valid } = await getRadar(kind, hour);
        return new Response(packed, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'Cache-Control': 'public, max-age=600, s-maxage=1800, stale-while-revalidate=3600',
            'X-Grid-Width': String(width),
            'X-Grid-Height': String(height),
            'X-Grid-Bounds': RADAR_BOUNDS.join(','),
            'X-Field-Valid': iso(valid),
          },
        });
      } catch (e) {
        console.warn(`[${kind}]`, e);
        return Response.json({ error: 'Field data unavailable' }, { status: 503 });
      }
    }
    if (kind !== 'temperature' && kind !== 'pressure') return Response.json({ error: 'Unknown field' }, { status: 400 });
    try {
      const { values, at } = await getGrid(kind);
      const { rows, cols } = gridDims();
      return new Response(gridToImage(values), {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Cache-Control': 'public, max-age=600, s-maxage=1800, stale-while-revalidate=3600',
          'X-Grid-Width': String(cols),
          'X-Grid-Height': String(rows),
          'X-Grid-Bounds': DATA_BOUNDS.join(','),
          'X-Field-Updated': iso(at),
        },
      });
    } catch (e) {
      console.warn('[temperature]', e);
      return Response.json({ error: 'Field data unavailable' }, { status: 503 });
    }
  }

  // No tile asked for: say which model run the field comes from.
  if (!q.has('z') && !q.has('x') && !q.has('y')) {
    try {
      const grid = await getGrid();
      return Response.json({ run: iso(grid.run), valid: iso(grid.valid), updated: iso(grid.at) }, {
        headers: { 'Cache-Control': 'public, max-age=300' },
      });
    } catch (e) {
      console.warn('[temperature]', e);
      return Response.json({ error: 'Temperature data unavailable' }, { status: 502 });
    }
  }

  const z = int(q.get('z'));
  const x = int(q.get('x'));
  const y = int(q.get('y'));
  if (z === null || x === null || y === null || z > MAX_Z || x >= 2 ** z || y >= 2 ** z) {
    return Response.json({ error: 'Bad tile' }, { status: 400 });
  }
  try {
    const { values, at } = await getGrid();
    const png = await encodePng(renderTileRGBA(values, z, x, y), TILE);
    return new Response(png, {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=600, s-maxage=1800, stale-while-revalidate=3600',
        'X-Temperature-Updated': iso(at),
      },
    });
  } catch (e) {
    console.warn('[temperature]', e);
    return Response.json({ error: 'Temperature data unavailable' }, { status: 503 });
  }
}
