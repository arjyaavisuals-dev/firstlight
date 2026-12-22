import { describe, expect, it } from 'vitest';
import { blendAt } from './radar-field';

describe('blendAt', () => {
  const times = [0, 3, 6];
  const all = () => true;

  it('blends the two frames around a moment', () => {
    expect(blendAt(times, all, 1.5)).toEqual({ from: 0, to: 1, weight: 0.5 });
    expect(blendAt(times, all, 6)).toEqual({ from: 2, to: 2, weight: 0 });
  });

  it('holds the last loaded frame where one is missing', () => {
    expect(blendAt(times, i => i !== 1, 4)).toEqual({ from: 0, to: 0, weight: 0 });
    expect(blendAt(times, () => false, 4)).toBeNull();
  });
});
