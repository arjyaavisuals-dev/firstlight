// Distant ground in the 3D view: softer, and loaded further out for about the same number of tiles.
//
// When the map is tilted toward the horizon, MapLibre picks a zoom level for each tile by its
// distance from the camera: sharp tiles near, coarser ones far. Allowing one more zoom level on
// screen lets the far ground drop to a coarser level sooner. Those tiles are drawn magnified and
// smoothed, so the distance goes soft as it does in a photograph, and because a coarser tile covers
// more ground, the same tile budget reaches further toward the horizon. The ratio of the most tiles
// to the fewest is left at MapLibre's own value, so the load does not grow.
//
// It only applies while the plane 3D view has the map flat (and tilted); everywhere else the
// map keeps MapLibre's defaults.
import type { Map as MapLibreMap } from 'maplibre-gl';

type Lod = { zooms: number; ratio: number };

/** MapLibre's own values. */
const DEFAULT_LOD: Lod = { zooms: 4, ratio: 3 };
/** One more zoom level on screen: the far ground is coarser and reaches a little further. */
const FAR_LOD: Lod = { zooms: 5, ratio: 3 };

type LodMap = { setSourceTileLodParams?: (maxZoomLevelsOnScreen: number, tileCountMaxMinRatio: number) => void };

export function addFarTiles(map: MapLibreMap, isFlat: () => boolean): void {
  let applied: Lod | null = null;
  /** Sources the current style has been told about, so a source added later (terrain) is not missed. */
  const seen = new Set<string>();

  const apply = (force = false) => {
    const want = isFlat() ? FAR_LOD : DEFAULT_LOD;
    if (!force && applied === want) return;
    try {
      // Absent in a MapLibre that predates tile LOD control: then nothing changes.
      (map as unknown as LodMap).setSourceTileLodParams?.(want.zooms, want.ratio);
      applied = want;
    } catch {
      /* the style is being replaced */
    }
  };

  // A new style brings new sources, which start with the defaults.
  map.on('style.load', () => {
    seen.clear();
    applied = null;
    apply(true);
  });
  // The terrain's elevation source arrives after the style has loaded.
  map.on('sourcedata', e => {
    if (!isFlat() || !e.sourceId || seen.has(e.sourceId)) return;
    seen.add(e.sourceId);
    apply(true);
  });
  // The 3D view opening or closing.
  window.addEventListener('plane-3d-look', () => {
    if (!isFlat()) seen.clear();
    apply(true);
  });
}
