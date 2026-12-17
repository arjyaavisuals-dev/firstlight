// The traffic cameras for the Traffic cameras layer: Nevada DOT's public list
// from nvroads.com (no key). Ported from Aegis Martin: src/app/api/cctv/nevada.ts.
//
// Most rows carry an HLS playlist the browser plays straight from NDOT's own
// servers; the rest have only a JPEG snapshot. This pages through the list and
// keeps what the map and the video panel need.

const BASE = 'https://www.nvroads.com';
const PAGE = 100; // the server caps a response at 100 rows
const MAX_PAGES = 20;
const TTL_MS = 15 * 60 * 1000;

type Camera = { id: number; name: string; road: string; lat: number; lng: number; image?: string; video?: string };
type Row = {
  id?: unknown;
  roadway?: unknown;
  location?: unknown;
  latLng?: { geography?: { wellKnownText?: unknown } | null } | null;
  images?: {
    description?: unknown;
    imageUrl?: unknown;
    videoUrl?: unknown;
    blocked?: boolean;
    disabled?: boolean;
    videoDisabled?: boolean;
  }[] | null;
};

let cached: { body: Camera[]; expiresAt: number } | null = null;
let pending: Promise<Camera[]> | null = null;

const text = (value: unknown): string => (typeof value === 'string' && value.trim() !== 'N/A' ? value.trim() : '');

function toCamera(row: Row): Camera | null {
  if (typeof row?.id !== 'number') return null;
  // A camera can list several images, and the stream is not always on the first.
  const usable = (row.images ?? []).filter(i => i && !i.blocked && !i.disabled);
  const img = usable.find(i => !i.videoDisabled && text(i.videoUrl).startsWith('https://')) ?? usable[0];
  if (!img) return null;

  const point = text(row.latLng?.geography?.wellKnownText).match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
  if (!point) return null;
  const lng = Number(point[1]);
  const lat = Number(point[2]);
  // Drops mis-geocoded rows.
  if (lat < 34.9 || lat > 42.1 || lng < -120.1 || lng > -113.9) return null;

  const path = text(img.imageUrl);
  const image = path.startsWith('/') && !path.startsWith('//') ? `${BASE}${path}` : undefined;
  const stream = text(img.videoUrl);
  const video = !img.videoDisabled && stream.startsWith('https://') ? stream : undefined;
  if (!image && !video) return null;

  const road = text(row.roadway);
  return {
    id: row.id,
    name: text(img.description) || text(row.location) || road || `Camera ${row.id}`,
    road,
    lat,
    lng,
    image,
    video,
  };
}

async function page(start: number): Promise<{ rows: Row[]; total: number }> {
  const query = JSON.stringify({
    columns: [{ data: null, name: '' }, { name: 'sortOrder', s: true }, { name: 'roadway', s: true }, { data: 3, name: '' }],
    order: [{ column: 1, dir: 'asc' }],
    start,
    length: PAGE,
    search: { value: '' },
  });
  const res = await fetch(`${BASE}/List/GetData/Cameras?query=${encodeURIComponent(query)}&lang=en-US`, {
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
    headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`NDOT ${res.status}`);
  const data = await res.json();
  return { rows: Array.isArray(data?.data) ? data.data : [], total: Number(data?.recordsTotal) || 0 };
}

async function build(): Promise<Camera[]> {
  const first = await page(0);
  const starts: number[] = [];
  for (let s = PAGE; s < first.total && s < PAGE * MAX_PAGES; s += PAGE) starts.push(s);
  const rest = await Promise.allSettled(starts.map(page));
  const rows = [...first.rows, ...rest.flatMap(r => (r.status === 'fulfilled' ? r.value.rows : []))];
  const byId = new Map<number, Camera>();
  for (const row of rows) {
    const cam = toCamera(row);
    if (cam) byId.set(cam.id, cam);
  }
  if (!byId.size) throw new Error('NDOT: no cameras');
  return [...byId.values()];
}

export async function GET() {
  if (!cached || Date.now() > cached.expiresAt) {
    try {
      pending ??= build().finally(() => {
        pending = null;
      });
      cached = { body: await pending, expiresAt: Date.now() + TTL_MS };
    } catch (e) {
      console.warn('[cameras]', e);
      if (!cached) return Response.json({ error: 'Traffic cameras unavailable' }, { status: 502 });
    }
  }
  return Response.json(cached.body, {
    headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600' },
  });
}
