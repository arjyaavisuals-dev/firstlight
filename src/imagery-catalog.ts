// The catalog side of the Recent imagery layer: the area, the NASA addresses and the
// list of days. No DOM and no map here, so it can be tested alone.
//
// Ported from God's Eye View (src/layers/recentImagery), Copyright (c) 2026 Bilawal Sidhu,
// MIT License: https://github.com/bilawalsidhu/gods-eye-view
// Data: NASA HLS (Harmonized Landsat Sentinel-2), 30 m, from NASA's CMR catalog and GIBS tiles.

export type Box = { west: number; south: number; east: number; north: number };
export type Source = 'S30' | 'L30';
export type Scene = { source: Source; day: string; cloud: number | null };
export type Day = { source: Source; day: string; cloud: number | null };

export const SOURCES: Record<Source, { name: string; collection: string; layer: string }> = {
  S30: { name: 'Sentinel-2', collection: 'C2021957295-LPCLOUD', layer: 'HLS_S30_Nadir_BRDF_Adjusted_Reflectance' },
  L30: { name: 'Landsat 8/9', collection: 'C2021957657-LPCLOUD', layer: 'HLS_L30_Nadir_BRDF_Adjusted_Reflectance' },
};

export const MAX_SIDE_KM = 500;
/** The first search, and the longer one when it holds no clear day. */
export const RECENT_DAYS = 30;
export const LOOKBACK_DAYS = 90;
export const CLEAR_CLOUD = 20;
/** GIBS has no Web Mercator tiles past this latitude. */
const MAX_LAT = 85.0511;
const KM_PER_DEGREE = 111.32;
const DAY_MS = 86_400_000;

const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

/** The box two corners span, or why it cannot be searched. */
export function boxFrom(a: [number, number], b: [number, number]): { box: Box } | { error: string } {
  const [lngA, lngB] = [wrap(a[0]), wrap(b[0])];
  const box = {
    west: Math.min(lngA, lngB),
    east: Math.max(lngA, lngB),
    south: Math.max(-MAX_LAT, Math.min(a[1], b[1])),
    north: Math.min(MAX_LAT, Math.max(a[1], b[1])),
  };
  if (box.east - box.west > 180) return { error: 'The area crosses the date line. Pick one side of it.' };
  if (box.east <= box.west || box.north <= box.south) return { error: 'Drag to draw a larger area.' };
  const height = (box.north - box.south) * KM_PER_DEGREE;
  // The widest edge is the one nearest the equator.
  const lat = box.south <= 0 && box.north >= 0 ? 0 : Math.min(Math.abs(box.south), Math.abs(box.north));
  const width = (box.east - box.west) * KM_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
  if (Math.max(width, height) > MAX_SIDE_KM) return { error: `Zoom in: the area limit is ${MAX_SIDE_KM} km a side.` };
  return { box };
}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function searchUrl(source: Source, box: Box, days: number, now: number): string {
  const start = `${utcDay(now - (days - 1) * DAY_MS)}T00:00:00Z`;
  return (
    'https://cmr.earthdata.nasa.gov/search/granules.umm_json' +
    `?collection_concept_id=${SOURCES[source].collection}` +
    `&bounding_box=${box.west},${box.south},${box.east},${box.north}` +
    `&temporal=${start},${new Date(now).toISOString()}` +
    '&sort_key=-start_date&page_size=2000'
  );
}

/** The scenes in a CMR answer. Every field is optional upstream. */
export function parseScenes(json: unknown, source: Source): Scene[] {
  const items = (json as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const scenes: Scene[] = [];
  for (const item of items) {
    const umm = item?.umm;
    const start: unknown = umm?.TemporalExtent?.RangeDateTime?.BeginningDateTime;
    if (typeof start !== 'string' || !Number.isFinite(Date.parse(start))) continue;
    const attributes: { Name?: string; Values?: string[] }[] = umm?.AdditionalAttributes ?? [];
    const raw = attributes.find(a => a?.Name === 'CLOUD_COVERAGE')?.Values?.[0];
    const cloud = raw === undefined || raw === '' || !Number.isFinite(Number(raw)) ? null : Number(raw);
    scenes.push({ source, day: utcDay(Date.parse(start)), cloud });
  }
  return scenes;
}

/** One entry a satellite and day, newest first, with the mean cloud of its scenes. */
export function groupDays(scenes: Scene[]): Day[] {
  const groups = new Map<string, Scene[]>();
  for (const scene of scenes) {
    const key = `${scene.day} ${scene.source}`;
    groups.set(key, [...(groups.get(key) ?? []), scene]);
  }
  return [...groups.values()]
    .map(group => {
      const known = group.flatMap(s => (s.cloud === null ? [] : [s.cloud]));
      const cloud = known.length ? Math.round(known.reduce((sum, c) => sum + c, 0) / known.length) : null;
      return { source: group[0].source, day: group[0].day, cloud };
    })
    .sort((a, b) => b.day.localeCompare(a.day) || a.source.localeCompare(b.source));
}

export const isClear = (day: Day): boolean => day.cloud !== null && day.cloud <= CLEAR_CLOUD;

export function tileUrls(source: Source, day: string): string[] {
  return ['a', 'b', 'c'].map(
    s => `https://gibs-${s}.earthdata.nasa.gov/wmts/epsg3857/best/${SOURCES[source].layer}/default/${day}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png`,
  );
}

/** A picture of the box on one day, for a thumbnail or a download. */
export function snapshotUrl(source: Source, day: string, box: Box, longSide: number): string {
  const lat = ((box.north + box.south) / 2) * (Math.PI / 180);
  const ratio = ((box.east - box.west) * Math.cos(lat)) / (box.north - box.south);
  const width = Math.max(1, Math.round(ratio >= 1 ? longSide : longSide * ratio));
  const height = Math.max(1, Math.round(ratio >= 1 ? longSide / ratio : longSide));
  return (
    'https://wvs.earthdata.nasa.gov/api/v1/snapshot?REQUEST=GetSnapshot' +
    `&LAYERS=${SOURCES[source].layer}&CRS=EPSG:4326&TIME=${day}` +
    `&BBOX=${[box.south, box.west, box.north, box.east].map(n => n.toFixed(5)).join(',')}` +
    `&WIDTH=${width}&HEIGHT=${height}&FORMAT=image/png`
  );
}
