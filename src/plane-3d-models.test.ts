import { describe, expect, it } from 'vitest';
import { entryFor, noseYaw, parseEntry, parseManifest } from './plane-3d-models';

describe('parseEntry', () => {
  it('reads a file, a length and a nose, defaulting the nose to glTF\'s +Z', () => {
    expect(parseEntry({ file: 'a320.glb', lengthM: 37.6 })).toEqual({ file: 'a320.glb', lengthM: 37.6, nose: '+z' });
    expect(parseEntry({ file: 'x.glb', lengthM: 10, nose: '-X' })?.nose).toBe('-x');
  });
  it('falls back to 40 m for a missing or silly length, and to +Z for an unknown nose', () => {
    expect(parseEntry({ file: 'x.glb' })?.lengthM).toBe(40);
    expect(parseEntry({ file: 'x.glb', lengthM: -3 })?.lengthM).toBe(40);
    expect(parseEntry({ file: 'x.glb', nose: 'up' })?.nose).toBe('+z');
  });
  it('refuses anything that is not a file inside the models folder', () => {
    for (const file of ['', '/etc/x.glb', '../x.glb', 'a/../../x.glb', 'https://evil.test/x.glb', 'a\\b.glb']) {
      expect(parseEntry({ file })).toBeNull();
    }
    expect(parseEntry(null)).toBeNull();
    expect(parseEntry('x.glb')).toBeNull();
  });
  it('allows a subfolder', () => {
    expect(parseEntry({ file: 'airliners/a320.glb' })?.file).toBe('airliners/a320.glb');
  });
});

describe('manifest', () => {
  const m = parseManifest({
    default: { file: 'airliner.glb', lengthM: 40 },
    helicopter: { file: 'heli.glb', lengthM: 14 },
    types: { b738: { file: 'b738.glb', lengthM: 39.5 }, BAD: { file: '../no.glb' } },
  });
  it('picks the type\'s own model first, whatever the case', () => {
    expect(entryFor(m, 'B738', false)?.file).toBe('b738.glb');
    expect(entryFor(m, 'b738', false)?.file).toBe('b738.glb');
  });
  it('uses the helicopter model for a helicopter and the default for anything else', () => {
    expect(entryFor(m, 'R44', true)?.file).toBe('heli.glb');
    expect(entryFor(m, 'A320', false)?.file).toBe('airliner.glb');
    expect(entryFor(m, null, false)?.file).toBe('airliner.glb');
  });
  it('drops bad entries and gives nothing for an empty or broken manifest', () => {
    expect(Object.keys(m.types)).toEqual(['B738']);
    expect(entryFor(parseManifest(null), 'B738', false)).toBeNull();
    expect(entryFor(parseManifest({ types: 5 }), 'B738', true)).toBeNull();
  });
});

describe('noseYaw', () => {
  it('turns each nose axis onto +X (three.js rotation.y of θ takes +Z to (sin θ, 0, cos θ))', () => {
    const onto = (n: Parameters<typeof noseYaw>[0], v: [number, number]) => {
      // the model's nose axis as an (x, z) vector, turned by rotation.y = θ: x' = x cos θ + z sin θ, z' = −x sin θ + z cos θ
      const t = noseYaw(n);
      return [Math.round(v[0] * Math.cos(t) + v[1] * Math.sin(t)), Math.round(-v[0] * Math.sin(t) + v[1] * Math.cos(t))];
    };
    expect(onto('+x', [1, 0])).toEqual([1, 0]);
    expect(onto('-x', [-1, 0])).toEqual([1, 0]);
    expect(onto('+z', [0, 1])).toEqual([1, 0]);
    expect(onto('-z', [0, -1])).toEqual([1, 0]);
  });
});
