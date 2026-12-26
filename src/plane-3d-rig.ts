// Smoothing for the chase and drone cameras: the camera follows the plane's heading with a little
// lag, and moves in and out gradually instead of in wheel-sized steps.

/** Time constant of the camera's heading, s. */
export const CAMERA_HEADING_TAU_S = 0.5;
/** Time constant of the camera's distance, s. */
export const CAMERA_DISTANCE_TAU_S = 0.15;

const ease = (dt: number, tau: number) => 1 - Math.exp(-Math.max(0, dt) / tau);
const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

export type Rig = { headingDeg: number; distance: number };

export function createChaseRig() {
  let now: Rig | null = null;
  return {
    /** Forget everything: the next step starts exactly where it is asked to. */
    reset(): void {
      now = null;
    },
    step(want: Rig, dtS: number, immediate = false): Rig {
      if (!now || immediate) {
        now = { ...want };
      } else {
        now = {
          headingDeg: wrap360(now.headingDeg + wrap180(want.headingDeg - now.headingDeg) * ease(dtS, CAMERA_HEADING_TAU_S)),
          // Eased as a ratio, so it feels the same at every distance.
          distance: now.distance * Math.pow(want.distance / now.distance, ease(dtS, CAMERA_DISTANCE_TAU_S)),
        };
      }
      return now;
    },
  };
}
