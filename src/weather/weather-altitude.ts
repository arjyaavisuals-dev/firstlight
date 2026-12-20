// Opacity by height for the radar and lightning layers. Ported from Bilawal-gods-eye
// (src/layers/weather/index.js). The original reads the Cesium camera's height in metres; MapLibre has a
// zoom, so `cameraHeightM` turns that into the height of a camera with the same view.
//
// The view bands of the original (src/data/viewBands.js): Country tops at 2,400 km, Regional runs down to
// 120 km and Metro to 45 km, with 12 % of hysteresis either side.

const COUNTRY_TOP_M = 2_400_000;
const REGIONAL_BOTTOM_M = 120_000;
const METRO_BOTTOM_M = 45_000;
const HYSTERESIS = 0.12;

/** Rain radar is full across Country and Regional, and fades above and below. */
export const RADAR_ALTITUDE_TOP_FULL_M = COUNTRY_TOP_M;
export const RADAR_ALTITUDE_TOP_GONE_M = Math.round(COUNTRY_TOP_M * (1 + HYSTERESIS));
export const RADAR_ALTITUDE_BOTTOM_FULL_M = REGIONAL_BOTTOM_M;
export const RADAR_ALTITUDE_BOTTOM_GONE_M = Math.round(METRO_BOTTOM_M * (1 - HYSTERESIS));
/** Floor kept outside the auto window when a layer is switched on by hand, so it never looks invisible. */
export const RADAR_MANUAL_ALTITUDE_FLOOR = 0.55;

/** Lightning density is full down to 350 km and fades across Regional. */
export const LIGHTNING_ALTITUDE_BOTTOM_FULL_M = 350_000;
export const LIGHTNING_ALTITUDE_BOTTOM_GONE_M = Math.round(REGIONAL_BOTTOM_M * (1 - HYSTERESIS));

function logSmoothstep(lo: number, hi: number, value: number): number {
  if (!(value > lo)) return 0;
  if (value >= hi) return 1;
  const t = Math.log(value / lo) / Math.log(hi / lo);
  return t * t * (3 - 2 * t);
}

type Options = { manualFloor?: number };

const floorOf = (manualFloor: number): number => (Number.isFinite(manualFloor) ? Math.max(0, Math.min(1, manualFloor)) : 0);

/**
 * Altitude-driven opacity factor (0-1) for lightning density. Full at and above 350 km, fading to 0 by
 * 105.6 km when auto-managed, or holding `manualFloor` when switched on by hand.
 */
export function lightningAltitudeOpacityFactor(altitudeM: number, { manualFloor = RADAR_MANUAL_ALTITUDE_FLOOR }: Options = {}): number {
  if (!Number.isFinite(altitudeM) || altitudeM <= 0) return 1;
  const lower = logSmoothstep(LIGHTNING_ALTITUDE_BOTTOM_GONE_M, LIGHTNING_ALTITUDE_BOTTOM_FULL_M, altitudeM);
  return Math.max(floorOf(manualFloor), lower);
}

/** Altitude-driven opacity factor (0-1) for rain radar. A height that is not a number returns 1. */
export function radarAltitudeOpacityFactor(altitudeM: number, { manualFloor = RADAR_MANUAL_ALTITUDE_FLOOR }: Options = {}): number {
  if (!Number.isFinite(altitudeM) || altitudeM <= 0) return 1;
  const upper = 1 - logSmoothstep(RADAR_ALTITUDE_TOP_FULL_M, RADAR_ALTITUDE_TOP_GONE_M, altitudeM);
  const lower = logSmoothstep(RADAR_ALTITUDE_BOTTOM_GONE_M, RADAR_ALTITUDE_BOTTOM_FULL_M, altitudeM);
  return Math.max(floorOf(manualFloor), upper * lower);
}

type View = { getZoom(): number; getCenter(): { lat: number }; getContainer(): HTMLElement };

/** The height, in metres, of a camera that sees what the map shows (a 36.87 degree field of view). */
export function cameraHeightM(map: View): number {
  const cosine = Math.max(0.05, Math.cos((map.getCenter().lat * Math.PI) / 180));
  const metresPerPixel = (78271.517 * cosine) / 2 ** map.getZoom();
  return metresPerPixel * Math.max(1, map.getContainer().clientHeight) * 1.5;
}
