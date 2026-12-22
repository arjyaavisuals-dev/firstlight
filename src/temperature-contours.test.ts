import { describe, expect, it } from 'vitest';
import { readField } from './temperature-contours';

const headers = (h: Record<string, string>) => ({ get: (name: string) => h[name] ?? null });
const GOOD = { 'X-Grid-Width': '3', 'X-Grid-Height': '2', 'X-Grid-Bounds': '-1.5,-1,1.5,1' };
const six = () => new Float32Array([1, 2, 3, 4, 5, 6]).buffer;

describe('readField', () => {
  it('reads a field whose bytes are one float for every pixel', () => {
    const field = readField(six(), headers(GOOD));
    expect(field?.image.width).toBe(3);
    expect(field?.image.height).toBe(2);
    expect(Array.from(field?.image.data ?? [])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(field?.bounds).toEqual([-1.5, -1, 1.5, 1]);
  });

  it('refuses bytes that are not width x height floats', () => {
    expect(readField(new Float32Array(5).buffer, headers(GOOD))).toBeNull();
    expect(readField(new ArrayBuffer(23), headers(GOOD))).toBeNull();
  });

  it('refuses missing or odd headers', () => {
    expect(readField(six(), headers({}))).toBeNull();
    expect(readField(six(), headers({ ...GOOD, 'X-Grid-Width': 'x' }))).toBeNull();
    expect(readField(six(), headers({ ...GOOD, 'X-Grid-Width': '1.5' }))).toBeNull();
    expect(readField(six(), headers({ ...GOOD, 'X-Grid-Bounds': '1,2,3' }))).toBeNull();
    expect(readField(six(), headers({ ...GOOD, 'X-Grid-Bounds': '1,2,3,north' }))).toBeNull();
  });
});
