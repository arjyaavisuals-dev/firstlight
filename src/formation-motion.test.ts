import { describe, expect, it } from 'vitest';
import { cues, settled, stepMotion, thrustOf, type Motion } from './formation-motion';

const UNIT = 400;
const run = (m: Motion, t: { forwardM: number; rightM: number; upM: number }, seconds: number) => {
  let cur = m;
  for (let i = 0; i < seconds * 60; i++) cur = stepMotion(cur, t, UNIT, 1 / 60);
  return cur;
};

describe('stepMotion', () => {
  it('does not jump to a new slot', () => {
    const from = settled({ forwardM: -320, rightM: -400, upM: 0 });
    const after = stepMotion(from, { forwardM: -320, rightM: 400, upM: 0 }, UNIT, 1 / 60);
    expect(Math.abs(after.rightM - from.rightM)).toBeLessThan(5);
  });

  it('arrives and stops in the slot', () => {
    const target = { forwardM: -320, rightM: 400, upM: 0 };
    const done = run(settled({ forwardM: -320, rightM: -400, upM: 0 }), target, 40);
    expect(done.rightM).toBeCloseTo(400, 0);
    expect(done.vR).toBe(0);
  });

  it('never exceeds its top speed', () => {
    let m = settled({ forwardM: 0, rightM: -800, upM: 0 });
    let top = 0;
    for (let i = 0; i < 1200; i++) {
      m = stepMotion(m, { forwardM: -300, rightM: 800, upM: 0 }, UNIT, 1 / 60);
      top = Math.max(top, Math.hypot(m.vF, m.vR, m.vU));
    }
    expect(top).toBeLessThanOrEqual(0.3 * UNIT * 1.6);
  });

  it('keeps clear of the lead when crossing behind it', () => {
    let m = settled({ forwardM: -60, rightM: -400, upM: 0 });
    let closest = Infinity;
    for (let i = 0; i < 2400; i++) {
      m = stepMotion(m, { forwardM: -60, rightM: 400, upM: 0 }, UNIT, 1 / 60);
      closest = Math.min(closest, Math.hypot(m.forwardM, m.rightM));
    }
    expect(closest).toBeGreaterThan(0.3 * UNIT);
  });
});

describe('cues', () => {
  it('banks right when moving right and level at rest', () => {
    const moving = { ...settled({ forwardM: 0, rightM: 0, upM: 0 }), vR: 200 };
    expect(cues(moving, UNIT).bankDeg).toBeGreaterThan(0);
    expect(cues(settled({ forwardM: 0, rightM: 0, upM: 0 }), UNIT).bankDeg).toBe(0);
  });
});

describe('thrustOf', () => {
  it('idles in the slot and works hardest closing on it', () => {
    const rest = settled({ forwardM: 0, rightM: 0, upM: 0 });
    expect(thrustOf(rest, UNIT)).toBe(0);
    expect(thrustOf({ ...rest, vF: 0.3 * UNIT }, UNIT)).toBe(1);
    expect(thrustOf({ ...rest, vR: 0.15 * UNIT }, UNIT)).toBeLessThan(0.6);
  });
});
