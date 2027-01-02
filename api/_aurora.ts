// NOAA SWPC's aurora forecast (OVATION) and planetary K index for the Aurora layer. Both feeds
// are keyless. Served by api/explore.ts as /api/aurora.
const OVATION_URL = 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';
const KP_URL = 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json';

const WIDTH = 360;
const HEIGHT = 181;

/**
 * [lon 0..359, lat -90..90, value] points as a row-major grid that starts at (-180, -90), so the
 * dateline falls on its two edges.
 */
export function packGrid(points: [number, number, number][]): Uint8Array {
  const grid = new Uint8Array(WIDTH * HEIGHT);
  for (const [lon, lat, value] of points) {
    const x = (lon >= 180 ? lon - 360 : lon) + 180;
    const y = lat + 90;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) continue;
    grid[y * WIDTH + x] = Math.max(0, Math.min(100, Math.round(value)));
  }
  return grid;
}

/** NOAA's geomagnetic storm level. Kp comes in thirds, so 5- (4.67) is already G1. */
export function stormScale(kp: number): string | null {
  if (kp >= 8.9) return 'G5';
  if (kp >= 7.67) return 'G4';
  if (kp >= 6.67) return 'G3';
  if (kp >= 5.67) return 'G2';
  return kp >= 4.67 ? 'G1' : null;
}

async function json(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`SWPC ${res.status}`);
  return res.json();
}

async function latestKp(): Promise<number | null> {
  try {
    const rows = (await json(KP_URL)) as { estimated_kp?: number; kp_index?: number }[];
    const last = rows[rows.length - 1];
    const kp = last?.estimated_kp ?? last?.kp_index;
    return typeof kp === 'number' && Number.isFinite(kp) ? kp : null;
  } catch (error) {
    console.warn('[aurora] Kp', error);
    return null; // the oval is still worth drawing without it
  }
}

export async function GET() {
  try {
    const [ovation, kp] = await Promise.all([json(OVATION_URL), latestKp()]);
    const body = ovation as { 'Observation Time'?: string; 'Forecast Time'?: string; coordinates?: [number, number, number][] };
    if (!body.coordinates || body.coordinates.length < WIDTH * HEIGHT) throw new Error('SWPC grid incomplete');
    return Response.json(
      {
        observationTime: body['Observation Time'] ?? null,
        forecastTime: body['Forecast Time'] ?? null,
        kp,
        stormScale: kp === null ? null : stormScale(kp),
        gridBase64: Buffer.from(packGrid(body.coordinates)).toString('base64'),
      },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } },
    );
  } catch (error) {
    console.warn('[aurora]', error);
    return Response.json({ error: 'Aurora data unavailable' }, { status: 502 });
  }
}
