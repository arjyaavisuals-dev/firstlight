// Where the ground is, for the photorealistic tiles. Google's heights are above the WGS84 ellipsoid
// while the map's ground is flat at zero, so each city's tiles are moved down (or up) by its ground
// height. Cesium World Terrain, through the same ion token, gives that height above the ellipsoid:
// every terrain tile starts with its lowest and highest point.

const ION = 'https://api.cesium.com/v1/assets/1/endpoint';
/** A terrain tile about 10 km across: a city's lowest ground, so little of it sinks under the map. */
export const LEVEL = 11;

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

/** Metres from the ellipsoid to the ground at a point. */
export async function groundHeight(token: string, lng: number, lat: number, signal: AbortSignal): Promise<number> {
  const ask = async (url: string, headers?: Record<string, string>): Promise<Response> => {
    const res = await fetch(url, { headers, signal });
    if (!res.ok) throw new Error(`terrain ${res.status}`);
    return res;
  };
  const { url, accessToken } = (await (await ask(`${ION}?access_token=${encodeURIComponent(token)}`)).json()) as {
    url?: string;
    accessToken?: string;
  };
  if (!url || !accessToken) throw new Error('ion gave no terrain');
  const auth = { Authorization: `Bearer ${accessToken}` };
  const layer = (await (await ask(`${url}layer.json`, auth)).json()) as { version?: string };
  const { x, y } = terrainTile(lng, lat);
  const tile = await ask(`${url}${LEVEL}/${x}/${y}.terrain?v=${layer.version ?? '1.2.0'}`, {
    ...auth,
    Accept: 'application/vnd.quantized-mesh,application/octet-stream;q=0.9',
  });
  return lowestHeight(await tile.arrayBuffer());
}
