// Spain's live feeds for the Spain panel (src/spain.ts), both keyless:
//   - train positions: Renfe's GTFS-Realtime (CC BY 4.0), Cercanías and long distance
//   - road incidents: DGT's DATEX II publication on the National Access Point. It does not
//     cover Catalonia or the Basque Country, which have traffic authorities of their own.
// Neither allows a browser on another site to read it, so they come through here
// (/api/spain-trains and /api/spain-roads, by way of api/explore.ts).

export type Train = { id: string; name: string; kind: 'commuter' | 'long'; lat: number; lng: number; stopped: boolean };
export type Incident = { id: string; kind: string; detail: string; severity: string; road: string; km: string; place: string; since: string; lat: number; lng: number };

const TRAINS = [
  ['commuter', 'https://gtfsrt.renfe.com/vehicle_positions.json'],
  ['long', 'https://gtfsrt.renfe.com/vehicle_positions_LD.json'],
] as const;
const ROADS = 'https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml';

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000), cache: 'no-store', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FirstLight/1.0)' } });
  if (!res.ok) throw new Error(`${new URL(url).hostname} ${res.status}`);
  return res;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseTrains(feed: any, kind: Train['kind']): Train[] {
  const out: Train[] = [];
  for (const entity of Array.isArray(feed?.entity) ? feed.entity : []) {
    const v = entity?.vehicle;
    const lat = Number(v?.position?.latitude);
    const lng = Number(v?.position?.longitude);
    if (!(lat > 35 && lat < 45 && lng > -10 && lng < 5)) continue;
    const trip = v.trip?.tripId ?? v.trip?.trip_id ?? '';
    const id = String(v.vehicle?.id ?? trip ?? entity.id);
    out.push({
      id: `${kind}-${id}`,
      name: String(v.vehicle?.label ?? trip ?? id).replace(/-PLATF\..*$/, ''),
      kind,
      lat,
      lng,
      stopped: (v.currentStatus ?? v.current_status) === 'STOPPED_AT',
    });
  }
  return out;
}

const tag = (xml: string, name: string): string => xml.match(new RegExp(`<\\w+:${name}>([^<]*)</\\w+:${name}>`))?.[1].trim() ?? '';
const words = (value: string) => value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

function category(cause: string, management: string): string {
  if (/roadClosed|carriagewayClosures/.test(management)) return 'closure';
  if (cause === 'accident') return 'accident';
  if (cause === 'roadMaintenance') return 'roadworks';
  if (cause === 'abnormalTraffic') return 'traffic';
  if (cause === 'poorEnvironment' || cause === 'environmentalObstruction') return 'weather';
  return 'hazard';
}

export function parseIncidents(xml: string, now = Date.now()): Incident[] {
  const out: Incident[] = [];
  for (const [, id, record] of xml.matchAll(/<sit:situationRecord\b[^>]*?\bid="([^"]*)"[^>]*>([\s\S]*?)<\/sit:situationRecord>/g)) {
    const end = Date.parse(tag(record, 'overallEndTime'));
    if (end < now) continue;
    const lat = Number(tag(record, 'latitude'));
    const lng = Number(tag(record, 'longitude'));
    if (!(lat > 27 && lat < 45 && lng > -19 && lng < 5)) continue;
    const management = tag(record, 'roadOrCarriagewayOrLaneManagementType');
    const detail = record.match(/<sit:detailedCauseType>\s*<sit:\w+>([^<]*)</)?.[1] ?? '';
    out.push({
      id,
      kind: category(tag(record, 'causeType'), management),
      detail: [words(detail), words(management)].filter(Boolean).join(' · '),
      severity: tag(record, 'severity'),
      road: tag(record, 'roadName'),
      km: tag(record, 'kilometerPoint'),
      place: [tag(record, 'municipality'), tag(record, 'province')].filter(Boolean).join(', '),
      since: tag(record, 'overallStartTime'),
      lat,
      lng,
    });
  }
  return out;
}

/** Each answer is reused for a while by a warm function and by Vercel's cache. */
function feed(name: string, seconds: number, read: () => Promise<unknown[]>) {
  let cached: { body: unknown[]; at: number } | null = null;
  return async (): Promise<Response> => {
    if (!cached || Date.now() - cached.at > seconds * 1000) {
      try {
        cached = { body: await read(), at: Date.now() };
      } catch (e) {
        console.warn(`[${name}]`, e);
        if (!cached) return Response.json({ error: `${name} unavailable` }, { status: 502 });
      }
    }
    return Response.json({ at: cached.at, items: cached.body }, { headers: { 'Cache-Control': `public, s-maxage=${seconds}, stale-while-revalidate=${seconds}` } });
  };
}

export const trains = feed('spain-trains', 20, async () => {
  const results = await Promise.allSettled(TRAINS.map(async ([kind, url]) => parseTrains(await (await get(url)).json(), kind)));
  if (results.every(r => r.status === 'rejected')) throw (results[0] as PromiseRejectedResult).reason;
  return results.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
});

export const roads = feed('spain-roads', 120, async () => parseIncidents(await (await get(ROADS)).text()));
