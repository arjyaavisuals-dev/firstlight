// Where the escorts fly: a slot beside and behind the lead plane for each, held in the lead's own
// frame so they keep their places through every turn. Pure maths, nothing here touches the map.
//
// The models are drawn MODEL_SCALE times life size (plane-3d-camera.ts) while positions are in real
// metres, so the gaps are worked out from the drawn sizes: the lead and the escorts are kept apart
// by a share of how big they look, whichever models are chosen.
import { MODEL_SCALE } from './plane-3d-camera';

export type FormationId =
  | 'vic'
  | 'abreast'
  | 'echelon-right'
  | 'echelon-left'
  | 'cross'
  | 'box'
  | 'diamond'
  | 'wedge'
  | 'trail'
  | 'line-abreast';

/** The most planes that can fly with the lead. */
export const MAX_ESCORTS = 4;

/** A place in the formation, in units of the slot size: `forward` ahead of the lead's middle (negative is behind), `right` to starboard. `name` is what the escort in it is called. */
type Slot = { forward: number; right: number; name: string };

/**
 * Each formation's places, in the order the escorts are numbered. The lead is always in the middle of the
 * picture, at (0, 0); the first escort takes the first place, and so on.
 */
const SLOTS: Record<FormationId, readonly Slot[]> = {
  // Both behind the lead, one off each wing.
  vic: [
    { forward: -0.8, right: -1, name: 'Left wing' },
    { forward: -0.8, right: 1, name: 'Right wing' },
  ],
  // Level with the lead, one on each side.
  abreast: [
    { forward: 0, right: -1, name: 'Left' },
    { forward: 0, right: 1, name: 'Right' },
  ],
  // Stepped back in a line off one wing.
  'echelon-right': [
    { forward: -0.8, right: 1, name: 'Right inner' },
    { forward: -1.6, right: 2, name: 'Right outer' },
  ],
  'echelon-left': [
    { forward: -0.8, right: -1, name: 'Left inner' },
    { forward: -1.6, right: -2, name: 'Left outer' },
  ],
  // The lead in the middle with one plane ahead, one behind and one off each wing: five in all.
  cross: [
    { forward: 1, right: 0, name: 'Front' },
    { forward: -1, right: 0, name: 'Back' },
    { forward: 0, right: -1, name: 'Left' },
    { forward: 0, right: 1, name: 'Right' },
  ],
  // One at each corner of a square round the lead.
  box: [
    { forward: 0.8, right: -1, name: 'Front left' },
    { forward: 0.8, right: 1, name: 'Front right' },
    { forward: -0.8, right: -1, name: 'Rear left' },
    { forward: -0.8, right: 1, name: 'Rear right' },
  ],
  // The lead at the nose: a wing off each side behind it and one flying in its wake.
  diamond: [
    { forward: -0.8, right: -1, name: 'Left wing' },
    { forward: -0.8, right: 1, name: 'Right wing' },
    { forward: -1.6, right: 0, name: 'Trail' },
  ],
  // A vic with a second pair stepped back outside the first.
  wedge: [
    { forward: -0.8, right: -1, name: 'Inner left' },
    { forward: -0.8, right: 1, name: 'Inner right' },
    { forward: -1.6, right: -2, name: 'Outer left' },
    { forward: -1.6, right: 2, name: 'Outer right' },
  ],
  // One behind another in the lead's wake.
  trail: [
    { forward: -1, right: 0, name: 'First astern' },
    { forward: -2, right: 0, name: 'Second astern' },
  ],
  // All five in a row, wingtip to wingtip, the lead in the middle.
  'line-abreast': [
    { forward: 0, right: -1, name: 'Inner left' },
    { forward: 0, right: 1, name: 'Inner right' },
    { forward: 0, right: -2, name: 'Outer left' },
    { forward: 0, right: 2, name: 'Outer right' },
  ],
};

export const FORMATIONS: readonly { id: FormationId; label: string }[] = [
  { id: 'vic', label: 'Vic' },
  { id: 'abreast', label: 'Abreast' },
  { id: 'echelon-right', label: 'Echelon R' },
  { id: 'echelon-left', label: 'Echelon L' },
  { id: 'cross', label: 'Cross' },
  { id: 'box', label: 'Box' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'wedge', label: 'Wedge' },
  { id: 'trail', label: 'Trail' },
  { id: 'line-abreast', label: 'Line of 5' },
];

export const DEFAULT_FORMATION: FormationId = 'vic';

export const isFormationId = (v: unknown): v is FormationId => FORMATIONS.some(f => f.id === v);

const slotsOf = (id: unknown): readonly Slot[] => SLOTS[isFormationId(id) ? id : DEFAULT_FORMATION];

/** How many escorts a formation takes. */
export const escortCount = (id: unknown): number => slotsOf(id).length;

/** What each escort of a formation is called ("Front", "Left wing"), in the order they are numbered. */
export const slotNames = (id: unknown): readonly string[] => slotsOf(id).map(s => s.name);

/** An escort flying below the lead's level, on it, or above it. */
export type Stack = -1 | 0 | 1;

export const STACKS: readonly { value: Stack; label: string }[] = [
  { value: -1, label: 'Low' },
  { value: 0, label: 'Level' },
  { value: 1, label: 'High' },
];

export const isStack = (v: unknown): v is Stack => v === -1 || v === 0 || v === 1;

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
 * size those places are measured in. Lengths are the real ones; the result is in map metres. A formation
 * with fewer places than escorts leaves the rest out; one with more places than escorts leaves places empty.
 */
export function slotTargets(o: {
  formation: FormationId;
  spacing: number;
  leadLengthM: number;
  /** The lead's wingspan, if it is wider than it is long. */
  leadSpanM?: number;
  escorts: readonly EscortSpec[];
}): { slots: SlotTarget[]; unitM: number } {
  const slots = slotsOf(o.formation);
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
