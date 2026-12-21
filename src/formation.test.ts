import { describe, expect, it } from 'vitest';
import { KEEP_OUT } from './formation-motion';
import { FORMATIONS, MAX_ESCORTS, escortCount, isFormationId, slotNames, slotTargets, toEastNorth, type FormationId } from './formation';

describe('slotTargets', () => {
  it('keeps wingtips apart for a wide escort beside the lead', () => {
    const wide = slotTargets({ formation: 'abreast', spacing: 1, leadLengthM: 53, leadSpanM: 51, escorts: [{ lengthM: 21, spanM: 51.2, stack: 0 }, { lengthM: 21, spanM: 51.2, stack: 0 }] });
    const halfSpans = 0.5 * (51 + 51.2) * 10;
    expect(Math.abs(wide.slots[1].rightM)).toBeGreaterThan(halfSpans * 1.1);
  });

  it('is the length-based gap for ordinary fighters', () => {
    const t = slotTargets({ formation: 'abreast', spacing: 1, leadLengthM: 53, escorts: [{ lengthM: 15.7, stack: 0 }, { lengthM: 15.7, stack: 0 }] });
    expect(t.slots[1].rightM).toBeCloseTo(t.unitM, 5);
  });
});

const fighters = (n: number) => Array.from({ length: n }, () => ({ lengthM: 15.7, stack: 0 as const }));
const fly = (formation: FormationId, escorts = fighters(MAX_ESCORTS)) => slotTargets({ formation, spacing: 1, leadLengthM: 21, leadSpanM: 52, escorts });

describe('the formations', () => {
  it('names every formation once, and knows each by its id', () => {
    expect(new Set(FORMATIONS.map(f => f.id)).size).toBe(FORMATIONS.length);
    expect(FORMATIONS.every(f => isFormationId(f.id))).toBe(true);
    expect(isFormationId('swarm')).toBe(false);
  });

  it('takes between one and four escorts, and names each place', () => {
    for (const { id } of FORMATIONS) {
      expect(escortCount(id)).toBeGreaterThanOrEqual(1);
      expect(escortCount(id)).toBeLessThanOrEqual(MAX_ESCORTS);
      expect(slotNames(id)).toHaveLength(escortCount(id));
    }
  });

  it('counts what the old four took, and what the new ones take', () => {
    expect(['vic', 'abreast', 'echelon-right', 'echelon-left', 'trail'].map(escortCount)).toEqual([2, 2, 2, 2, 2]);
    expect(escortCount('diamond')).toBe(3);
    expect(['cross', 'box', 'wedge', 'line-abreast'].map(escortCount)).toEqual([4, 4, 4, 4]);
  });

  it('falls back to the default for an id it does not know', () => {
    expect(escortCount('swarm')).toBe(escortCount('vic'));
  });

  it('the cross: one ahead, one behind, one off each wing', () => {
    const { slots, unitM } = fly('cross');
    expect(slotNames('cross')).toEqual(['Front', 'Back', 'Left', 'Right']);
    const [front, back, left, right] = slots;
    expect(front.forwardM).toBeCloseTo(unitM, 5);
    expect(front.rightM).toBe(0);
    expect(back.forwardM).toBeCloseTo(-unitM, 5);
    expect(back.rightM).toBe(0);
    expect(left.forwardM).toBe(0);
    expect(left.rightM).toBeLessThan(0);
    expect(right.forwardM).toBe(0);
    expect(right.rightM).toBeGreaterThan(0);
    expect(left.rightM).toBeCloseTo(-right.rightM, 5);
  });

  it('puts the wings of a wide lead wider apart in the cross, and never closer than the slot size', () => {
    const wide = fly('cross');
    const narrow = slotTargets({ formation: 'cross', spacing: 1, leadLengthM: 15.7, escorts: fighters(4) });
    expect(Math.abs(wide.slots[3].rightM)).toBeGreaterThan(Math.abs(narrow.slots[3].rightM));
    expect(Math.abs(narrow.slots[3].rightM)).toBeGreaterThanOrEqual(narrow.unitM - 1e-6);
  });

  it('the box has a plane at each corner', () => {
    const [fl, fr, rl, rr] = fly('box').slots;
    expect(fl.forwardM).toBeGreaterThan(0);
    expect(fr.forwardM).toBeGreaterThan(0);
    expect(rl.forwardM).toBeLessThan(0);
    expect(rr.forwardM).toBeLessThan(0);
    expect(fl.rightM).toBeLessThan(0);
    expect(rl.rightM).toBeLessThan(0);
    expect(fr.rightM).toBeGreaterThan(0);
    expect(rr.rightM).toBeGreaterThan(0);
  });

  it('the diamond has its trail directly behind the lead', () => {
    const [, , trail] = fly('diamond').slots;
    expect(trail.rightM).toBe(0);
    expect(trail.forwardM).toBeLessThan(0);
  });

  it('every formation keeps every plane clear of the lead and of each other', () => {
    for (const { id } of FORMATIONS) {
      const { slots, unitM } = fly(id);
      expect(slots).toHaveLength(escortCount(id));
      for (const s of slots) expect(Math.hypot(s.forwardM, s.rightM)).toBeGreaterThanOrEqual(KEEP_OUT * unitM);
      for (let a = 0; a < slots.length; a++) {
        for (let b = a + 1; b < slots.length; b++) {
          const gap = Math.hypot(slots[a].forwardM - slots[b].forwardM, slots[a].rightM - slots[b].rightM);
          expect(gap, `${id}: ${a} and ${b}`).toBeGreaterThanOrEqual(0.99 * unitM);
        }
      }
    }
  });

  it('flies as many escorts as it is given when the formation has more places', () => {
    expect(fly('cross', fighters(2)).slots).toHaveLength(2);
  });

  it('leaves out the escorts a smaller formation has no place for', () => {
    expect(fly('vic', fighters(4)).slots).toHaveLength(2);
  });

  it('turns a place into east and north for a lead on any heading', () => {
    const north = toEastNorth(100, 0, 0);
    expect(north.northM).toBeCloseTo(100, 6);
    expect(north.eastM).toBeCloseTo(0, 6);
    const east = toEastNorth(100, 50, 90);
    expect(east.eastM).toBeCloseTo(100, 6);
    expect(east.northM).toBeCloseTo(-50, 6);
  });
});
