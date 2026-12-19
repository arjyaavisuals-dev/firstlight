import { describe, expect, it } from 'vitest';
import { creditHtml, entryFor, noseYaw, parseCredit, parseEntry, parseManifest } from './plane-3d-models';

describe('model credit', () => {
  const raw = {
    title: 'Boeing 747 200',
    author: 'zairiq-zairiq-123-pixar-cars-bfdi',
    license: 'CC BY 4.0',
    sourceUrl: 'https://skfb.ly/pQYWQ',
    authorUrl: 'https://sketchfab.com/zairiqzairiqpixarcarsbfdi',
    licenseUrl: 'http://creativecommons.org/licenses/by/4.0/',
  };
  it('needs a title, an author and a licence', () => {
    expect(parseCredit(raw)?.license).toBe('CC BY 4.0');
    for (const missing of ['title', 'author', 'license']) {
      expect(parseCredit({ ...raw, [missing]: '  ' })).toBeUndefined();
    }
    expect(parseCredit(null)).toBeUndefined();
    expect(parseCredit('CC BY')).toBeUndefined();
  });
  it('keeps http(s) links and drops any other', () => {
    const c = parseCredit({ ...raw, sourceUrl: 'javascript:alert(1)', authorUrl: 'not a url' });
    expect(c?.sourceUrl).toBeUndefined();
    expect(c?.authorUrl).toBeUndefined();
    expect(c?.licenseUrl).toBe('http://creativecommons.org/licenses/by/4.0/');
  });
  it('rides on a manifest entry, and an entry without one has none', () => {
    expect(parseEntry({ file: 'b742.glb', lengthM: 70.7, credit: raw })?.credit?.title).toBe('Boeing 747 200');
    expect(parseEntry({ file: 'b742.glb', credit: { title: 'x' } })?.credit).toBeUndefined();
    expect(parseEntry({ file: 'a320.glb' })).not.toHaveProperty('credit');
  });
  it('can name a credit from the manifest\'s credits table', () => {
    const m = parseManifest({
      credits: { plane: raw, bad: { title: 'x' } },
      types: { B742: { file: 'a.glb', credit: 'plane' }, B738: { file: 'a.glb', credit: 'bad' }, B744: { file: 'a.glb', credit: 'nope' } },
    });
    expect(m.types.B742?.credit?.author).toBe('zairiq-zairiq-123-pixar-cars-bfdi');
    expect(m.types.B738?.credit).toBeUndefined();
    expect(m.types.B744?.credit).toBeUndefined();
  });
  it('writes the attribution line with links, and escapes everything else', () => {
    const html = creditHtml(parseCredit(raw)!);
    expect(html).toContain('<a href="https://skfb.ly/pQYWQ" target="_blank" rel="noopener">Boeing 747 200</a>');
    expect(html).toContain('CC BY 4.0</a>');
    const nasty = creditHtml({ title: '<img src=x onerror=1>', author: 'A & B', license: '"CC"' });
    expect(nasty).not.toContain('<img');
    expect(nasty).toContain('A &amp; B');
    expect(nasty).not.toContain('<a ');
  });
});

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
