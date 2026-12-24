import { describe, expect, it } from 'vitest';
import { glide, speeds } from './muni-motion';

const a = { id: '1', lat: 37.76, lng: -122.44 };
const b = { id: '1', lat: 37.762, lng: -122.438 };

describe('glide', () => {
  it('moves a vehicle part of the way', () => {
    const [v] = glide([a], [b], 0.5);
    expect(v.lat).toBeCloseTo(37.761);
    expect(v.lng).toBeCloseTo(-122.439);
  });

  it('stops at the reported position', () => {
    expect(glide([a], [b], 3)[0].lat).toBeCloseTo(b.lat);
  });

  it('jumps a new vehicle, one with no id and an implausible move', () => {
    expect(glide([], [b], 0)[0]).toEqual(b);
    expect(glide([{ ...a, id: '' }], [{ ...b, id: '' }], 0)[0].lat).toBe(b.lat);
    expect(glide([a], [{ ...b, lat: 37.8 }], 0)[0].lat).toBe(37.8);
  });
});

describe('speeds', () => {
  const then = { ...a, seen: 0 };

  it('averages the distance over the time between recordings', () => {
    const [v] = speeds([then], [{ ...b, seen: 60_000 }]);
    expect(v.speed).toBeCloseTo(4.7, 1);
  });

  it('keeps the figure for a repeated recording and gives none without a time', () => {
    expect(speeds([{ ...then, speed: 5 }], [then])[0].speed).toBe(5);
    expect(speeds([a], [b])[0]).toEqual(b);
  });
});
