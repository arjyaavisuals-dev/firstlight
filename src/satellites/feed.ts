// One group's orbit elements. Asked of CelesTrak straight from the viewer's browser first: the
// site's server shares its address with many others, and CelesTrak turns such addresses away.
// The server (api/_satellites.ts) is the fallback, and the only source of the classified group.
import type { Feed } from './catalog';

const CACHE = 'satellite-feeds-v1';
/** CelesTrak asks for the same data no more often than every two hours. */
const FRESH_MS = 6 * 3_600_000;
const FIELDS = [
  'NORAD_CAT_ID', 'OBJECT_NAME', 'OBJECT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION',
  'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT',
];

const get = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(40_000) });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res;
};

/** CSV rows as objects, keyed by the header line. */
export function csvRows(text: string): Record<string, string>[] {
  const split = (line: string) => {
    const fields: string[] = [''];
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!;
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
  return rows.map(row => Object.fromEntries(split(row).map((v, i) => [keys[i]!, v])));
}

async function direct(group: string): Promise<Feed> {
  const omm = (await (await get(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`)).json()) as Record<string, string | number>[];
  if (!Array.isArray(omm) || !omm.length) throw new Error(`${group}: no elements`);
  const satcat: Record<string, string[]> = {};
  if (group !== 'starlink') {
    // Type, status and owner. The layer works without them.
    try {
      const csv = await (await get(`https://celestrak.org/satcat/records.php?GROUP=${group}&FORMAT=CSV`)).text();
      for (const r of csvRows(csv)) satcat[r.NORAD_CAT_ID!] = [r.OBJECT_TYPE!, r.OPS_STATUS_CODE!, r.OWNER!, r.LAUNCH_DATE!];
    } catch (e) {
      console.warn('[satellites] SATCAT', group, e);
    }
  }
  return { gp: omm.map(o => FIELDS.map(f => o[f]!)), satcat };
}

export async function fetchFeed(group: string): Promise<Feed> {
  const key = `/satellite-feed/${group}`;
  // No cache in some private windows: then every load asks again.
  const cache = await caches.open(CACHE).catch(() => null);
  const held = await cache?.match(key).catch(() => undefined);
  if (held && Date.now() - Number(held.headers.get('x-at')) < FRESH_MS) return (await held.json()) as Feed;
  try {
    let feed: Feed | null = null;
    if (group !== 'classified') feed = await direct(group).catch(e => (console.warn('[satellites]', e), null));
    feed ??= (await (await get(`/api/satellites?group=${group}`)).json()) as Feed;
    await cache?.put(key, new Response(JSON.stringify(feed), { headers: { 'x-at': String(Date.now()) } })).catch(() => undefined);
    return feed;
  } catch (e) {
    // Old elements beat an empty sky.
    if (held) return (await held.json()) as Feed;
    throw e;
  }
}
