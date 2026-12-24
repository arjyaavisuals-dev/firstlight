// How the drawn plane moves in the 3D view, from one frame to the next.
//
// planes.ts hands over a fix of the chosen plane about once a second: where it is believed to be
// (carried on from its last report along its heading), plus its heading, speed and altitude.
// Those fixes are not a smooth path. A new report from the feed lands the position a few hundred
// metres or kilometres from where the plane was carried to, with a different heading, and a plane
// can drop out of the feed altogether. The camera sits a few plane lengths behind the plane and
// turns with it, so anything abrupt in the drawn plane's motion is a jolt on the whole screen.
//
// So the drawn plane is not put at the fix. It flies, as a real one would:
//  - it carries on at its own speed along its own heading every frame, and keeps doing so when
//    no fix comes;
//  - a fix only steers it: it turns and speeds up or slows down toward where the fix says the
//    plane is, with limits on how fast it may turn and accelerate, so a jump in the data becomes
//    a gentle turn or a gentle change of pace and never a jerk;
//  - how hard it is steered is bounded, and a large error is worked off over about a minute;
//  - altitude follows the same way, with a limit on the climb rate.
// Position, heading and speed are all continuous, whatever the fixes do and however the frames
// are timed.
import { travel, type Pose } from './plane-3d-camera';

/** A plane reported slower than this is treated as standing still, as on the 2D map (planes.ts). */
export const MIN_MOVING_KT = 40;

const KT_TO_MS = 1852 / 3600;
const M_PER_DEG = 111_195;
const DEG = Math.PI / 180;

/** The longest step of time one frame is allowed to take, so a stalled tab does not leap. */
const MAX_STEP_S = 0.1;
/** How long a fix is carried on from before the plane is held where that put it. */
const MAX_CARRY_S = 600;
/** A fix may be a little ahead of the frame that uses it (the frame's clock is when it began). */
const MAX_FIX_AHEAD_S = 0.25;

/** Steering: the correction speed asked for per metre of error. */
const STEER_RATE = 0.25;
/** The correction speed always allowed (m/s) and the share of the plane's own speed allowed on top. */
const STEER_MIN_MS = 30;
const STEER_SHARE = 0.2;
/** Whatever the error, it is worked off over about this long (seconds): a larger error is steered harder. */
const ABSORB_S = 40;

/** Speed follows what it is steered to with this time constant (s), at no more than this (m/s²). */
const SPEED_TAU_S = 1.2;
const ACCEL_MAX_MS2 = 8;
/** The same for the heading: time constant (s) and the most it may turn (°/s), a little over a standard-rate turn. */
const HEADING_TAU_S = 1;
const TURN_MAX_DEG_S = 6;
/** A plane hardly moving may turn on the spot much faster. */
const SLOW_TURN_MAX_DEG_S = 40;
/** Below this speed (m/s) the way the plane is going means nothing, and the feed's heading is used. */
const SLOW_MS = 5;
/** Altitude: the correction per metre of error, the most it may climb (m/s), and the time constant (s). */
const CLIMB_STEER_RATE = 0.3;
const CLIMB_MAX_MS = 30;
const CLIMB_TAU_S = 0.8;
/** A moving plane is steered back by no more than this share of its speed, and sideways by no more
    than this one, so a report that lands behind it slows it a little and never stops or turns it round. */
const BRAKE_SHARE = 0.2;
const DRIFT_SHARE = 0.3;
/** A plane this far from where the fix puts it is a different plane or a bad fix: jump to it. */
const SNAP_M = 30_000;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;
/** The share of the way to a goal covered in `dt` by something with time constant `tau`. */
const ease = (dt: number, tau: number) => 1 - Math.exp(-Math.max(0, dt) / tau);

/** A report of where the plane is, as planes.ts publishes it. */
export type Fix = {
  lng: number;
  lat: number;
  /** Metres above sea level. */
  altM: number;
  /** Degrees clockwise from north. */
  headingDeg: number;
  speedKt: number | null;
  onGround: boolean;
  /** performance.now() when the position was true. */
  at: number;
};

export interface Follower {
  /** A new fix: the plane is steered toward it from here on. */
  update(fix: Fix): void;
  /** The drawn plane at `now` (a performance.now() time); null until there has been a fix. */
  step(now: number): Pose | null;
  /** Forget everything: the next fix is where the plane starts. */
  reset(): void;
}

/** Where a fix says the plane is at a time, and its velocity there (m/s east and north). */
function aim(fix: Fix, now: number): { lng: number; lat: number; altM: number; vE: number; vN: number } {
  const altM = fix.onGround ? 0 : Math.max(0, fix.altM);
  const speed = !fix.onGround && fix.speedKt !== null && fix.speedKt >= MIN_MOVING_KT ? fix.speedKt * KT_TO_MS : 0;
  if (speed === 0) return { lng: fix.lng, lat: fix.lat, altM, vE: 0, vN: 0 };
  const since = (now - fix.at) / 1000;
  const here = travel(fix.lat, fix.lng, fix.headingDeg, speed * clamp(since, -MAX_FIX_AHEAD_S, MAX_CARRY_S));
  // Past the limit the plane is held where it got to, not sent on for ever.
  const holding = since > MAX_CARRY_S;
  const h = fix.headingDeg * DEG;
  return { lng: here.lng, lat: here.lat, altM, vE: holding ? 0 : speed * Math.sin(h), vN: holding ? 0 : speed * Math.cos(h) };
}

const valid = (f: Fix) => Number.isFinite(f.lng) && Number.isFinite(f.lat) && Math.abs(f.lat) <= 90 && Number.isFinite(f.at);

export function createFollower(): Follower {
  let fix: Fix | null = null;
  let started = false;
  let last: number | null = null;
  let lng = 0;
  let lat = 0;
  let alt = 0;
  let heading = 0;
  /** Ground speed, m/s, along the heading. */
  let speed = 0;
  let climb = 0;

  const pose = (): Pose => ({ lng, lat, altM: alt, headingDeg: wrap360(heading) });

  const jumpTo = (goal: { lng: number; lat: number; altM: number; vE: number; vN: number }, f: Fix) => {
    lng = goal.lng;
    lat = goal.lat;
    alt = goal.altM;
    heading = f.headingDeg;
    speed = Math.hypot(goal.vE, goal.vN);
    climb = 0;
  };

  return {
    reset() {
      fix = null;
      started = false;
      last = null;
      speed = 0;
      climb = 0;
    },

    update(next) {
      if (!valid(next)) return;
      // A missing heading or altitude keeps the last one rather than turning the plane north.
      fix = {
        ...next,
        headingDeg: Number.isFinite(next.headingDeg) ? next.headingDeg : fix?.headingDeg ?? heading,
        altM: Number.isFinite(next.altM) ? next.altM : fix?.altM ?? 0,
      };
    },

    step(now) {
      if (!fix) return null;
      const dt = last === null ? 0 : clamp((now - last) / 1000, 0, MAX_STEP_S);
      last = now;
      const goal = aim(fix, now);

      if (!started) {
        started = true;
        jumpTo(goal, fix);
        return pose();
      }

      // Where the plane is from where it should be, in metres.
      const cosLat = Math.max(0.05, Math.cos(lat * DEG));
      const errE = wrap180(goal.lng - lng) * M_PER_DEG * cosLat;
      const errN = (goal.lat - lat) * M_PER_DEG;
      const error = Math.hypot(errE, errN);
      if (error > SNAP_M) {
        jumpTo(goal, fix);
        return pose();
      }

      // The velocity it is steered to: the plane's own, plus a bounded share of the error.
      const goalSpeed = Math.hypot(goal.vE, goal.vN);
      const limit = Math.max(STEER_MIN_MS + STEER_SHARE * goalSpeed, error / ABSORB_S);
      const push = Math.min(STEER_RATE * error, limit);
      let pushE = error > 0 ? (errE / error) * push : 0;
      let pushN = error > 0 ? (errN / error) * push : 0;
      if (goalSpeed > SLOW_MS) {
        const aheadE = goal.vE / goalSpeed, aheadN = goal.vN / goalSpeed;
        const along = Math.max(pushE * aheadE + pushN * aheadN, -BRAKE_SHARE * goalSpeed);
        const across = clamp(pushE * aheadN - pushN * aheadE, -DRIFT_SHARE * goalSpeed, DRIFT_SHARE * goalSpeed);
        pushE = along * aheadE + across * aheadN;
        pushN = along * aheadN - across * aheadE;
      }
      const wantE = goal.vE + pushE;
      const wantN = goal.vN + pushN;
      const wantSpeed = Math.hypot(wantE, wantN);
      const wantCourse = wantSpeed > SLOW_MS ? Math.atan2(wantE, wantN) / DEG : fix.headingDeg;

      // Turn toward it and change pace toward it, each within its limit.
      const turnMax = (speed > SLOW_MS || wantSpeed > SLOW_MS ? TURN_MAX_DEG_S : SLOW_TURN_MAX_DEG_S) * dt;
      heading = wrap360(heading + clamp(wrap180(wantCourse - heading) * ease(dt, HEADING_TAU_S), -turnMax, turnMax));
      const accelMax = ACCEL_MAX_MS2 * dt;
      speed = Math.max(0, speed + clamp((wantSpeed - speed) * ease(dt, SPEED_TAU_S), -accelMax, accelMax));

      // Fly.
      const h = heading * DEG;
      lat += (speed * Math.cos(h) * dt) / M_PER_DEG;
      lng = wrap180(lng + (speed * Math.sin(h) * dt) / (M_PER_DEG * cosLat));

      // Altitude, with its own limit on the climb rate.
      const wantClimb = clamp(CLIMB_STEER_RATE * (goal.altM - alt), -CLIMB_MAX_MS, CLIMB_MAX_MS);
      climb += (wantClimb - climb) * ease(dt, CLIMB_TAU_S);
      alt = Math.max(0, alt + climb * dt);
      return pose();
    },
  };
}
