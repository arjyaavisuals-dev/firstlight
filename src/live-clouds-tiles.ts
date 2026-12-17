// Which cloud tiles are on screen. Aegis Martin asks MapLibre (coveringTiles),
// which the version used here does not offer to a custom layer.

export type View = { zoom: number; lng: number; lat: number; west: number; east: number; south: number; north: number };
export type TileId = { wrap: number; canonical: { x: number; y: number; z: number } };

/** Up to this zoom level every tile of the world is taken; the globe hides its far side itself. */
const WHOLE_WORLD_Z = 3;

const column = (lng: number, n: number) => Math.floor(((lng + 180) / 360) * n);

function row(lat: number, n: number): number {
  const rad = (Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return Math.max(0, Math.min(n - 1, y));
}

/** The tiles of 256 px to draw, nearest the centre first. */
export function visibleTiles(view: View, maxZoom: number, maxTiles: number): TileId[] {
  // MapLibre's zoom counts 512 px tiles, so 256 px ones are one level deeper.
  for (let z = Math.max(0, Math.min(maxZoom, Math.round(view.zoom + 1))); ; z--) {
    const n = 2 ** z;
    const whole = z <= WHOLE_WORLD_Z;
    const east = view.east < view.west ? view.east + 360 : view.east;
    const x0 = whole ? 0 : column(view.west, n);
    const width = whole ? n : Math.min(n, column(east, n) - x0 + 1);
    const y0 = whole ? 0 : row(view.north, n);
    const height = whole ? n : row(view.south, n) - y0 + 1;
    if (!whole && width * height > maxTiles) continue;

    const cx = ((view.lng + 180) / 360) * n;
    const cy = row(view.lat, n) + 0.5;
    const tiles: (TileId & { distance: number })[] = [];
    for (let i = 0; i < width; i++) {
      const at = x0 + i;
      const x = ((at % n) + n) % n;
      const dx = Math.abs(((((x + 0.5 - cx) % n) + n * 1.5) % n) - n / 2);
      for (let y = y0; y < y0 + height; y++) {
        tiles.push({ wrap: Math.floor(at / n), canonical: { x, y, z }, distance: Math.hypot(dx, y + 0.5 - cy) });
      }
    }
    return tiles.sort((a, b) => a.distance - b.distance).slice(0, maxTiles);
  }
}
