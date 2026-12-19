import { describe, expect, it } from 'vitest';
import { groundAt, groundTrack, makeOrbit } from './iss-orbit';

const t = Date.UTC(2026, 11, 19, 12);
const fix = { lat: 10, lon: 20, altKm: 420, heading: 50, t };

describe('iss orbit', () => {
  it('starts at the fix', () => {
    const g = groundAt(makeOrbit(fix), t);
    expect(g.lat).toBeCloseTo(10, 6);
    expect(g.lon).toBeCloseTo(20, 6);
  });
  it('moves about 7.4 km/s over the ground', () => {
    const o = makeOrbit(fix);
    const a = groundAt(o, t);
    const b = groundAt(o, t + 10_000);
    const km = Math.hypot((b.lat - a.lat) * 111, (b.lon - a.lon) * 111 * Math.cos((10 * Math.PI) / 180));
    expect(km / 10).toBeGreaterThan(6.8);
    expect(km / 10).toBeLessThan(8);
  });
  it('comes round in about 93 minutes, west of where it began', () => {
    const g = groundAt(makeOrbit(fix), t + 5570_000);
    expect(g.lat).toBeCloseTo(10, 0);
    expect(g.lon).toBeLessThan(20);
  });
  it('has a track that does not jump across the date line', () => {
    const track = groundTrack(makeOrbit(fix), t, t + 3 * 5570_000);
    for (let i = 1; i < track.length; i++) expect(Math.abs(track[i][0] - track[i - 1][0])).toBeLessThan(20);
  });
});
