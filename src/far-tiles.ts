// Distant ground in the 3D view.
//
// Tilted toward the horizon, MapLibre picks a coarser zoom level for tiles the further they are.
// While the 3D view has the map flat:
//  - tiles near the camera, up to one level coarser than the middle of the view, are drawn as
//    sharp as the middle;
//  - imagery further out is left blurrier, down to one level coarser than MapLibre's own choice,
//    so there is less to load and draw;
//  - the elevation keeps its detail, so the far mountains keep their shape.
import type { Map as MapLibreMap } from 'maplibre-gl';

const DETAIL = 1;
const BLUR = 1;
const DEG = Math.PI / 180;

/** MapLibre 5.1's own choice of zoom for a tile. */
function ownZoom(centreZoom: number, distance2d: number, height: number, toCentre: number, fovDeg: number): number {
  const distance = Math.hypot(distance2d, height);
  return (
    centreZoom +
    Math.log2(toCentre / distance / Math.max(0.5, Math.cos((fovDeg / 2) * DEG))) +
    Math.log2(Math.cos(Math.atan(distance2d / height))) / 2
  );
}

/** MapLibre's choice with far tiles raised by up to DETAIL. */
export function farTileZoom(centreZoom: number, distance2d: number, height: number, toCentre: number, fovDeg: number): number {
  const own = ownZoom(centreZoom, distance2d, height, toCentre, fovDeg);
  return own + Math.min(Math.max(centreZoom - own, 0), DETAIL);
}

/** As farTileZoom near the camera; further out the raise fades away and turns into up to BLUR levels less. */
export function blurFarTileZoom(centreZoom: number, distance2d: number, height: number, toCentre: number, fovDeg: number): number {
  const own = ownZoom(centreZoom, distance2d, height, toCentre, fovDeg);
  /** How many levels coarser than the middle of the view MapLibre would draw this tile. */
  const behind = centreZoom - own;
  if (behind <= DETAIL) return own + Math.max(behind, 0);
  return own + Math.max(2 * DETAIL - behind, -BLUR);
}

type Source = { calculateTileZoom?: typeof farTileZoom };

export function addFarTiles(map: MapLibreMap, isFlat: () => boolean): void {
  const apply = () => {
    // The imagery, and the elevation the imagery is draped over.
    for (const [id, zoomFor] of [['imagery', blurFarTileZoom], ['plane-3d-dem', farTileZoom]] as const) {
      const source = map.getSource(id) as unknown as Source | undefined;
      if (!source) continue;
      if (isFlat()) source.calculateTileZoom = zoomFor;
      else delete source.calculateTileZoom;
    }
  };

  // Sources arrive with a new style, and the elevation after it.
  map.on('sourcedata', apply);
  // The 3D view opening or closing.
  window.addEventListener('plane-3d-look', apply);
}
