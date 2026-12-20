import { describe, expect, it } from 'vitest';
import { applyInfraredAlpha, infraredAmount } from './weather-infrared';

describe('infraredAmount', () => {
  it('maps 0-100 to 0-1 and clamps', () => {
    expect(infraredAmount(100)).toBe(1);
    expect(infraredAmount(0)).toBe(0);
    expect(infraredAmount(50)).toBe(0.5);
    expect(infraredAmount(150)).toBe(1);
    expect(infraredAmount(-5)).toBe(0);
  });

  it('means 100 when the strength is not a number', () => {
    expect(infraredAmount(NaN)).toBe(1);
    expect(infraredAmount(undefined)).toBe(1);
    expect(infraredAmount(null)).toBe(1);
  });
});

describe('applyInfraredAlpha', () => {
  const pixels = () => new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 200, 90, 90, 90, 0]);

  it('leaves the full image alone at strength 0', () => {
    expect(Array.from(applyInfraredAlpha(pixels(), 0))).toEqual(Array.from(pixels()));
  });

  it('keeps bright cloud tops and clears dark ground at strength 100', () => {
    const out = applyInfraredAlpha(pixels(), 100);
    expect(out[3]).toBe(255);
    expect(out[7]).toBe(0);
  });

  it('a clear pixel stays clear and RGB is never changed', () => {
    const out = applyInfraredAlpha(pixels(), 100);
    expect(out[11]).toBe(0);
    expect(Array.from(out.slice(4, 7))).toEqual([0, 0, 0]);
  });

  it('half strength keeps half of a dark pixel', () => {
    const out = applyInfraredAlpha(new Uint8ClampedArray([0, 0, 0, 200]), 50);
    expect(out[3]).toBe(100);
  });
});
