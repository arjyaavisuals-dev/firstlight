import { describe, expect, it } from 'vitest';
import { RIBBONS, RIBBON_CAP, SPACING_M, TRAIL_LEN_M, MAX_POINTS, alphaAt, altitudeFactor, emit, fillRibbons, halfWidthM, indexCount, litBy, newRibbonBuffers, newTrail, ribbonIndices } from './contrail';
import { emitterPoints, enginesFor, parseEngines } from './engines';

const M = 1; // one map unit is one metre in these tests

describe('emit', () => {
  it('starts with one point and lays one every spacing', () => {
    const t = newTrail();
    emit(t, { x: 0, y: 0, z: 0 }, 0, M);
    expect(t.pts.length).toBe(1);
    emit(t, { x: SPACING_M * 0.5, y: 0, z: 0 }, 1, M);
    expect(t.pts.length).toBe(1);
    emit(t, { x: SPACING_M * 3.2, y: 0, z: 0 }, 2, M);
    expect(t.pts.length).toBe(4);
    expect(t.pts[0].x).toBeCloseTo(SPACING_M * 3, 5);
  });

  it('never keeps more than its points, and drops the trail on a jump', () => {
    const t = newTrail();
    for (let i = 0; i < 500; i++) emit(t, { x: i * SPACING_M, y: 0, z: 0 }, i, M);
    expect(t.pts.length).toBe(MAX_POINTS);
    emit(t, { x: 5e6, y: 0, z: 0 }, 9, M);
    expect(t.pts.length).toBe(1);
  });

  it('ignores a position that is not a number', () => {
    const t = newTrail();
    emit(t, { x: 0, y: 0, z: 0 }, 0, M);
    emit(t, { x: NaN, y: 0, z: 0 }, 1, M);
    expect(t.pts.length).toBe(1);
  });
});

describe('profile', () => {
  it('is faint at the engine, strong a little behind it, and gone at the end', () => {
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(800, 0)).toBeGreaterThan(0.9);
    expect(alphaAt(TRAIL_LEN_M, 0)).toBe(0);
    expect(alphaAt(2000, 200_000)).toBe(0);
  });

  it('widens with distance', () => {
    expect(halfWidthM(0, 20, 100)).toBeCloseTo(20, 5);
    expect(halfWidthM(TRAIL_LEN_M, 20, 100)).toBeCloseTo(100, 5);
    expect(halfWidthM(3000, 20, 100)).toBeLessThan(halfWidthM(9000, 20, 100));
  });

  it('forms only high up, and is lit by day more than by night', () => {
    expect(altitudeFactor(3000)).toBe(0);
    expect(altitudeFactor(10_000)).toBe(1);
    expect(litBy(1.5, 2.5)).toBeGreaterThan(litBy(0.35, 0)); 
  });
});

describe('ribbons', () => {
  it('has indices for exactly the segments in use', () => {
    const idx = ribbonIndices();
    expect(idx.length).toBe((RIBBON_CAP - 1) * RIBBONS * 6);
    expect(indexCount(1)).toBe(0);
    expect(indexCount(10)).toBe(9 * RIBBONS * 6);
    const maxVertex = Math.max(...Array.from(idx.subarray(0, indexCount(10))));
    expect(maxVertex).toBeLessThan(RIBBONS * RIBBON_CAP * 2);
  });

  it('fills finite, widening ribbons along a straight trail', () => {
    const n = 40;
    const pts = Array.from({ length: n }, (_, i) => ({ x: -i * 10, y: 0, z: 0 }));
    const cum = Array.from({ length: n }, (_, i) => i * 100);
    const age = Array.from({ length: n }, () => 0);
    const b = newRibbonBuffers();
    fillRibbons(b, pts, n, cum, age, { startM: 20, endM: 100, metresPerScene: 10, altFactor: 1 });
    const used = RIBBONS * RIBBON_CAP * 2;
    for (let i = 0; i < used * 3; i++) {
      const k = Math.floor(i / 3);
      const ribbon = Math.floor(k / 2 / RIBBON_CAP);
      const point = Math.floor(k / 2) % RIBBON_CAP;
      if (point < n) expect(Number.isFinite(b.position[i])).toBe(true);
      void ribbon;
    }
    // The first ribbon is level: its two edges are at the same height and the far point is wider than the near one.
    const widthAt = (i: number) => Math.abs(b.position[(i * 2 + 1) * 3 + 2] - b.position[(i * 2) * 3 + 2]);
    expect(b.position[1]).toBeCloseTo(b.position[4], 5);
    expect(widthAt(30)).toBeGreaterThan(widthAt(2));
  });
});

describe('engines', () => {
  it('reads a list, mirrors pairs, and drops what is not usable', () => {
    const e = parseEngines([{ x: -2, z: 8, mirror: true }, { x: 'a' }, null, { x: -9, r: 0.6 }]);
    expect(e?.length).toBe(3);
    expect(e?.[1].z).toBe(-8);
    expect(parseEngines('x')).toBeUndefined();
    expect(parseEngines([])).toBeUndefined();
  });

  it('gives a tail nozzle when a model lists none', () => {
    const e = enginesFor(null, 20);
    expect(e.length).toBe(1);
    expect(e[0].x).toBeLessThan(0);
  });

  it('starts one trail for each side that has engines', () => {
    const four = parseEngines([{ x: 0, z: 8, mirror: true }, { x: 0, z: 16, mirror: true }])!;
    expect(emitterPoints(four).length).toBe(2);
    expect(emitterPoints(parseEngines([{ x: -7 }])!).length).toBe(1);
  });
});
