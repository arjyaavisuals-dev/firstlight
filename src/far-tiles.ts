// Distant ground in the 3D view, kept sharp for further out.
//
// Tilted toward the horizon, MapLibre picks a coarser zoom level for tiles the further they are.
// While the 3D view has the map flat, tiles beyond the middle of the view are allowed to stay up to
// DETAIL zoom levels finer than that, on every device. Near tiles are unchanged. It loads more
// tiles; a device that cannot keep up loses the terrain (see frameWatch in plane-3d-view.ts).
import type { Map as MapLibreMap } from 'maplibre-gl';

const DETAIL = 1;
const DEG = Math.PI / 180;

/** MapLibre 5.1's own choice of zoom for a tile, with far tiles raised by up to DETAIL. */
export function farTileZoom(centreZoom: number, distance2d: number, height: number, toCentre: number, fovDeg: number): number {
  const distance = Math.hypot(distance2d, height);
  const own =
    centreZoom +
    Math.log2(toCentre / distance / Math.max(0.5, Math.cos((fovDeg / 2) * DEG))) +
    Math.log2(Math.cos(Math.atan(distance2d / height))) / 2;
  return own + Math.min(Math.max(centreZoom - own, 0), DETAIL);
}

type Source = { calculateTileZoom?: typeof farTileZoom };

export function addFarTiles(map: MapLibreMap, isFlat: () => boolean): void {
  const apply = () => {
    // The imagery, and the elevation the imagery is draped over.
    for (const id of ['imagery', 'plane-3d-dem']) {
      const source = map.getSource(id) as unknown as Source | undefined;
      if (!source) continue;
      if (isFlat()) source.calculateTileZoom = farTileZoom;
      else delete source.calculateTileZoom;
    }
  };

  // Sources arrive with a new style, and the elevation after it.
  map.on('sourcedata', apply);
  // The 3D view opening or closing.
  window.addEventListener('plane-3d-look', apply);
}
