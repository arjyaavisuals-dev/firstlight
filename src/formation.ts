// Where the escorts fly: a slot beside and behind the lead plane for each, held in the lead's own
// frame so they keep their places through every turn. Pure maths, nothing here touches the map.
//
// The models are drawn MODEL_SCALE times life size (plane-3d-camera.ts) while positions are in real
// metres, so the gaps are worked out from the drawn sizes: the lead and the escorts are kept apart
// by a share of how big they look, whichever models are chosen.
import { MODEL_SCALE } from './plane-3d-camera';

export type FormationId = 'vic' | 'abreast' | 'echelon-right' | 'echelon-left';

export const FORMATIONS: readonly { id: FormationId; label: string }[] = [
  { id: 'vic', label: 'Vic' },
  { id: 'abreast', label: 'Abreast' },
  { id: 'echelon-right', label: 'Echelon R' },
  { id: 'echelon-left', label: 'Echelon L' },
];

export const DEFAULT_FORMATION: FormationId = 'vic';

export const isFormationId = (v: unknown): v is FormationId => FORMATIONS.some(f => f.id === v);

/** An escort flying below the lead's level, on it, or above it. */
export type Stack = -1 | 0 | 1;

export const STACKS: readonly { value: Stack; label: string }[] = [
  { value: -1, label: 'Low' },
  { value: 0, label: 'Level' },
  { value: 1, label: 'High' },
];

export const isStack = (v: unknown): v is Stack => v === -1 || v === 0 || v === 1;

/** A place in the formation, in units of the slot size: `forward` ahead of the lead's middle (negative is behind), `right` to starboard. */
type Slot = { forward: number; right: number };

const SLOTS: Record<FormationId, readonly [Slot, Slot]> = {
  // Both behind the lead, one off each wing.
  vic: [{ forward: -0.8, right: -1 }, { forward: -0.8, right: 1 }],
  // Level with the lead, one on each side.
  abreast: [{ forward: 0, right: -1 }, { forward: 0, right: 1 }],
  // Stepped back in a line off one wing.
  'echelon-right': [{ forward: -0.8, right: 1 }, { forward: -1.6, right: 2 }],
  'echelon-left': [{ forward: -0.8, right: -1 }, { forward: -1.6, right: -2 }],
};

/** How far apart the planes sit. Tight keeps wingtips clear of each other at 0.8 whichever models are drawn. */
export const MIN_SPACING = 0.8;
export const MAX_SPACING = 2.5;
export const DEFAULT_SPACING = 1;

/** A spacing held inside its range; anything that is not a number is the default. */
export function clampSpacing(v: unknown): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  if (!Number.isFinite(n)) return DEFAULT_SPACING;
  return Math.min(MAX_SPACING, Math.max(MIN_SPACING, n));
}

/** The slot size at spacing 1, as a share of the mean of the lead's and the escort's drawn lengths. */
const SLOT_BASE = 1.3;
/** How far a high or low escort sits from the lead's level, as a share of the slot size. */
const STACK_RISE = 0.18;
/** How much wider than the two half-spans together the side gap is: wingtips keep a little air between them. */
const WING_CLEARANCE = 1.15;
const DEG = Math.PI / 180;

/** The slot size in metres, from how long the lead and the escort are drawn. */
export function slotSizeM(leadDrawnM: number, escortDrawnM: number, spacing: number): number {
  return SLOT_BASE * clampSpacing(spacing) * 0.5 * (leadDrawnM + escortDrawnM);
}

/** A place relative to the lead, in metres on the ground and in height. */
export type Offset = { eastM: number; northM: number; upM: number };

/** What an escort needs to be placed: its model's real length, and how high or low it flies. */
export type EscortSpec = { lengthM: number; spanM?: number; stack: Stack };

/** A place in the lead's own frame, in metres on the map: ahead of its middle, to its right, and above its level. */
export type SlotTarget = { forwardM: number; rightM: number; upM: number };

/**
 * Where each escort belongs, in the lead's own frame (so the slots turn with the lead), and the slot
 * size those places are measured in. Lengths are the real ones; the result is in map metres.
 */
export function slotTargets(o: {
  formation: FormationId;
  spacing: number;
  leadLengthM: number;
  /** The lead's wingspan, if it is wider than it is long. */
  leadSpanM?: number;
  escorts: readonly EscortSpec[];
}): { slots: SlotTarget[]; unitM: number } {
  const slots = SLOTS[isFormationId(o.formation) ? o.formation : DEFAULT_FORMATION];
  const picked = o.escorts.slice(0, slots.length);
  // One slot size for the whole formation, from the biggest escort, so it stays even if the models differ.
  const biggest = picked.reduce((m, e) => Math.max(m, e.lengthM), 0);
  const unitM = slotSizeM(o.leadLengthM * MODEL_SCALE, biggest * MODEL_SCALE, o.spacing);
  // Beside each other, the gap must clear both wingspans: a wide flying wing needs more than its length suggests.
  const widest = picked.reduce((m, e) => Math.max(m, e.spanM ?? e.lengthM), 0);
  const clearM = WING_CLEARANCE * 0.5 * ((o.leadSpanM ?? o.leadLengthM) + widest) * MODEL_SCALE;
  const sideM = Math.max(unitM, clearM * Math.max(1, clampSpacing(o.spacing)));
  return {
    unitM,
    slots: picked.map((escort, i) => ({
      forwardM: slots[i].forward * unitM,
      rightM: slots[i].right * sideM,
      upM: (isStack(escort.stack) ? escort.stack : 0) * STACK_RISE * unitM,
    })),
  };
}

/** A place in the lead's frame as east and north of the lead, for a lead pointing along `headingDeg`. */
export function toEastNorth(forwardM: number, rightM: number, headingDeg: number): { eastM: number; northM: number } {
  const h = (Number.isFinite(headingDeg) ? headingDeg : 0) * DEG;
  return {
    eastM: forwardM * Math.sin(h) + rightM * Math.cos(h),
    northM: forwardM * Math.cos(h) - rightM * Math.sin(h),
  };
}

/** Each escort's place relative to the lead, once in its slot, for a lead pointing along `headingDeg`. */
export function escortOffsets(o: {
  formation: FormationId;
  spacing: number;
  leadLengthM: number;
  headingDeg: number;
  escorts: readonly EscortSpec[];
}): Offset[] {
  return slotTargets(o).slots.map(t => ({ ...toEastNorth(t.forwardM, t.rightM, o.headingDeg), upM: t.upM }));
}
