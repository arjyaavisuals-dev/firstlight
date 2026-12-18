// The maths of the 3D view: a camera that flies behind and above the chosen plane. Ported
// from Aegis Martin (src/lib/aircraft-view.ts, MIT License), chase view only.
//
// MapLibre's camera is a point on the ground, a zoom, a bearing and a pitch, not "a point in
// the air looking this way", so placing the camera at a given height means working out the
// centre and zoom that put it there. Everything here is pure, so it can be tested.

/** What the panel hands the 3D view about the chosen plane, once a second. */
export type Plane3DState = {
  lng: number;
  lat: number;
  /** Metres above sea level; 0 on the ground. */
  altM: number;
  /** Degrees clockwise from north. */
  headingDeg: number;
  speedKt: number | null;
  onGround: boolean;
  /** The ICAO type code, such as B738. */
  typeCode: string;
  helicopter: boolean;
  /** performance.now() when this was published, so the position can be carried on from it. */
  receivedAt: number;
};

/** Where the plane is at an instant. */
export type Pose = { lng: number; lat: number; altM: number; headingDeg: number };

/** A MapLibre camera: a ground point, a zoom, a bearing and a pitch (0 straight down, 90 the horizon). */
export type CameraPlan = { center: { lng: number; lat: number }; zoom: number; bearing: number; pitch: number };

/**
 * Where the viewer has turned the camera from straight behind the plane. Yaw is degrees to
 * the right of the heading; pitch is degrees above the view's rest.
 */
export type Look = { yawDeg: number; pitchDeg: number };
export const LOOK_REST: Look = { yawDeg: 0, pitchDeg: 0 };

/** How much larger than life the model is drawn: a 40 m airliner seen from a kilometre away is a speck. */
export const MODEL_SCALE = 10;

const DEG = Math.PI / 180;
const KT_TO_MS = 1852 / 3600;
const EARTH_RADIUS_M = 6_371_008.8;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;
/** MapLibre's world is 512 px wide at zoom 0. */
const TILE_SIZE = 512;
/** MapLibre puts the camera 1.5 viewport heights from its centre point (a 36.87° field of view). */
const CAMERA_DISTANCE_PER_HEIGHT = 1.5;
/** The most the map can be tilted: the view never looks more level than 5° below the horizon. */
export const MAX_PITCH_DEG = 85;
const MIN_ZOOM = 1.5;
const MAX_ZOOM = 22;
const MIN_CAMERA_ALT_M = 3;
/** How long a published position is carried on from before it is held where it was. */
const MAX_CARRY_S = 8;
/** How quickly the drawn plane closes on the published one, per second. */
const SMOOTH_RATE = 3;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

/** The point `distM` along a great circle from (lat, lng) on bearing `deg`. */
export function travel(lat: number, lng: number, deg: number, distM: number): { lat: number; lng: number } {
  const d = distM / EARTH_RADIUS_M;
  const t = deg * DEG;
  const p1 = lat * DEG;
  const l1 = lng * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / DEG, lng: wrap180(l2 / DEG) };
}

/** The plane at `nowMs` (performance.now() time), carried on from its last published position. */
export function poseAt(s: Plane3DState, nowMs: number): Pose {
  const dt = clamp((nowMs - s.receivedAt) / 1000, 0, MAX_CARRY_S);
  let { lat, lng } = s;
  if (!s.onGround && s.speedKt !== null && s.speedKt > 0) {
    ({ lat, lng } = travel(s.lat, s.lng, s.headingDeg, s.speedKt * KT_TO_MS * dt));
  }
  return { lng, lat, altM: s.onGround ? 0 : Math.max(0, s.altM), headingDeg: s.headingDeg };
}

/**
 * The MapLibre camera that sits at (lng, lat), `altM` above the ground, looking along
 * `bearingDeg` at `pitchDeg` from straight down.
 *
 * MapLibre puts its camera `1.5 × viewport height` pixels from the ground point it is centred
 * on, along the view direction. So a camera at height A with pitch p is A / cos(p) from its
 * centre, and the centre lies A·tan(p) ahead of it on the ground; the zoom is the one at which
 * that distance in metres is 1.5 viewport heights in pixels.
 */
export function planCamera(o: {
  lng: number;
  lat: number;
  altM: number;
  bearingDeg: number;
  pitchDeg: number;
  viewportH: number;
}): CameraPlan {
  const pitch = clamp(o.pitchDeg, 0, MAX_PITCH_DEG);
  const alt = Math.max(o.altM, MIN_CAMERA_ALT_M);
  const distM = alt / Math.cos(pitch * DEG);
  const distPx = CAMERA_DISTANCE_PER_HEIGHT * Math.max(o.viewportH, 200);
  const zoom = Math.log2((distPx * EARTH_CIRCUMFERENCE_M * Math.cos(o.lat * DEG)) / (TILE_SIZE * distM));
  return {
    center: travel(o.lat, o.lng, o.bearingDeg, distM * Math.sin(pitch * DEG)),
    zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM),
    bearing: wrap360(o.bearingDeg),
    pitch,
  };
}

/**
 * The camera behind and above the plane, looking at it. `lengthVisM` is the model's drawn
 * length; the camera keeps three lengths back, and at least 7% of the altitude, since MapLibre
 * clips anything nearer than about 4.5% of it.
 */
export function chasePlan(pose: Pose, lengthVisM: number, viewportH: number, look: Look = LOOK_REST): CameraPlan {
  const back0 = Math.max(3 * lengthVisM, 0.07 * Math.max(pose.altM, 300));
  const up0 = Math.max(0.9 * lengthVisM, 0.3 * back0);
  // A look turns the camera round the plane on a sphere of the same radius: yaw swings it round,
  // pitch raises or lowers it, and it keeps looking at the plane.
  const dist = Math.hypot(back0, up0);
  const lookDown = clamp(Math.atan2(up0, back0) / DEG - look.pitchDeg, 5, 85);
  const back = dist * Math.cos(lookDown * DEG);
  const up = dist * Math.sin(lookDown * DEG);
  const heading = pose.headingDeg + look.yawDeg;
  const cam = travel(pose.lat, pose.lng, heading + 180, back);
  return planCamera({ lng: cam.lng, lat: cam.lat, altM: pose.altM + up, bearingDeg: heading, pitchDeg: 90 - lookDown, viewportH });
}

/** `a` moved a fraction `t` of the way round to `b`, by the shorter way; degrees. */
export function lerpAngleDeg(a: number, b: number, t: number): number {
  return a + wrap180(b - a) * t;
}

/**
 * The drawn plane eased toward the published one. A fresh position can land a few hundred
 * metres from where the plane was carried to; closing on it over a third of a second keeps
 * the camera from jerking.
 */
export function approachPose(from: Pose | null, to: Pose, dtS: number): Pose {
  if (!from) return to;
  const k = 1 - Math.exp(-Math.max(0, dtS) * SMOOTH_RATE);
  return {
    lng: from.lng + wrap180(to.lng - from.lng) * k,
    lat: from.lat + (to.lat - from.lat) * k,
    altM: from.altM + (to.altM - from.altM) * k,
    headingDeg: wrap360(lerpAngleDeg(from.headingDeg, to.headingDeg, k)),
  };
}

/** A camera `t` (0..1) of the way from `a` to `b`, for flying in from wherever the map was. */
export function blendPlans(a: CameraPlan, b: CameraPlan, t: number): CameraPlan {
  return {
    center: {
      lng: a.center.lng + wrap180(b.center.lng - a.center.lng) * t,
      lat: a.center.lat + (b.center.lat - a.center.lat) * t,
    },
    zoom: a.zoom + (b.zoom - a.zoom) * t,
    bearing: wrap360(lerpAngleDeg(a.bearing, b.bearing, t)),
    pitch: a.pitch + (b.pitch - a.pitch) * t,
  };
}

/**
 * The rotation about the vertical that turns a model's nose (+X) onto `headingDeg`, in the
 * frame the 3D layer draws in: X east, Y up, Z south. three.js's rotation.y of θ takes +X to
 * (cos θ, 0, −sin θ).
 */
export const yawForHeading = (headingDeg: number): number => Math.PI / 2 - headingDeg * DEG;

// ── Looking around ───────────────────────────────────────────────────────────────────────
// Arrow keys turn the view round the plane in 5° steps, Shift in 45°, to see a model from
// every side. The idea and the step sizes follow God's Eye View (MIT); the code is this project's.

export const LOOK_STEP_DEG = 5;
export const LOOK_COARSE_STEP_DEG = 45;
const LOOK_UP_MAX_DEG = 5;
const LOOK_DOWN_MAX_DEG = 80;
/** The eased view's time constant: three of them close 95% of a step. */
export const LOOK_EASE_TAU_MS = 60;
const LOOK_SETTLE_DEG = 0.05;

export type LookStep = { axis: 'yaw' | 'pitch'; sign: 1 | -1; stepDeg: number };

const LOOK_ARROWS: Record<string, { axis: 'yaw' | 'pitch'; sign: 1 | -1 }> = {
  ArrowLeft: { axis: 'yaw', sign: -1 },
  ArrowRight: { axis: 'yaw', sign: 1 },
  ArrowUp: { axis: 'pitch', sign: 1 },
  ArrowDown: { axis: 'pitch', sign: -1 },
};

/** A yaw wrapped to (−180, 180]: negative to the left, positive to the right. */
export function wrapLookYaw(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let w = wrap360(deg);
  if (w > 180) w -= 360;
  return w === 0 ? 0 : w;
}

/** A pitch held between looking nearly straight down and the map's own limit above the rest. */
export function clampLookPitch(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const p = clamp(deg, -LOOK_DOWN_MAX_DEG, LOOK_UP_MAX_DEG);
  return p === 0 ? 0 : p;
}

/** The step an arrow key asks for, or null for any other key. */
export function lookKeyStep(key: string, coarse = false): LookStep | null {
  const arrow = LOOK_ARROWS[key];
  return arrow ? { ...arrow, stepDeg: coarse ? LOOK_COARSE_STEP_DEG : LOOK_STEP_DEG } : null;
}

/** The next multiple of `step` from `value` in the direction `sign`; a value off the grid lands on it first. */
function nextOnGrid(value: number, sign: number, step: number): number {
  const cells = value / step;
  const next = sign > 0 ? Math.floor(cells + 1e-9) + 1 : Math.ceil(cells - 1e-9) - 1;
  return next * step;
}

/** One key step applied to a look target. */
export function stepLook(target: Look, step: LookStep | null): Look {
  const yawDeg = wrapLookYaw(target.yawDeg);
  const pitchDeg = clampLookPitch(target.pitchDeg);
  if (!step) return { yawDeg, pitchDeg };
  return step.axis === 'yaw'
    ? { yawDeg: wrapLookYaw(nextOnGrid(yawDeg, step.sign, step.stepDeg)), pitchDeg }
    : { yawDeg, pitchDeg: clampLookPitch(nextOnGrid(pitchDeg, step.sign, step.stepDeg)) };
}

/** The shown look moved toward its target; yaw takes the shorter way round, and `immediate` jumps. */
export function easeLook(current: Look | null, target: Look, dtMs: number, immediate = false): Look {
  const goalYaw = wrapLookYaw(target.yawDeg);
  const goalPitch = clampLookPitch(target.pitchDeg);
  if (immediate || !current) return { yawDeg: goalYaw, pitchDeg: goalPitch };
  const k = Number.isFinite(dtMs) && dtMs > 0 ? 1 - Math.exp(-dtMs / LOOK_EASE_TAU_MS) : 0;
  const yawError = wrapLookYaw(goalYaw - current.yawDeg);
  const pitchError = goalPitch - current.pitchDeg;
  return {
    yawDeg: Math.abs(yawError * (1 - k)) < LOOK_SETTLE_DEG ? goalYaw : wrapLookYaw(current.yawDeg + yawError * k),
    pitchDeg: Math.abs(pitchError * (1 - k)) < LOOK_SETTLE_DEG ? goalPitch : current.pitchDeg + pitchError * k,
  };
}
