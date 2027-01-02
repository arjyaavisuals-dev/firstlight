import { describe, expect, it } from 'vitest';
import { hasNight, shadeTile, TILE } from './day-night-shade';

const NOON_UTC = Date.UTC(2027, 0, 1, 12);
const alpha = (px: Uint8ClampedArray, col: number) => px[(128 * TILE + col) * 4 + 3];

describe('day and night', () => {
  it('is clear where the sun is up and shaded on the other side', () => {
    // Zoom 3, by the equator: x = 4 starts at Greenwich (noon), x = 0 at the date line (midnight).
    expect(alpha(shadeTile(3, 4, 4, NOON_UTC, null), 10)).toBe(0);
    expect(alpha(shadeTile(3, 0, 4, NOON_UTC, null), 10)).toBe(184);
    expect(hasNight(3, 4, 4, NOON_UTC)).toBe(false);
    expect(hasNight(3, 0, 4, NOON_UTC)).toBe(true);
  });

  it('lights the lamps only at night', () => {
    const lamps = new Uint8ClampedArray(TILE * TILE * 4).fill(255);
    expect(alpha(shadeTile(3, 0, 4, NOON_UTC, lamps), 10)).toBe(255);
    expect(alpha(shadeTile(3, 4, 4, NOON_UTC, lamps), 10)).toBe(0);
  });
});
