import { describe, expect, it } from 'vitest';
import { slotTargets } from './formation';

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
