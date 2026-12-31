// Where the ground is, for the photorealistic tiles. Google's heights are above the WGS84 ellipsoid
// while the map's ground is flat at zero, so each city's tiles are moved down (or up) by its ground
// height. Listed cities (city-3d-cities.ts) have it built in. Elsewhere Cesium World Terrain, through
// the same ion token, gives it: every terrain tile starts with its lowest and highest point. If that
// cannot be read, it is estimated from Open-Meteo's elevation.
import { nearestCity } from './city-3d-cities';

const ION = 'https://api.cesium.com/v1/assets/1/endpoint';
/** A terrain tile about 10 km across: a city's lowest ground, so little of it sinks under the map. */
export const LEVEL = 11;
/** How long the terrain address and its access token are reused. */
const SESSION_MS = 30 * 60 * 1000;
/** Within this of a listed city, its height is used. */
const CITY_KM = 25;

type Session = { token: string; at: number; url: string; auth: Record<string, string>; version: string };
let session: Session | null = null;

/** The terrain tile holding a point (Cesium's geographic scheme, rows counted from the south). */
export function terrainTile(lng: number, lat: number, level = LEVEL): { x: number; y: number } {
  const size = 180 / 2 ** level;
  return {
    x: Math.min(2 ** (level + 1) - 1, Math.floor((((((lng + 180) % 360) + 360) % 360)) / size)),
    y: Math.min(2 ** level - 1, Math.max(0, Math.floor((lat + 90) / size))),
  };
}

/** The lowest height in a quantized-mesh tile: a float after the tile's centre (three doubles). */
export function lowestHeight(tile: ArrayBuffer): number {
  if (tile.byteLength < 88) throw new Error('not a terrain tile');
  const height = new DataView(tile).getFloat32(24, true);
  if (!(height > -500 && height < 9000)) throw new Error('terrain height out of range');
  return height;
}

/** The ground from Cesium World Terrain. */
async function terrainHeight(token: string, lng: number, lat: number, signal: AbortSignal): Promise<number> {
  const ask = async (url: string, headers?: Record<string, string>): Promise<Response> => {
    const res = await fetch(url, { headers, signal });
    if (!res.ok) throw new Error(`terrain ${res.status}`);
    return res;
  };
  // Two requests that are the same for every city, so they are made once and reused.
  const open = async (): Promise<Session> => {
    const { url, accessToken } = (await (await ask(`${ION}?access_token=${encodeURIComponent(token)}`)).json()) as {
      url?: string;
      accessToken?: string;
    };
    if (!url || !accessToken) throw new Error('ion gave no terrain');
    const auth = { Authorization: `Bearer ${accessToken}` };
    const layer = (await (await ask(`${url}layer.json`, auth)).json()) as { version?: string };
    return { token, at: Date.now(), url, auth, version: layer.version ?? '1.2.0' };
  };
  if (!session || session.token !== token || Date.now() - session.at > SESSION_MS) session = await open();
  const { url, auth, version } = session;
  const { x, y } = terrainTile(lng, lat);
  try {
    const tile = await ask(`${url}${LEVEL}/${x}/${y}.terrain?v=${version}`, {
      ...auth,
      Accept: 'application/vnd.quantized-mesh,application/octet-stream;q=0.9',
    });
    return lowestHeight(await tile.arrayBuffer());
  } catch (error) {
    session = null; // the access may have run out: ask again next time
    throw error;
  }
}

/**
 * A rough ground for when there is no terrain: Open-Meteo's height above sea level, plus how far
 * sea level is from the ellipsoid at the nearest listed city. Poorer the further that city is.
 */
async function estimatedHeight(lng: number, lat: number): Promise<number> {
  const res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}`, {
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`elevation ${res.status}`);
  const { elevation } = (await res.json()) as { elevation?: number[] };
  const above = elevation?.[0];
  if (typeof above !== 'number' || !Number.isFinite(above)) throw new Error('no elevation');
  return above + nearestCity(lng, lat).city[3];
}

/** Metres from the ellipsoid to the ground at a point. */
export async function groundHeight(token: string, lng: number, lat: number, signal: AbortSignal): Promise<number> {
  const { city, km } = nearestCity(lng, lat);
  if (km < CITY_KM) return city[2] + city[3];
  try {
    return await terrainHeight(token, lng, lat, signal);
  } catch (error) {
    console.warn('[city-3d] terrain unavailable, estimating the ground:', error);
    return estimatedHeight(lng, lat);
  }
}
