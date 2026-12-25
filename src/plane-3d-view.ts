// Pure helpers for the 3D view's extras: the camera views (chase, cockpit, wing, drone), the plane's
// banking and pitching, where the sun is on the screen, and how high MapLibre really put the
// camera. Nothing here touches the map, so it can be tested.
import { planCamera, travel, type CameraPlan, type Look, type Pose } from './plane-3d-camera';

export type ViewId = 'chase' | 'cockpit' | 'wing' | 'drone';

export const VIEWS = [
  { id: 'chase', label: 'Chase' },
  { id: 'cockpit', label: 'Cockpit' },
  { id: 'wing', label: 'Wing' },
  { id: 'drone', label: 'Drone' },
] as const;

/** The view after this one, for the V key. */
export function nextView(v: ViewId): ViewId {
  const i = VIEWS.findIndex(x => x.id === v);
  return VIEWS[(i + 1) % VIEWS.length].id;
}

/** The drone view sits further back than the chase view and slowly circles the plane. */
export const DRONE_DISTANCE = 2.4;
export const DRONE_YAW_DEG_S = 5;

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How far above the ground a pilot's eyes are, and how far forward of the plane's middle, as shares of its length. */
export const COCKPIT_EYE_FRAC = 0.105;
const COCKPIT_FORWARD_FRAC = 0.38;

/**
 * The camera in the cockpit: at the nose, at `eyeAltM`, looking along the heading. MapLibre's
 * pitch stops 5° short of the horizon, so the view always looks at least that far down.
 */
export function cockpitPlan(pose: Pose, eyeAltM: number, lengthM: number, viewportH: number, look: Look): CameraPlan {
  const eye = travel(pose.lat, pose.lng, pose.headingDeg, lengthM * COCKPIT_FORWARD_FRAC);
  const lookDown = clamp(5 - look.pitchDeg, 5, 85);
  return planCamera({
    lng: eye.lng,
    lat: eye.lat,
    altM: eyeAltM,
    bearingDeg: pose.headingDeg + look.yawDeg,
    pitchDeg: 90 - lookDown,
    viewportH,
  });
}

const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
const TILE_SIZE = 512;
const CAMERA_DISTANCE_PER_HEIGHT = 1.5;

/**
 * The altitude a camera plan puts the camera at, over flat ground: the inverse of planCamera.
 * With terrain on, MapLibre may lift the camera; comparing this with where the camera really is
 * says by how much.
 */
export function cameraAltOf(plan: CameraPlan, viewportH: number): number {
  const distPx = CAMERA_DISTANCE_PER_HEIGHT * Math.max(viewportH, 200);
  const distM = (distPx * EARTH_CIRCUMFERENCE_M * Math.cos(plan.center.lat * DEG)) / (TILE_SIZE * 2 ** plan.zoom);
  return distM * Math.cos(plan.pitch * DEG);
}

/** The tangent of half MapLibre's vertical field of view (36.87°). */
const TAN_HALF_FOV = 1 / 3;

/**
 * Below this many frames a second, for this many windows running, terrain is too heavy for the
 * device. Loading mountains slows any device for a while, so only a long, bad spell counts.
 */
const MIN_FPS = 15;
const SLOW_WINDOWS = 5;
const SETTLE_MS = 10_000; // the first tiles and the fly-in are always uneven
const WINDOW_MS = 3000;

/**
 * Feed it every frame's time and gap (ms); it answers true once the frame rate has stayed low.
 * A gap of a second or more is a hidden tab, not a slow device, and starts again.
 */
export function frameWatch(): { (now: number, gap: number): boolean; reset(): void } {
  let settled = 0, start = 0, count = 0, slow = 0;
  const reset = () => {
    settled = start = count = slow = 0;
  };
  const watch = (now: number, gap: number) => {
    if (gap >= 1000) reset();
    if (!settled) settled = now + SETTLE_MS;
    if (now < settled) return false;
    if (!start) {
      start = now;
      return false;
    }
    count++;
    if (now - start < WINDOW_MS) return false;
    slow = (count * 1000) / (now - start) < MIN_FPS ? slow + 1 : 0;
    start = now;
    count = 0;
    return slow >= SLOW_WINDOWS;
  };
  return Object.assign(watch, { reset });
}

/** How far down the screen the horizon is, as a share of its height (below 0: above the screen). */
export function horizonFromTop(pitch: number): number {
  return (1 - Math.tan((90 - pitch) * DEG) / TAN_HALF_FOV) / 2;
}

/**
 * Where the sun is in the picture, as -1..1 from the middle (x to the right, y up), and how far
 * in front of the camera it is (z, 1 dead ahead). null when it is behind the camera.
 * `pitch` is MapLibre's: 0 looking straight down, 90 at the horizon.
 */
export function sunScreenPos(
  azimuthDeg: number,
  elevationDeg: number,
  bearingDeg: number,
  pitch: number,
  aspect: number,
): { x: number; y: number; z: number } | null {
  const b = bearingDeg * DEG;
  const e = (pitch - 90) * DEG; // the way the camera points, above the horizon (below, here)
  const f = [Math.sin(b) * Math.cos(e), Math.cos(b) * Math.cos(e), Math.sin(e)] as const;
  const r = [Math.cos(b), -Math.sin(b), 0] as const;
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]] as const;
  const a = azimuthDeg * DEG;
  const h = elevationDeg * DEG;
  const s = [Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h), Math.sin(h)] as const;
  const dot = (p: readonly [number, number, number]) => p[0] * s[0] + p[1] * s[1] + p[2] * s[2];
  const z = dot(f);
  if (z <= 0.05) return null;
  return { x: dot(r) / z / (TAN_HALF_FOV * Math.max(0.2, aspect)), y: dot(u) / z / TAN_HALF_FOV, z };
}

// ── Banking and pitching ────────────────────────────────────────────────────────────────
// The feed gives a heading, a speed and an altitude, not an attitude. A real plane banks to
// turn and pitches to climb, so the drawn one does the same, worked out from how its heading
// and altitude are changing.

export type AttitudeState = { bankDeg: number; pitchDeg: number; vsMs: number };
export const LEVEL: AttitudeState = { bankDeg: 0, pitchDeg: 0, vsMs: 0 };

/** The steepest bank drawn; an airliner seldom goes past 30°. */
export const MAX_BANK_DEG = 32;
const MAX_PITCH_UP_DEG = 16;
const MAX_PITCH_DOWN_DEG = -10;
/** A plane in cruise holds its nose a little above its path. */
const CRUISE_ALPHA_DEG = 2.5;
const BANK_TAU_S = 1.2;
const PITCH_TAU_S = 1.5;
const VS_TAU_S = 1.5;
const G = 9.81;

const ease = (dt: number, tau: number) => 1 - Math.exp(-Math.max(0, dt) / tau);

export function stepAttitude(
  prev: AttitudeState,
  o: { dtS: number; turnDegS: number; climbMs: number; speedMs: number; onGround: boolean },
): AttitudeState {
  const turn = Number.isFinite(o.turnDegS) ? o.turnDegS : 0;
  const climb = Number.isFinite(o.climbMs) ? o.climbMs : 0;
  const speed = Math.max(0, Number.isFinite(o.speedMs) ? o.speedMs : 0);
  // A coordinated turn: tan(bank) = speed × turn rate / g.
  const wantBank = o.onGround ? 0 : clamp(Math.atan((speed * turn * DEG) / G) / DEG, -MAX_BANK_DEG, MAX_BANK_DEG);
  const wantPitch = o.onGround
    ? 0
    : clamp(Math.atan2(climb, Math.max(speed, 40)) / DEG + CRUISE_ALPHA_DEG, MAX_PITCH_DOWN_DEG, MAX_PITCH_UP_DEG);
  return {
    bankDeg: prev.bankDeg + (wantBank - prev.bankDeg) * ease(o.dtS, BANK_TAU_S),
    pitchDeg: prev.pitchDeg + (wantPitch - prev.pitchDeg) * ease(o.dtS, PITCH_TAU_S),
    vsMs: prev.vsMs + ((o.onGround ? 0 : climb) - prev.vsMs) * ease(o.dtS, VS_TAU_S),
  };
}
