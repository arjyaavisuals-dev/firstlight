import { describe, expect, it } from 'vitest';
import { toMGRS } from './mgrs';

describe('toMGRS', () => {
  it('matches the readout in God\'s Eye View', () => {
    const lat = 25 + 47 / 60 + 0.97 / 3600;
    const lon = -(80 + 11 / 60 + 45.19 / 3600);
    expect(toMGRS(lat, lon)).toBe('17R NJ 8062 5196');
  });
});
