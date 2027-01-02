// Orbit elements for the Satellites layer, one group a request: ?group=<name>.
// Elements and SATCAT records (type, status, owner) come from CelesTrak; the "classified"
// group is Mike McCants' element sets from amateur observers. Keyless. The leading
// underscore keeps Vercel from publishing this file: api/explore.ts serves it.
//
// Follows God's Eye View (server/providers/space), Copyright (c) 2026 Bilawal Sidhu,
// MIT License: https://github.com/bilawalsidhu/gods-eye-view
import { inflateRawSync } from 'node:zlib';

const GROUPS = new Set([
  'stations', 'military', 'visual', 'gps-ops', 'glo-ops', 'galileo', 'geo', 'resource', 'weather', 'planet', 'sar', 'science',
  'starlink', 'classified',
]);
/** CelesTrak asks clients not to fetch the same data more often than every two hours. */
const FRESH_MS = 6 * 3_600_000;
const MAX_AGE_MS = 30 * 24 * 3_600_000;
const AGENT = 'first-light/0.1 (+https://github.com/arjyaavisuals-dev/firstlight)';

const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(12_000), headers: { 'User-Agent': AGENT } });

/** CSV rows as objects, keyed by the header line. */
export function parseCsv(text: string): Record<string, string>[] {
  const split = (line: string) => {
    const fields: string[] = [''];
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"' && quoted && line[i + 1] === '"') fields[fields.length - 1] += line[++i];
      else if (c === '"') quoted = !quoted;
      else if (c === ',' && !quoted) fields.push('');
      else fields[fields.length - 1] += c;
    }
    return fields;
  };
  const [head, ...rows] = text.split(/\r?\n/).filter(Boolean);
  if (!head) return [];
  const keys = split(head);
  return rows.map(row => Object.fromEntries(split(row).map((v, i) => [keys[i], v])));
}

/** The first file in a zip, as text. */
export function unzipFirst(zip: Buffer): string {
  // The central directory holds the true sizes; the local headers may not.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip');
  const entry = zip.readUInt32LE(end + 16);
  const method = zip.readUInt16LE(entry + 10);
  const size = zip.readUInt32LE(entry + 20);
  const local = zip.readUInt32LE(entry + 42);
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const body = zip.subarray(start, start + size);
  return (method === 8 ? inflateRawSync(body, { maxOutputLength: 8 * 1024 * 1024 }) : body).toString('utf8');
}

/** A TLE's epoch (line 1, columns 19 to 32) in ms, or NaN. */
export function tleEpoch(line1: string): number {
  const match = /^(\d{2})(\d{3}\.\d+)$/.exec(line1.slice(18, 32).trim());
  if (!match) return NaN;
  const year = Number(match[1]) >= 57 ? 1900 + Number(match[1]) : 2000 + Number(match[1]);
  return Date.UTC(year, 0, 1) + (Number(match[2]) - 1) * 86_400_000;
}

/** The newest current set of each object across the observers' files: [name, line1, line2]. */
export function mergeSets(texts: string[], now: number): [string, string, string][] {
  const newest = new Map<string, { epoch: number; set: [string, string, string] }>();
  for (const text of texts) {
    const lines = text.split(/\r?\n/);
    for (let i = 1; i + 1 < lines.length; i++) {
      if (!lines[i].startsWith('1 ') || !lines[i + 1].startsWith('2 ')) continue;
      const number = lines[i].slice(2, 7);
      const epoch = tleEpoch(lines[i]);
      if (!(now - epoch <= MAX_AGE_MS && epoch - now <= 86_400_000)) continue;
      if (epoch <= (newest.get(number)?.epoch ?? 0)) continue;
      newest.set(number, { epoch, set: [lines[i - 1].trim() || number.trim(), lines[i], lines[i + 1]] });
    }
  }
  return [...newest.values()].map(v => v.set);
}

async function classified() {
  const texts: string[] = [];
  for (const file of ['classfd', 'inttles']) {
    const res = await get(`https://www.mmccants.org/tles/${file}.zip`);
    if (!res.ok) throw new Error(`mmccants ${res.status}`);
    texts.push(unzipFirst(Buffer.from(await res.arrayBuffer())));
  }
  const tle = mergeSets(texts, Date.now());
  if (!tle.length) throw new Error('no current element sets');
  return { tle };
}

async function celestrak(group: string) {
  const res = await get(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`);
  if (!res.ok) throw new Error(`CelesTrak ${res.status}`);
  const omm = (await res.json()) as Record<string, string | number>[];
  if (!Array.isArray(omm) || !omm.length) throw new Error('no elements');
  // Arrays, not objects: Starlink alone is over ten thousand rows.
  const gp = omm.map(o => [
    o.NORAD_CAT_ID, o.OBJECT_NAME, o.OBJECT_ID, o.EPOCH, o.MEAN_MOTION, o.ECCENTRICITY, o.INCLINATION,
    o.RA_OF_ASC_NODE, o.ARG_OF_PERICENTER, o.MEAN_ANOMALY, o.BSTAR, o.MEAN_MOTION_DOT, o.MEAN_MOTION_DDOT,
  ]);
  // [type, status, owner, launch date] by catalog number. Without it the layer still works.
  const satcat: Record<string, string[]> = {};
  if (group !== 'starlink') {
    try {
      const records = await get(`https://celestrak.org/satcat/records.php?GROUP=${group}&FORMAT=CSV`);
      if (records.ok) {
        for (const r of parseCsv(await records.text())) {
          satcat[r.NORAD_CAT_ID] = [r.OBJECT_TYPE, r.OPS_STATUS_CODE, r.OWNER, r.LAUNCH_DATE];
        }
      }
    } catch (e) {
      console.warn('[satellites] SATCAT', group, e);
    }
  }
  return { gp, satcat };
}

const cache = new Map<string, { at: number; body: object }>();

export async function GET(request: Request) {
  const group = new URL(request.url, 'http://localhost').searchParams.get('group') ?? '';
  if (!GROUPS.has(group)) return Response.json({ error: 'Unknown group' }, { status: 400 });
  let held = cache.get(group);
  if (!held || Date.now() - held.at > FRESH_MS) {
    try {
      held = { at: Date.now(), body: group === 'classified' ? await classified() : await celestrak(group) };
      cache.set(group, held);
    } catch (e) {
      console.warn('[satellites]', group, e);
      // Old elements beat an empty sky.
      if (!held) return Response.json({ error: 'Orbit data unavailable' }, { status: 502 });
    }
  }
  return Response.json(held.body, { headers: { 'Cache-Control': 'public, s-maxage=21600, stale-while-revalidate=86400' } });
}
