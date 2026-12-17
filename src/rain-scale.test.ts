import { describe, expect, it } from 'vitest';
import { ago, classify, RAIN_SCALE, SNOW_SCALE } from './rain-scale';

describe('classify', () => {
  it('reads a clear pixel as no rain', () => {
    expect(classify([0, 0, 0, 0])).toBeNull();
  });

  it('reads the nearest step of either scale', () => {
    expect(classify([255, 238, 0, 255])).toBe(RAIN_SCALE[5]);
    expect(classify([0, 162, 222, 255])).toBe(RAIN_SCALE[2]);
    expect(classify([191, 255, 255, 255])).toBe(SNOW_SCALE[0]);
  });
});

describe('ago', () => {
  it('says how long before now', () => {
    expect(ago(0)).toBe('0 min ago');
    expect(ago(40 * 60_000)).toBe('40 min ago');
    expect(ago(60 * 60_000)).toBe('1 h ago');
    expect(ago(80 * 60_000)).toBe('1 h 20 min ago');
  });
});
