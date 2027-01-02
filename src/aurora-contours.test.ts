import { describe, expect, it } from 'vitest';
import { contourLines, equatorwardEdge } from './aurora-contours';

/** A grid with a band of 50 % between 60° and 70° N, all the way round. */
function band(): Uint8Array {
  const grid = new Uint8Array(360 * 181);
  for (let lat = 60; lat <= 70; lat++) grid.fill(50, (lat + 90) * 360, (lat + 91) * 360);
  return grid;
}

describe('contourLines', () => {
  it('draws both sides of a band without crossing the map', () => {
    const lines = contourLines(band(), 10);
    expect(lines.length).toBe(2);
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) expect(Math.abs(line[i]![0] - line[i - 1]![0])).toBeLessThanOrEqual(1);
      expect(Math.min(...line.map(p => p[0]))).toBe(-180);
      expect(Math.max(...line.map(p => p[0]))).toBe(180);
    }
  });
});

describe('equatorwardEdge', () => {
  it('finds the southern side of a northern band', () => {
    const lines = equatorwardEdge(band(), 10);
    expect(lines.length).toBe(1);
    expect(lines[0]!.length).toBe(361);
    expect(lines[0]![0]![1]).toBeGreaterThan(59);
    expect(lines[0]![0]![1]).toBeLessThan(60);
  });
});
