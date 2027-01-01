// Distant ground in the 3D view.
//
// Tilted toward the horizon, MapLibre picks a coarser zoom level for tiles the further they are.
// While the 3D view has the map flat:
//  - tiles near the camera, up to one level coarser than the middle of the view, are drawn as
//    sharp as the middle;
//  - imagery further out is left blurrier, down to one level coarser than MapLibre's own choice,
//    so there is less to load and draw;
//  - the elevation keeps its detail, so the far mountains keep their shape;
//  - the level holds steady while the camera moves a little, so loaded ground is not swapped back and forth.
import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';

// Tile loading. This runs when the module is imported, which is before the map is made.
if (typeof document !== 'undefined') {
  // Outside Safari, MapLibre decodes tiles on a single worker. Use more where there are cores for it.
  const cores = navigator.hardwareConcurrency || 4;
  maplibregl.setWorkerCount(Math.max(2, Math.min(4, Math.floor(cores / 2))));
  // Open the connections to the tile servers before the first tile is asked for.
  for (const href of [
    'https://basemaps.cartocdn.com',
    'https://tiles.basemaps.cartocdn.com',
    'https://server.arcgisonline.com',
  ]) {
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = href;
    link.crossOrigin = 'anonymous';
    document.head.append(link);
  }
}

const DETAIL = 1;
const BLUR = 1;
const DEG = Math.PI / 180;
/** The middle of the view has to fall this far below the held level before a coarser one is taken. */
const HOLD = 0.8;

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

/**
 * The same choice, made from a whole level for the middle of the view that goes up at once (never
 * less sharp than before) but comes down only after the camera has clearly moved out.
 */
function steady(zoomFor: typeof farTileZoom): typeof farTileZoom {
  let held: number | null = null;
  return (centreZoom, distance2d, height, toCentre, fovDeg) => {
    const level = Math.round(centreZoom);
    if (held === null || level > held || centreZoom < held - HOLD) held = level;
    return zoomFor(held, distance2d, height, toCentre, fovDeg);
  };
}

type Source = { calculateTileZoom?: typeof farTileZoom };

export function addFarTiles(map: MapLibreMap, isFlat: () => boolean): void {
  /** One per source object, so a new source starts afresh. */
  const choices = new WeakMap<Source, typeof farTileZoom>();

  const apply = () => {
    // The imagery, and the elevation the imagery is draped over.
    for (const [id, zoomFor] of [['imagery', blurFarTileZoom], ['plane-3d-dem', farTileZoom]] as const) {
      const source = map.getSource(id) as unknown as Source | undefined;
      if (!source) continue;
      if (!isFlat()) {
        delete source.calculateTileZoom;
        choices.delete(source);
        continue;
      }
      let choice = choices.get(source);
      if (!choice) choices.set(source, (choice = steady(zoomFor)));
      source.calculateTileZoom = choice;
    }
  };

  // Sources arrive with a new style, and the elevation after it.
  map.on('sourcedata', apply);
  // The 3D view opening or closing.
  window.addEventListener('plane-3d-look', apply);
}
