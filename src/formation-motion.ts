// How an escort gets to its place: it does not jump when the formation changes. It accelerates toward
// the new slot, eases off as it arrives, keeps clear of the lead's tail on the way, and banks, yaws
// and pitches into its manoeuvre as a real wingman would. All in the lead's own frame, in map metres;
// pure maths, so it can be tested. plane-3d.ts steps it every frame.
import type { SlotTarget } from './formation';

/** An escort's place and velocity in the lead's frame (relative to the lead, not the ground). */
export type Motion = { forwardM: number; rightM: number; upM: number; vF: number; vR: number; vU: number };

/** How much the escort leans into its manoeuvre, on top of the lead's own bank, heading and pitch. */
export type Cues = { bankDeg: number; headingDeg: number; pitchDeg: number };

/** Fastest the escort closes on its slot, in slot sizes a second. */
export const MAX_SPEED = 0.3;
/** How hard it speeds up and brakes, in slot sizes a second a second. */
export const ACCEL = 0.22;
/** Inside this many slot sizes of the lead's middle it is pushed outward, so it never flies through the lead. */
export const KEEP_OUT = 0.85;
/** Within this many slot sizes of the slot, and nearly still, it is in. */
const SETTLED = 0.01;
const MAX_STEP_S = 0.25;

/** The lean at full manoeuvring speed, degrees. */
const BANK_DEG = 28;
const HEADING_DEG = 18;
const PITCH_DEG = 8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** An escort already in its slot and at rest (as at the start, so the formation begins formed). */
export const settled = (t: SlotTarget): Motion => ({ forwardM: t.forwardM, rightM: t.rightM, upM: t.upM, vF: 0, vR: 0, vU: 0 });

/** Move an escort `dtS` seconds toward `target`, where `unitM` is the slot size. */
export function stepMotion(m: Motion, target: SlotTarget, unitM: number, dtS: number): Motion {
  const dt = clamp(Number.isFinite(dtS) ? dtS : 0, 0, MAX_STEP_S);
  if (!(unitM > 0) || dt === 0) return m;
  const vmax = MAX_SPEED * unitM;
  const accel = ACCEL * unitM;

  const ef = target.forwardM - m.forwardM;
  const er = target.rightM - m.rightM;
  const eu = target.upM - m.upM;
  const dist = Math.hypot(ef, er, eu);

  // Head for the slot at a speed it can still stop from: v² = 2·a·distance.
  const speed = Math.min(vmax, Math.sqrt(2 * accel * dist));
  let wantF = dist > 1e-6 ? (ef / dist) * speed : 0;
  let wantR = dist > 1e-6 ? (er / dist) * speed : 0;
  const wantU = dist > 1e-6 ? (eu / dist) * speed : 0;

  // Close to the lead and level with it: bear away from its middle, to the side the escort is already on.
  const r = Math.hypot(m.forwardM, m.rightM);
  const keep = KEEP_OUT * unitM;
  if (r < keep && Math.abs(m.upM) < 0.25 * unitM) {
    const push = (1 - r / keep) * vmax * 1.5;
    const nf = r > 1e-6 ? m.forwardM / r : -1;
    const nr = r > 1e-6 ? m.rightM / r : target.rightM >= 0 ? 1 : -1;
    wantF += nf * push;
    wantR += nr * push;
  }

  // Change velocity toward the wanted one, but only as fast as the escort can accelerate.
  let dF = wantF - m.vF;
  let dR = wantR - m.vR;
  let dU = wantU - m.vU;
  const dv = Math.hypot(dF, dR, dU);
  const room = accel * dt;
  if (dv > room) {
    const k = room / dv;
    dF *= k;
    dR *= k;
    dU *= k;
  }
  const vF = m.vF + dF;
  const vR = m.vR + dR;
  const vU = m.vU + dU;

  const next: Motion = { forwardM: m.forwardM + vF * dt, rightM: m.rightM + vR * dt, upM: m.upM + vU * dt, vF, vR, vU };
  // In the slot and nearly still: stay there exactly.
  if (dist < SETTLED * unitM && Math.hypot(vF, vR, vU) < SETTLED * unitM) return settled(target);
  return next;
}

/** How hard the escort's engines work: idling in its slot, up to full afterburner when it is closing on one at top speed. */
export function thrustOf(m: Motion, unitM: number): number {
  const vmax = MAX_SPEED * unitM;
  if (!(vmax > 0)) return 0;
  // Speeding up to catch the lead takes the most; sliding sideways or dropping back takes little.
  return clamp(Math.hypot(m.vF, m.vR, m.vU) / vmax + (m.vF > 0 ? 0.15 : 0), 0, 1);
}

/** The lean an escort shows for how it is moving: it banks and yaws toward a move to the right, and pitches with a climb. */
export function cues(m: Motion, unitM: number): Cues {
  const vmax = MAX_SPEED * unitM;
  if (!(vmax > 0)) return { bankDeg: 0, headingDeg: 0, pitchDeg: 0 };
  const side = clamp(m.vR / vmax, -1, 1);
  const climb = clamp(m.vU / vmax, -1, 1);
  return { bankDeg: side * BANK_DEG, headingDeg: side * HEADING_DEG, pitchDeg: climb * PITCH_DEG };
}
