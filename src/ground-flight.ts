// Takeoff and landing on the 2D map: which phase a plane is in, how big it is drawn and how long
// its position may be carried on. Pure, so it can be tested.
// Keeping grounded planes flat on the surface and letting landed ones go sooner follow the approach
// of God's Eye View (MIT License, Copyright (c) 2026 Bilawal Sidhu); the drawing is First Light's own.

export type Phase = 'ground' | 'takeoff' | 'landing' | 'cruise';

export type PhaseInput = {
  grounded?: boolean;
  /** Metres above sea level (the feed gives no height above the field). */
  alt?: number;
  speed_knots?: number | null;
  /** Feet per minute, positive climbing. */
  vertical_rate?: number | null;
};

/** Above this height or speed a climb or descent is not taken for a takeoff or landing. */
const LOW_M = 3000;
const SLOW_KT = 260;
const CLIMB_FPM = 300;
/** A plane this high is drawn at full size. */
const FULL_M = 1500;

export function phaseOf(f: PhaseInput): Phase {
  if (f.grounded) return 'ground';
  const rate = f.vertical_rate ?? 0;
  if ((f.alt ?? Infinity) > LOW_M || (f.speed_knots ?? 0) > SLOW_KT) return 'cruise';
  if (rate >= CLIMB_FPM) return 'takeoff';
  return rate <= -CLIMB_FPM ? 'landing' : 'cruise';
}

/** How far off the ground a plane looks: 0 on it, 1 fully airborne. */
export function liftOf(f: PhaseInput): number {
  const phase = phaseOf(f);
  if (phase === 'ground') return 0;
  if (phase === 'cruise') return 1;
  return Math.min(1, Math.max(0.2, (f.alt ?? 0) / FULL_M));
}

/** Seconds a lift change takes from ground to full size, so it reads as a rotation or a flare. */
const LIFT_S = 6;
export function stepLift(from: number, to: number, seconds: number): number {
  const step = Math.max(0, seconds) / LIFT_S;
  return from < to ? Math.min(to, from + step) : Math.max(to, from - step);
}

/** A large airliner, nose to tail or tip to tip (m). */
const PLANE_M = 45;
/** The smallest a parked plane is drawn (CSS px), so it can still be seen and clicked. */
const MIN_GROUND_PX = 6;

/** Drawn size of a plane on the ground: true to the map's scale, never above its airborne size. */
export function groundPx(zoom: number, lat: number, airPx: number): number {
  const metresPerPx = (40_075_016 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
  return Math.min(airPx, Math.max(MIN_GROUND_PX, PLANE_M / metresPerPx));
}

/** The longest a position is carried forward: a plane must not roll off the runway or fly past it. */
export function carryS(f: PhaseInput): number {
  const phase = phaseOf(f);
  return phase === 'ground' ? 8 : phase === 'cruise' ? Infinity : 75;
}

/** How long a plane missing from new data stays (ms). One that was landing has most likely landed. */
export function keepMs(f: PhaseInput): number {
  const phase = phaseOf(f);
  return phase === 'ground' || phase === 'landing' ? 90_000 : 360_000;
}
