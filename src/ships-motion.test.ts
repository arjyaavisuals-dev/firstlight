import { describe, expect, it } from 'vitest';
import { EASE_MS, position, update } from './ships-motion';

const report = { lng: 10, lat: 0, sog: 10, cog: 90, ageS: 0 };

describe('ship motion', () => {
  it('moves along its course between reports', () => {
    const t = update(undefined, report, 0);
    expect(position(t, 60_000)[0]).toBeGreaterThan(10);
  });

  it('does not jump when a new report arrives, then settles on it', () => {
    const t = update(undefined, report, 0);
    const before = position(t, 15_000);
    const next = update(t, { ...report, lng: 10.01 }, 15_000);
    expect(position(next, 15_000)[0]).toBeCloseTo(before[0], 9);
    expect(next.offLng).not.toBe(0);
    const settled = position({ ...next, offLng: 0, offLat: 0 }, 15_000 + EASE_MS);
    expect(position(next, 15_000 + EASE_MS)[0]).toBeCloseTo(settled[0], 9);
  });

  it('keeps the clock when the same report repeats', () => {
    const t = update(undefined, report, 0);
    expect(update(t, report, 15_000)).toBe(t);
  });
});
