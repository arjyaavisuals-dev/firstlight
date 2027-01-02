import { describe, expect, it } from 'vitest';
import { cameraBasis, siderealAngle, starVertices, type Vec3 } from './sky-math';

const J2000 = Date.UTC(2000, 0, 1, 12);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('sky', () => {
  it('turns with the Earth', () => {
    expect((siderealAngle(J2000) * 180) / Math.PI).toBeCloseTo(280.4606, 3);
  });

  it('keeps the camera axes square', () => {
    const { forward, right, up } = cameraBasis(78, 20, 30, 40, J2000);
    for (const v of [forward, right, up]) expect(dot(v, v)).toBeCloseTo(1);
    expect(dot(forward, right)).toBeCloseTo(0);
    expect(dot(forward, up)).toBeCloseTo(0);
    expect(dot(right, up)).toBeCloseTo(0);
  });

  it('draws Sirius bigger and brighter than a faint star', () => {
    const v = starVertices([101.287, -16.716, -1.46, 0, 0, 0, 6.5, 0.6]);
    expect(v[3]).toBeGreaterThan(v[11]!);
    expect(v[7]).toBeGreaterThan(v[15]!);
  });
});
